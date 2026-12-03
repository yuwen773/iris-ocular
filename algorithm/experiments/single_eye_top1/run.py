"""Run the isolated single-eye Top-1 benchmark from a reviewed manifest."""

import argparse
from collections import Counter
import csv
import hashlib
import json
import platform
import statistics
import time
from pathlib import Path

import numpy as np
import torch
from PIL import Image, ImageOps
from torch import nn
from torchvision.models import efficientnet_b0
from torchvision.transforms.functional import pil_to_tensor


CLASSES = ('normal', 'amd', 'cataract', 'diabetes', 'glaucoma', 'hypertension', 'myopia', 'other')
MODELS = ('dinov2', 'b0')
DINO_REVISION = '150c8e7bb7cef2d30ec31b13a517af14840ee3f7'
DINO_SHA256 = 'ae1e99fcefd534ed978cdeb8326f08030c96e28b7a81ffcbc98a857c84d14be1'
B0_WEIGHT_FILE = 'efficientnet_b0_rwightman-7f5810bc.pth'
B0_SHA256 = '7f5810bc96def8f7552d5b7e68d53c4786f81167d28291b21c0d90e1fca14934'
CONFIG = {'dinov2': (40, 128, 0.002), 'b0': (12, 32, 0.0003)}
SEED = 42


def digest(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def read_csv(path):
    with path.open(encoding='utf-8', newline='') as stream:
        return list(csv.DictReader(stream))


def write_json(path, payload):
    partial = path.with_suffix('.partial')
    partial.write_text(json.dumps(payload, indent=2) + '\n', encoding='utf-8')
    partial.replace(path)


def decode(path):
    with Image.open(path) as image:
        image = ImageOps.contain(image.convert('RGB'), (224, 224), Image.Resampling.BILINEAR)
        return pil_to_tensor(ImageOps.pad(image, (224, 224), color=0))


def normalize(images):
    mean = images.new_tensor([0.485, 0.456, 0.406], dtype=torch.float32)[None, :, None, None]
    std = images.new_tensor([0.229, 0.224, 0.225], dtype=torch.float32)[None, :, None, None]
    return (images.float() / 255 - mean) / std


def metrics(truth, prediction):
    matrix = np.bincount(8 * np.asarray(truth) + prediction, minlength=64).reshape(8, 8)
    true_positive = np.diag(matrix)
    support, predicted = matrix.sum(axis=1), matrix.sum(axis=0)
    recall = np.divide(true_positive, support, out=np.zeros(8), where=support > 0)
    f1 = np.divide(2 * true_positive, support + predicted, out=np.zeros(8), where=support + predicted > 0)
    return {'macro_f1': float(f1.mean()), 'accuracy': float(true_positive.sum() / matrix.sum()),
            'recall': dict(zip(CLASSES, recall.tolist())), 'support': dict(zip(CLASSES, support.tolist())),
            'confusion': matrix.tolist()}


def load_encoder(local):
    from transformers import AutoModel

    if digest(local / 'model.safetensors') != DINO_SHA256:
        raise ValueError('Unexpected DINOv2 weights hash')
    model = AutoModel.from_pretrained(local, use_safetensors=True, local_files_only=True)
    return model.eval().requires_grad_(False)


def encode(encoder, images):
    return encoder(pixel_values=normalize(images)).last_hidden_state[:, 0]


@torch.inference_mode()
def features(encoder, images, device):
    encoder.to(device)
    return torch.cat([encode(encoder, batch.to(device)).cpu() for batch in images.split(32)])


def make_model(name, weights=None):
    if name == 'dinov2':
        return nn.Linear(384, 8)
    model = efficientnet_b0(weights=None)
    if weights is not None:
        model.load_state_dict(torch.load(weights, map_location='cpu', weights_only=True))
    model.classifier[1] = nn.Linear(model.classifier[1].in_features, 8)
    return model


def logits_for(model, name, x):
    return model(normalize(x) if name == 'b0' else x)


@torch.inference_mode()
def predict(model, name, images, indices, device):
    model.eval()
    return torch.cat([logits_for(model, name, images[index].to(device)).softmax(1).cpu()
                      for index in indices.split(32)]).numpy()


def train(name, images, labels, train_indices, val_indices, epochs, device, weights):
    torch.manual_seed(SEED)
    _, batch_size, lr = CONFIG[name]
    model = make_model(name, weights).to(device)
    optimizer = torch.optim.AdamW(model.parameters(), lr=lr, weight_decay=0.01)
    counts = torch.bincount(labels[train_indices], minlength=8).float()
    if not torch.all(counts > 0):
        raise ValueError('Missing training category')
    weights = counts.rsqrt()
    loss_fn = nn.CrossEntropyLoss(weight=(weights / weights.mean()).to(device))
    scaler = torch.amp.GradScaler('cuda', enabled=name == 'b0')
    torch.cuda.reset_peak_memory_stats()
    start = time.perf_counter()
    best_f1, best_epoch, best_state = -1, 0, None
    for epoch in range(1, epochs + 1):
        model.train()
        batches = train_indices[torch.randperm(len(train_indices))].split(batch_size)
        for index in batches:
            x, y = images[index].to(device), labels[index].to(device)
            if name == 'b0':
                flip = torch.rand(len(x), device=device) < 0.5
                x[flip] = x[flip].flip([-1])
            optimizer.zero_grad(set_to_none=True)
            with torch.autocast('cuda', enabled=name == 'b0'):
                loss = loss_fn(logits_for(model, name, x), y)
            if not torch.isfinite(loss):
                raise ValueError(f'{name}: non-finite loss at epoch {epoch}')
            scaler.scale(loss).backward()
            scaler.step(optimizer)
            scaler.update()
        if val_indices is None:
            print(f'{name} final epoch {epoch}/{epochs}', flush=True)
            continue
        probabilities = predict(model, name, images, val_indices, device)
        f1 = metrics(labels[val_indices].numpy(), probabilities.argmax(1))['macro_f1']
        print(f'{name} epoch {epoch}/{epochs} macro_f1={f1:.4f}', flush=True)
        if f1 > best_f1:
            best_f1, best_epoch = f1, epoch
            best_state = {key: value.detach().cpu().clone() for key, value in model.state_dict().items()}
        if epoch - best_epoch >= 4:
            break
    torch.cuda.synchronize()
    stats = {'seconds': time.perf_counter() - start, 'peak_gpu_bytes': torch.cuda.max_memory_allocated(),
             'best_epoch': best_epoch if val_indices is not None else epochs}
    if best_state is not None:
        model.load_state_dict(best_state)
    return model, stats


def save_predictions(path, rows, probabilities):
    if probabilities.shape != (len(rows), len(CLASSES)) or not np.isfinite(probabilities).all():
        raise ValueError('Invalid prediction matrix')
    predictions = [dict(row, prediction=CLASSES[int(prob.argmax())], probability=float(prob.max()))
                   for row, prob in zip(rows, probabilities)]
    with path.open('w', encoding='utf-8', newline='') as stream:
        writer = csv.DictWriter(stream, fieldnames=list(predictions[0]))
        writer.writeheader()
        writer.writerows(predictions)
    result = metrics([CLASSES.index(row['label']) for row in predictions], probabilities.argmax(1))
    errors = [row for row in predictions if row['label'] != row['prediction']]
    groups = Counter((row['label'], row['prediction']) for row in errors)
    result['common_errors'] = []
    for (label, predicted), count in groups.most_common(8):
        examples = sorted((row for row in errors if (row['label'], row['prediction']) == (label, predicted)),
                          key=lambda row: -row['probability'])
        result['common_errors'].append({'label': label, 'prediction': predicted, 'count': count,
                                        'examples': [row['image_path'] for row in examples[:3]]})
    return result


@torch.inference_mode()
def benchmark(model, name, encoder, paths):
    result = {}
    for device in ('cpu', 'cuda'):
        model.to(device).eval()
        if encoder is not None:
            encoder.to(device)
        if device == 'cuda':
            torch.cuda.reset_peak_memory_stats()
        durations = []
        for index, path in enumerate(paths[:8] + paths):
            start = time.perf_counter()
            x = decode(path).unsqueeze(0).to(device)
            if name == 'dinov2':
                x = encode(encoder, x)
            logits_for(model, name, x).argmax(1).item()
            if index >= 8:
                durations.append((time.perf_counter() - start) * 1000)
        result[device] = {'samples': len(durations), 'p50_ms': float(np.quantile(durations, 0.5)),
                          'p95_ms': float(np.quantile(durations, 0.95))}
        if device == 'cuda':
            result[device]['peak_gpu_bytes'] = torch.cuda.max_memory_allocated()
    return result


def paired_comparison(rows, first, second):
    truth = np.array([CLASSES.index(row['label']) for row in rows])
    patient_ids = np.array([row['patient_id'] for row in rows])
    _, indices = np.unique(patient_ids, return_inverse=True)
    total = int(indices.max()) + 1
    group_matrices = []
    for predictions in (first, second):
        group_matrices.append(np.bincount(indices * 64 + truth * 8 + predictions,
                                         minlength=total * 64).reshape(total, 8, 8))
    rng = np.random.default_rng(SEED)
    delta = []
    for _ in range(2000):
        sample = rng.integers(0, total, size=total)
        f1 = []
        for group in group_matrices:
            matrix = group[sample].sum(axis=0)
            denom = matrix.sum(axis=1) + matrix.sum(axis=0)
            f1.append(np.divide(2 * np.diag(matrix), denom, out=np.zeros(8), where=denom > 0).mean())
        delta.append(f1[0] - f1[1])
    first_metrics, second_metrics = metrics(truth, first), metrics(truth, second)
    recall_diffs = {key: first_metrics['recall'][key] - second_metrics['recall'][key] for key in CLASSES}
    interval = np.quantile(delta, [0.025, 0.975]).tolist()
    return {'macro_f1_delta_dinov2_minus_b0': first_metrics['macro_f1'] - second_metrics['macro_f1'],
            'patient_paired_95ci': interval, 'recall_deltas': recall_diffs,
            'cost_tiebreak': interval[0] <= 0 <= interval[1] and max(map(abs, recall_diffs.values())) <= 0.05 + 1e-12}


def choose(comparison, models):
    difference = comparison['macro_f1_delta_dinov2_minus_b0']
    if not comparison['cost_tiebreak']:
        return 'dinov2' if difference > 0 else 'b0' if difference < 0 else None
    costs = {name: models[name]['inference']['cpu']['p95_ms'] for name in MODELS}
    return min(costs, key=costs.get) if costs['dinov2'] != costs['b0'] else None


def sample_paths(rows, root):
    return [root / rows[index]['image_path'] for index in np.linspace(0, len(rows) - 1, min(96, len(rows)), dtype=int)]


def run(args):
    from transformers import __version__ as transformers_version
    from torchvision import __version__ as torchvision_version

    out = args.out
    out.mkdir(parents=True, exist_ok=True)
    audit = json.loads(args.review.read_text(encoding='utf-8'))
    if audit['status'] != 'PASS' or audit['manifest_sha256'] != digest(args.manifest) or audit['fold_sha256'] != digest(args.folds):
        raise ValueError('Duplicate review does not match selected inputs')
    rows = read_csv(args.manifest)
    dev = [row for row in rows if row['split'] == 'dev']
    test = [row for row in rows if row['split'] == 'test']
    assignments = read_csv(args.folds)
    folds = {row['patient_id']: int(row['fold']) for row in assignments}
    if len(folds) != len(assignments) or set(folds.values()) != set(range(5)) or set(folds) & {row['patient_id'] for row in test}:
        raise ValueError('Invalid patient folds')
    if len(rows) != len(dev) + len(test) or len({row['image_path'] for row in rows}) != len(rows):
        raise ValueError('Invalid manifest')
    if not dev or not test or any({row['label'] for row in dev if folds[row['patient_id']] == fold} != set(CLASSES) for fold in range(5)):
        raise ValueError('Empty split or missing validation category')
    if not torch.cuda.is_available():
        raise RuntimeError('CUDA unavailable')
    torch.set_num_threads(4)
    device = torch.device('cuda')
    b0_weights = args.weights / B0_WEIGHT_FILE
    b0_sha = digest(b0_weights)
    if b0_sha != B0_SHA256:
        raise ValueError('Unexpected EfficientNet-B0 weights hash')
    labels = torch.tensor([CLASSES.index(row['label']) for row in dev])
    fold_ids = torch.tensor([folds[row['patient_id']] for row in dev])
    protocol = {'manifest_sha256': digest(args.manifest), 'fold_sha256': digest(args.folds),
                'runner_sha256': digest(Path(__file__)), 'models': CONFIG, 'classes': CLASSES,
                'seed': SEED, 'torch': torch.__version__, 'torchvision': torchvision_version,
                'transformers': transformers_version, 'cuda': torch.version.cuda, 'platform': platform.platform(),
                'gpu': torch.cuda.get_device_name(), 'cpu': platform.processor(), 'cpu_threads': torch.get_num_threads(),
                'dinov2_revision': DINO_REVISION, 'dinov2_sha256': DINO_SHA256,
                'dinov2_config_sha256': digest(args.weights / 'dinov2/config.json'),
                'b0_weights_sha256': b0_sha}
    protocol = json.loads(json.dumps(protocol))
    protocol_path = out / 'protocol.json'
    if protocol_path.exists() and json.loads(protocol_path.read_text(encoding='utf-8')) != protocol:
        raise ValueError('Run protocol changed. Use a new output directory.')
    write_json(protocol_path, protocol)
    smoke_path = out / 'smoke.json'
    locked_path = out / 'locked.json'
    if args.stage != 'smoke' and not smoke_path.is_file():
        raise ValueError('A successful same-fold smoke run is required')
    completed_path = out / f'{args.stage}.json'
    if completed_path.exists() and (args.stage != 'cv' or locked_path.exists()):
        print(f'{args.stage} already completed for this protocol', flush=True)
        return
    decode_start = time.perf_counter()
    dev_images = torch.stack([decode(args.images / row['image_path']) for row in dev])
    print(f'development images decoded: {len(dev_images)} in {time.perf_counter() - decode_start:.1f}s', flush=True)
    encoder = load_encoder(args.weights / 'dinov2')
    cache_path = out / 'development_features.pt'
    feature_receipt = out / 'development_features.json'
    if feature_receipt.exists():
        extraction = json.loads(feature_receipt.read_text(encoding='utf-8'))
        if digest(cache_path) != extraction['sha256']:
            raise ValueError('Corrupt development feature cache')
        dev_features = torch.load(cache_path, map_location='cpu', weights_only=True)
    else:
        torch.cuda.reset_peak_memory_stats()
        feature_start = time.perf_counter()
        dev_features = features(encoder, dev_images, device)
        extraction = {'seconds': time.perf_counter() - feature_start,
                      'peak_gpu_bytes': torch.cuda.max_memory_allocated()}
        partial_path = cache_path.with_suffix('.partial')
        torch.save(dev_features, partial_path)
        partial_path.replace(cache_path)
        extraction['sha256'] = digest(cache_path)
        write_json(feature_receipt, extraction)
    if dev_features.shape != (len(dev), 384) or not torch.isfinite(dev_features).all():
        raise ValueError('Invalid development feature cache')
    encoder.cpu()
    data = {'dinov2': dev_features, 'b0': dev_images}
    result = {'dinov2_development_features': extraction, 'models': {}}
    oof_predictions = {}
    stage_folds = [0] if args.stage == 'smoke' else list(range(5))

    if args.stage in ('smoke', 'cv'):
        for name in MODELS:
            oof = np.full((len(dev), 8), np.nan, dtype=np.float32)
            stats = []
            for fold in stage_folds:
                validation = torch.where(fold_ids == fold)[0]
                train_indices = torch.where(fold_ids != fold)[0]
                fold_key = f'{args.stage}-{name}-fold{fold}'
                fold_path = out / f'{fold_key}.pt'
                fold_predictions = out / f'{fold_key}.npy'
                fold_receipt = out / f'{fold_key}.json'
                if fold_receipt.exists():
                    receipt = json.loads(fold_receipt.read_text(encoding='utf-8'))
                    if digest(fold_path) != receipt['checkpoint_sha256'] or digest(fold_predictions) != receipt['prediction_sha256']:
                        raise ValueError(f'Corrupt saved fold: {fold_key}')
                    oof[validation.numpy()] = np.load(fold_predictions, allow_pickle=False)
                    stats.append(receipt)
                    print(f'Reused completed {fold_key}', flush=True)
                    continue
                print(f'{args.stage} {name} fold {fold}: train={len(train_indices)}, validation={len(validation)}', flush=True)
                epochs = 1 if args.stage == 'smoke' else CONFIG[name][0]
                model, receipt = train(name, data[name], labels, train_indices, validation, epochs, device, b0_weights)
                torch.save(model.state_dict(), fold_path)
                restored = make_model(name).to(device)
                restored.load_state_dict(torch.load(fold_path, map_location=device, weights_only=True))
                probabilities = predict(restored, name, data[name], validation, device)
                oof[validation.numpy()] = probabilities
                np.save(fold_predictions, probabilities, allow_pickle=False)
                receipt.update(fold=fold, checkpoint_sha256=digest(fold_path), prediction_sha256=digest(fold_predictions))
                write_json(fold_receipt, receipt)
                stats.append(receipt)
                del model, restored
            selected_indices = torch.where(fold_ids == 0)[0].tolist() if args.stage == 'smoke' else list(range(len(dev)))
            selected = [dev[index] for index in selected_indices]
            values = oof[selected_indices]
            summary = save_predictions(out / f'{args.stage}-{name}.csv', selected, values)
            result['models'][name] = {'metrics': summary, 'folds': stats}
            oof_predictions[name] = values.argmax(1)
            if args.stage == 'cv':
                reference = make_model(name)
                reference.load_state_dict(torch.load(out / f'cv-{name}-fold0.pt', weights_only=True))
                result['models'][name]['inference'] = benchmark(reference, name, encoder if name == 'dinov2' else None,
                                                               sample_paths(dev, args.images))
                del reference
                encoder.cpu()
        result['comparison'] = paired_comparison(selected, oof_predictions['dinov2'], oof_predictions['b0'])
        write_json(out / f'{args.stage}.json', result)
        if args.stage == 'cv':
            write_json(locked_path, {'cv_receipt_sha256': digest(out / 'cv.json'),
                                    'cv_winner': choose(result['comparison'], result['models']),
                                    'epochs': {name: int(statistics.median(item['best_epoch'] for item in result['models'][name]['folds'])) for name in MODELS}})
        return

    locked = json.loads(locked_path.read_text(encoding='utf-8'))
    if locked['cv_receipt_sha256'] != digest(out / 'cv.json'):
        raise ValueError('Locked CV receipt changed')
    trained = {}
    for name in MODELS:
        model, receipt = train(name, data[name], labels, torch.arange(len(dev)), None, locked['epochs'][name], device, b0_weights)
        checkpoint = out / f'final-{name}.pt'
        torch.save(model.state_dict(), checkpoint)
        receipt.update(checkpoint_sha256=digest(checkpoint), weight_bytes=checkpoint.stat().st_size)
        if name == 'dinov2':
            receipt['weight_bytes'] += (args.weights / 'dinov2/model.safetensors').stat().st_size
        trained[name] = model.cpu()
        result['models'][name] = {'train': receipt}
    test_images = torch.stack([decode(args.images / row['image_path']) for row in test])
    test_features = features(encoder, test_images, device)
    test_data = {'dinov2': test_features, 'b0': test_images}
    paths = sample_paths(test, args.images)
    for name, model in trained.items():
        model.to(device)
        values = predict(model, name, test_data[name], torch.arange(len(test)), device)
        result['models'][name]['metrics'] = save_predictions(out / f'holdout-{name}.csv', test, values)
        oof_predictions[name] = values.argmax(1)
        result['models'][name]['inference'] = benchmark(model, name, encoder if name == 'dinov2' else None, paths)
        model.cpu()
        encoder.cpu()
    result['comparison'] = paired_comparison(test, oof_predictions['dinov2'], oof_predictions['b0'])
    cv = json.loads((out / 'cv.json').read_text(encoding='utf-8'))['comparison']
    cv_winner = locked['cv_winner']
    test_winner = choose(result['comparison'], result['models'])
    raw_reversal = cv['macro_f1_delta_dinov2_minus_b0'] * result['comparison']['macro_f1_delta_dinov2_minus_b0'] < 0
    result['selection'] = {'cv_winner': cv_winner, 'holdout_winner': test_winner,
                           'raw_macro_f1_order_reversed': raw_reversal,
                           'recommendation': cv_winner if cv_winner == test_winner and not raw_reversal else None}
    write_json(out / 'holdout.json', result)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('stage', choices=['smoke', 'cv', 'holdout'])
    for option in ('manifest', 'images', 'folds', 'review', 'weights', 'out'):
        parser.add_argument(f'--{option}', type=Path, required=True)
    run(parser.parse_args())
