"""Compare matched B0 448 continuations with and without a directed error cost."""
import argparse
from pathlib import Path
from time import perf_counter

import numpy as np
import torch
import torch.nn.functional as F

import evaluate_b0_oof as evaluation
from evaluate_b0_flip_oof import seal_inputs
import run as baseline
import run_b0_resolution as resolution
from run_b0_holdout import exclusive_run, restore, write_once


EPOCHS = 3
ARMS = {'continuation': 0.0, 'pair_cost': 0.5}


def loss(logits, labels, weights, coefficient):
    cross_entropy = F.cross_entropy(logits.float(), labels, weight=weights)
    if coefficient == 0:
        return cross_entropy
    normal, diabetes = evaluation.cv.NORMAL, evaluation.cv.DIABETES
    probabilities = logits.float().softmax(dim=1)
    wrong_classes = torch.where(labels == normal, diabetes, normal)
    eligible = (labels == normal) | (labels == diabetes)
    sample_weights = weights[labels]
    wrong_scores = probabilities.gather(1, wrong_classes[:, None]).squeeze(1)
    pair_cost = (wrong_scores * eligible * sample_weights).sum() / sample_weights.sum()
    return cross_entropy + coefficient * pair_cost


def continue_training(images, labels, train_indices, initial, coefficient, device, arm, fold):
    torch.manual_seed(baseline.SEED)
    _, batch_size, rate = baseline.CONFIG['b0']
    model = restore(initial, device)
    optimizer = torch.optim.AdamW(model.parameters(), lr=rate, weight_decay=0.01)
    counts = torch.bincount(labels[train_indices], minlength=len(baseline.CLASSES)).float()
    evaluation.check(torch.all(counts > 0), 'Missing training category')
    weights = counts.rsqrt()
    weights = (weights / weights.mean()).to(device)
    scaler = torch.amp.GradScaler('cuda')
    torch.cuda.reset_peak_memory_stats()
    start = perf_counter()
    model.train()
    for epoch in range(1, EPOCHS + 1):
        order = train_indices[torch.randperm(len(train_indices))]
        for idx in order.split(batch_size):
            x, y = images[idx].to(device), labels[idx].to(device)
            flip = torch.rand(len(x), device=device) < 0.5
            x[flip] = x[flip].flip((-1,))
            optimizer.zero_grad(set_to_none=True)
            with torch.autocast('cuda'):
                value = loss(baseline.logits_for(model, 'b0', x), y, weights, coefficient)
            if not torch.isfinite(value):
                raise ValueError(f'Nonfinite loss in {arm}, fold {fold}, epoch {epoch}')
            scaler.scale(value).backward()
            scaler.step(optimizer)
            scaler.update()
        print(f'{arm}, fold {fold}: completed fixed epoch {epoch}/{EPOCHS}', flush=True)
    torch.cuda.synchronize()
    return model, {'seconds': perf_counter() - start, 'peak_gpu_bytes': torch.cuda.max_memory_allocated(),
                   'epochs': EPOCHS}


def saved_fold(out, base, images, labels, folds, arm, coefficient, fold):
    stem = out / f'{arm}-fold{fold}'
    checkpoint, probabilities, receipt = (stem.with_suffix(ext) for ext in ('.pt', '.npy', '.json'))
    initial = base / f'cv-b0-fold{fold}.pt'
    valid = torch.as_tensor(np.flatnonzero(folds == fold))
    train = torch.as_tensor(np.flatnonzero(folds != fold))
    expected = {'fold': fold, 'arm': arm, 'coefficient': coefficient, 'epochs': EPOCHS,
                'training_images': len(train), 'validation_images': len(valid),
                'initial_sha256': baseline.digest(initial)}
    if receipt.exists():
        archived = evaluation.cv.read_json(receipt)
        evaluation.check(all(archived[key] == value for key, value in expected.items()) and
                         archived['probability_sha256'] == baseline.digest(probabilities) and
                         archived['checkpoint_sha256'] == baseline.digest(checkpoint),
                         f'{arm}, fold {fold}: archived receipt differs')
        values = np.load(probabilities, allow_pickle=False)
    else:
        device = torch.device('cuda')
        model, stats = continue_training(images, labels, train, initial, coefficient, device, arm, fold)
        pending = checkpoint.with_suffix('.pt.partial')
        torch.save(model.state_dict(), pending)
        del model
        model = restore(pending, device)
        values = baseline.predict(model, 'b0', images, valid, device)
        del model
    evaluation.check(values.shape == (len(valid), len(baseline.CLASSES)) and np.isfinite(values).all() and
                     np.all((values >= 0) & (values <= 1)) and np.allclose(values.sum(axis=1), 1, atol=1e-5),
                     f'{arm}, fold {fold}: invalid probabilities')
    if not receipt.exists():
        pending.replace(checkpoint)
        temp_values = probabilities.with_suffix('.npy.partial')
        with temp_values.open('wb') as stream:
            np.save(stream, values, allow_pickle=False)
        temp_values.replace(probabilities)
        write_once(receipt, {**expected, **stats, 'checkpoint_sha256': baseline.digest(checkpoint),
                             'probability_sha256': baseline.digest(probabilities)})
    print(f'{arm}, fold {fold}: verified {len(valid)} validation predictions', flush=True)
    return values, baseline.digest(receipt)


def run(args):
    artifacts, source = args.artifacts.resolve(), args.images.resolve()
    runs = artifacts / 'runs'
    base = runs / evaluation.SOURCES['448']
    raw_cache = base / 'development-images.uint8'
    cache_receipt = base / 'development-images.json'
    dev, folds, frozen = evaluation.development(artifacts)
    protocol = evaluation.cv.read_json(base / 'protocol.json')
    cache = evaluation.cv.read_json(cache_receipt)
    evaluation.check(protocol['input_size'] == 448 and torch.cuda.is_available() and
                     torch.cuda.get_device_name() == protocol['gpu'] and
                     str(torch.__version__) == protocol['torch'] and torch.version.cuda == protocol['cuda'] and
                     str(resolution.torchvision.__version__) == protocol['torchvision'] and
                     baseline.SEED == protocol['seed'] and list(baseline.CONFIG['b0']) ==
                     [protocol[key] for key in ('max_epochs', 'batch_size', 'learning_rate')],
                     '448 runtime or training configuration does not match the archived protocol')
    evaluation.check(cache['shape'] == [len(dev), 3, 448, 448] and raw_cache.is_file(),
                     'Required 448 development cache is missing or invalid')
    torch.set_num_threads(protocol['cpu_threads'])
    anchor = seal_inputs(runs)
    lock = {**frozen, 'candidate': 'pair_cost', 'split': 'dev', 'input_size': 448,
            'image_root': str(source), 'images': len(dev), 'epochs': EPOCHS, 'arms': ARMS,
            'initialization': 'same archived best 448 development checkpoint per fold',
            'guardrail_controls': ['448', 'continuation'], 'guardrails': list(evaluation.GUARDRAILS),
            'loss': 'weighted CE plus weighted mean opposite-class probability for normal and diabetes',
            'learning_rate': protocol['learning_rate'], 'batch_size': protocol['batch_size'],
            'bootstrap_seed': baseline.SEED, 'bootstrap_replicates': 2000,
            'reference_inputs': anchor, 'cache_receipt_sha256': baseline.digest(cache_receipt),
            'cache_sha256': cache['sha256'], 'launcher_sha256': baseline.digest(Path(__file__)),
            'original_runner_sha256': baseline.digest(Path(baseline.__file__)),
            'resolution_runner_sha256': baseline.digest(Path(resolution.__file__)),
            'source_seal_helper_sha256': baseline.digest(Path(seal_inputs.__code__.co_filename)),
            'oof_evaluator_sha256': baseline.digest(Path(evaluation.__file__)),
            'bootstrap_helper_sha256': baseline.digest(Path(evaluation.paired_summary.__code__.co_filename)),
            'comparison_helper_sha256': baseline.digest(Path(evaluation.cv.__file__))}
    out = runs / 'b0-pair-cost-oof'
    out.mkdir(exist_ok=True)
    with exclusive_run(out / '.run.lock'):
        write_once(out / 'locked.json', lock)
        print('Locked matched 448 continuation experiment', flush=True)
        if args.stage == 'lock':
            return
        probabilities, evidence = {}, {}
        reference = evaluation.cv.read_json(runs / evaluation.SOURCES['224'] / 'protocol.json')
        for size in ('224', '448'):
            probabilities[size], evidence[size] = evaluation.read_oof(runs / evaluation.SOURCES[size], dev, folds,
                                                                     size, frozen, reference)
        evaluation.check(anchor == seal_inputs(runs), 'Source runs changed while preparing matched continuations')
        images = resolution.prepare_images(base, dev, source, 448)
        labels = torch.tensor([baseline.CLASSES.index(row['label']) for row in dev])
        for arm in ARMS:
            probabilities[arm] = np.empty_like(probabilities['448'])
            evidence[arm] = {}
        for fold in range(5):
            for arm, coefficient in ARMS.items():
                values, receipt_hash = saved_fold(out, base, images, labels, folds, arm, coefficient, fold)
                probabilities[arm][folds == fold] = values
                evidence[arm][str(fold)] = receipt_hash
        evaluation.evaluate(out, lock, dev, folds, probabilities, evidence)
        paired = evaluation.compare(dev, labels.numpy(), probabilities['continuation'].argmax(axis=1),
                                    probabilities['pair_cost'].argmax(axis=1))
        meets_matched = dict(zip(evaluation.GUARDRAILS, (
            paired['diabetes_to_normal_rate']['delta'] < 0,
            paired['normal_to_diabetes_rate']['delta'] <= 0,
            paired['macro_f1']['delta'] >= 0,
        ), strict=True))
        result = evaluation.cv.read_json(out / 'result.json')
        advance = result['advance_candidate'] and all(meets_matched.values())
        write_once(out / 'matched-comparison.json', {
            'result_sha256': baseline.digest(out / 'result.json'), 'paired': paired,
            'guardrails_vs_matched_control': meets_matched, 'advance_after_matched_control': advance,
        })
        print(f'Completed matched-continuation contrast; advance_after_matched_control={advance}', flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('stage', choices=('lock', 'train'))
    for name in ('artifacts', 'images'):
        parser.add_argument(f'--{name}', required=True, type=Path)
    run(parser.parse_args())
