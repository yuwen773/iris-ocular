"""Compare original and horizontal-flip B0 448 inference on development folds."""
import argparse
from pathlib import Path

import numpy as np
import torch

import evaluate_b0_oof as evaluation
import run as baseline
import run_b0_resolution as resolution
from run_b0_holdout import exclusive_run, restore, write_once


def seal_inputs(runs):
    return {size: {name: baseline.digest(runs / evaluation.SOURCES[size] / name)
                   for name in ('protocol.json', 'cv.json', 'cv-b0.csv')}
            for size in ('224', '448')}


def fold_flip(out, directory, images, indices, fold):
    values_path = out / f'flip-fold{fold}.npy'
    receipt_path = out / f'flip-fold{fold}.json'
    if receipt_path.exists():
        receipt = evaluation.cv.read_json(receipt_path)
        evaluation.check(receipt['fold'] == fold and receipt['images'] == len(indices) and
                         receipt['sha256'] == baseline.digest(values_path), 'Corrupt flipped probabilities')
        values = np.load(values_path, allow_pickle=False)
    else:
        device = torch.device('cuda')
        model = restore(directory / f'cv-b0-fold{fold}.pt', device)
        batches = []
        for batch in torch.as_tensor(indices).split(32):
            flipped = images[batch].flip((-1,))
            batches.append(baseline.predict(model, 'b0', flipped, torch.arange(len(batch)), device))
        values = np.concatenate(batches)
    evaluation.check(values.shape == (len(indices), len(baseline.CLASSES)) and np.isfinite(values).all() and
                     np.all((values >= 0) & (values <= 1)) and np.allclose(values.sum(axis=1), 1, atol=1e-5),
                     f'Invalid flipped probabilities in fold {fold}')
    if not receipt_path.exists():
        partial = values_path.with_suffix('.partial')
        with partial.open('wb') as stream:
            np.save(stream, values, allow_pickle=False)
        partial.replace(values_path)
        write_once(receipt_path, {'fold': fold, 'images': len(indices), 'sha256': baseline.digest(values_path)})
    print(f'Flip probabilities verified for fold {fold} ({len(indices)} images)', flush=True)
    return values, baseline.digest(receipt_path)


def main(args):
    artifacts, source = args.artifacts.resolve(), args.images.resolve()
    runs = artifacts / 'runs'
    base = runs / evaluation.SOURCES['448']
    raw_cache = base / 'development-images.uint8'
    cache_receipt = base / 'development-images.json'
    dev, folds, inputs = evaluation.development(artifacts)
    specification = evaluation.cv.read_json(base / 'protocol.json')
    evaluation.check(specification['input_size'] == 448 and torch.cuda.is_available() and
                     torch.cuda.get_device_name() == specification['gpu'] and
                     str(torch.__version__) == specification['torch'] and
                     torch.version.cuda == specification['cuda'] and
                     str(resolution.torchvision.__version__) == specification['torchvision'],
                     '448 runtime does not match the archived protocol')
    torch.set_num_threads(specification['cpu_threads'])
    recorded = evaluation.cv.read_json(cache_receipt)
    evaluation.check(recorded['shape'] == [len(dev), 3, 448, 448] and raw_cache.is_file(),
                     'Required development image cache is missing or invalid')
    anchor = seal_inputs(runs)
    lock = {
        **inputs, 'candidate': 'flip', 'split': 'dev', 'input_size': 448,
        'image_root': str(source), 'development_images': len(dev),
        'development_patients': len({row['patient_id'] for row in dev}),
        'views': ['original', 'horizontal_flip'], 'class_probability_weights': [0.5, 0.5],
        'guardrails_vs_448': list(evaluation.GUARDRAILS),
        'bootstrap_seed': baseline.SEED, 'bootstrap_replicates': 2000,
        'input_run_sha256': anchor, 'cache_receipt_sha256': baseline.digest(cache_receipt),
        'cache_sha256': recorded['sha256'], 'launcher_sha256': baseline.digest(Path(__file__)),
        'training_runner_sha256': baseline.digest(Path(baseline.__file__)),
        'resolution_runner_sha256': baseline.digest(Path(resolution.__file__)),
        'evaluation_runner_sha256': baseline.digest(Path(evaluation.__file__)),
        'comparison_helper_sha256': baseline.digest(Path(evaluation.cv.__file__)),
        'bootstrap_helper_sha256': baseline.digest(Path(evaluation.paired_summary.__code__.co_filename)),
    }
    out = runs / 'b0-flip-oof'
    out.mkdir(exist_ok=True)
    with exclusive_run(out / '.run.lock'):
        write_once(out / 'locked.json', lock)
        print('Locked 448 horizontal-flip development OOF comparison', flush=True)
        if args.stage == 'lock':
            return
        reference = evaluation.cv.read_json(runs / evaluation.SOURCES['224'] / 'protocol.json')
        original, evidence = {}, {}
        for size in ('224', '448'):
            original[size], evidence[size] = evaluation.read_oof(runs / evaluation.SOURCES[size], dev, folds,
                                                               size, inputs, reference)
        evaluation.check(seal_inputs(runs) == anchor, 'OOF sources changed while reading')
        cache = resolution.prepare_images(base, dev, source, 448)
        predictions = np.empty_like(original['448'])
        receipt_hashes = {}
        for fold in range(5):
            indices = np.flatnonzero(folds == fold)
            predictions[indices], receipt_hashes[str(fold)] = fold_flip(out, base, cache, indices, fold)
        original['flip'] = (original['448'] + predictions) / 2
        evidence['flip'] = {'fold_receipt_sha256': receipt_hashes}
        evaluation.evaluate(out, lock, dev, folds, original, evidence)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('stage', choices=('lock', 'evaluate'))
    for name in ('artifacts', 'images'):
        parser.add_argument(f'--{name}', required=True, type=Path)
    main(parser.parse_args())
