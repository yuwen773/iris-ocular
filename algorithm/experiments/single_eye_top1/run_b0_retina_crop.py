"""Run the B0 fundus-crop candidate on the frozen development set.

The candidate keeps everything the 448 control keeps - the patient folds,
the seed, the initial weights, the batch size, the epoch budget, the early
stopping rule and the final resize - and changes one thing: the fundus
region is located first and the black border around it is cropped away
before the same proportional resize and black padding are applied.
"""
import argparse
import json
import time
from pathlib import Path

import numpy as np
import torch
import torchvision

import retina_crop
import run as baseline
import run_b0_resolution as control


def decode(path, size):
    """Decode one photograph after cropping the fundus region away."""
    with baseline.Image.open(path) as image:
        cropped, info = retina_crop.crop_fundus(image.convert('RGB'))
        target = (size, size)
        resized = baseline.ImageOps.contain(cropped, target, baseline.Image.Resampling.BILINEAR)
        return baseline.pil_to_tensor(baseline.ImageOps.pad(resized, target, color=0)), info


def crop_summary(records):
    """Summarise the crop decisions of a development set."""
    status = {}
    reason = {}
    for record in records:
        status[record['status']] = status.get(record['status'], 0) + 1
        reason[record['reason']] = reason.get(record['reason'], 0) + 1
    removed = np.array([record['removed_fraction'] for record in records])
    fill = np.array([record['fill_ratio'] for record in records])
    return {
        'images': len(records),
        'status': status,
        'reason': reason,
        'fallback_rate': status.get('fallback', 0) / len(records),
        'removed_fraction': {'median': float(np.median(removed)), 'p90': float(np.quantile(removed, 0.9)),
                             'max': float(removed.max()), 'min': float(removed.min())},
        'fill_ratio': {'min': float(fill.min()), 'p10': float(np.quantile(fill, 0.1)),
                       'median': float(np.median(fill))},
    }


def prepare_images(out, rows, root, size):
    """Decode, crop and cache the development images, keeping the audit trail."""
    shape = (len(rows), 3, size, size)
    path = out / 'development-images.uint8'
    metadata = out / 'development-images.json'
    audit_path = out / 'crop-audit.json'
    if metadata.exists():
        recorded = json.loads(metadata.read_text(encoding='utf-8'))
        if path.stat().st_size != np.prod(shape) or baseline.digest(path) != recorded['sha256']:
            raise ValueError('Decoded development cache does not match its receipt')
        if not audit_path.is_file():
            raise ValueError('Decoded development cache has no crop audit')
        print(f'reused decoded cache {path.name}', flush=True)
        return torch.from_numpy(np.memmap(path, mode='c', dtype=np.uint8, shape=shape))

    records = []
    partial = path.with_suffix('.partial')
    start = time.perf_counter()
    with partial.open('wb') as stream:
        for index, row in enumerate(rows, start=1):
            image = (root / row['image_path']).resolve()
            if not image.is_relative_to(root):
                raise ValueError('Image path escapes the dataset')
            tensor, info = decode(image, size)
            stream.write(tensor.numpy().tobytes())
            records.append({'image_path': row['image_path'], **retina_crop.to_dict(info)})
            if index % 500 == 0 or index == len(rows):
                print(f'development images cropped: {index}/{len(rows)}', flush=True)
    candidate_seconds = time.perf_counter() - start
    partial.replace(path)

    control_start = time.perf_counter()
    sample = rows[::max(1, len(rows) // 300)][:300]
    for row in sample:
        control.decode((root / row['image_path']).resolve(), size)
    control_seconds = time.perf_counter() - control_start

    baseline.write_json(metadata, {'shape': shape, 'sha256': baseline.digest(path)})
    baseline.write_json(audit_path, {
        'images': len(records),
        'crop_module_sha256': baseline.digest(Path(retina_crop.__file__)),
        'crop_config': {'detect_long_edge': retina_crop.DETECT_LONG_EDGE,
                        'margin_ratio': retina_crop.MARGIN_RATIO,
                        'min_component_fraction': retina_crop.MIN_COMPONENT_FRACTION,
                        'min_fill_ratio': retina_crop.MIN_FILL_RATIO,
                        'min_side_fraction': retina_crop.MIN_SIDE_FRACTION},
        'preprocessing_seconds': {
            'candidate_total': candidate_seconds,
            'candidate_ms_per_image': candidate_seconds / len(rows) * 1000,
            'control_sample_images': len(sample),
            'control_total': control_seconds,
            'control_ms_per_image': control_seconds / len(sample) * 1000,
        },
        'summary': crop_summary(records),
        'records': records,
    })
    return torch.from_numpy(np.memmap(path, mode='c', dtype=np.uint8, shape=shape))


def run_fold(args, fold, images, labels, assignments, device, weights):
    val = torch.where(assignments == fold)[0]
    train = torch.where(assignments != fold)[0]
    stem = args.out / f'{args.stage}-b0-fold{fold}'
    checkpoint, predictions, receipt_path = (stem.with_suffix(ext) for ext in ('.pt', '.npy', '.json'))
    if receipt_path.exists():
        receipt = json.loads(receipt_path.read_text(encoding='utf-8'))
        if baseline.digest(checkpoint) != receipt['checkpoint_sha256'] or baseline.digest(predictions) != receipt['prediction_sha256']:
            raise ValueError(f'saved fold does not match hashes: {stem.name}')
        print(f'reused {stem.name}', flush=True)
        return val, np.load(predictions, allow_pickle=False), receipt

    print(f'{args.stage}, cropped 448 px, fold {fold}: train={len(train)}, validation={len(val)}', flush=True)
    epochs = 1 if args.stage == 'smoke' else baseline.CONFIG['b0'][0]
    model, receipt = baseline.train('b0', images, labels, train, val, epochs, device, weights)
    torch.save(model.state_dict(), checkpoint)
    del model
    restored = baseline.make_model('b0').to(device)
    restored.load_state_dict(torch.load(checkpoint, map_location=device, weights_only=True))
    values = baseline.predict(restored, 'b0', images, val, device)
    if values.shape != (len(val), len(baseline.CLASSES)) or not np.isfinite(values).all():
        raise ValueError('Invalid fold probabilities after checkpoint reload')
    np.save(predictions, values, allow_pickle=False)
    receipt.update(fold=fold, train_images=len(train), validation_images=len(val),
                   checkpoint_sha256=baseline.digest(checkpoint), prediction_sha256=baseline.digest(predictions))
    baseline.write_json(receipt_path, receipt)
    print(f'completed fold {fold}, best epoch {receipt["best_epoch"]}, {receipt["seconds"]:.1f}s, '
          f'{receipt["peak_gpu_bytes"] / 2**20:.0f} MiB peak allocated', flush=True)
    return val, values, receipt


def main(args):
    artifacts = args.artifacts
    manifest = artifacts / 'manifest_reviewed.csv'
    folds_path = artifacts / 'fold_assignment_reviewed.csv'
    weights = artifacts / 'pretrained' / baseline.B0_WEIGHT_FILE
    control_protocol_path = args.control / 'protocol.json'
    control_protocol = json.loads(control_protocol_path.read_text(encoding='utf-8'))
    torch.set_num_threads(control_protocol['cpu_threads'])
    device = torch.device('cuda')
    hashes_and_versions = {
        'manifest_sha256': baseline.digest(manifest), 'fold_sha256': baseline.digest(folds_path),
        'runner_sha256': baseline.digest(Path(baseline.__file__)), 'b0_weights_sha256': baseline.digest(weights),
        'torch': str(torch.__version__), 'torchvision': str(torchvision.__version__),
        'cuda': torch.version.cuda, 'gpu': torch.cuda.get_device_name(), 'seed': baseline.SEED,
        'classes': list(baseline.CLASSES),
    }
    for key, value in hashes_and_versions.items():
        if value != control_protocol[key]:
            raise ValueError(f'Control protocol mismatch: {key}')
    epochs, batch, learning_rate = baseline.CONFIG['b0']
    if [epochs, batch, learning_rate] != [control_protocol[key] for key in
                                          ('max_epochs', 'batch_size', 'learning_rate')]:
        raise ValueError('Control B0 training configuration mismatch')
    if control_protocol['input_size'] != args.size:
        raise ValueError('Control input size mismatch')
    batch = args.batch_size if args.batch_size is not None else batch
    baseline.CONFIG['b0'] = (epochs, batch, learning_rate)
    protocol = {
        **hashes_and_versions, 'crop_runner_sha256': baseline.digest(Path(__file__)),
        'crop_module_sha256': baseline.digest(Path(retina_crop.__file__)),
        'control_protocol_sha256': baseline.digest(control_protocol_path),
        'preprocessing': 'fundus_crop', 'input_size': args.size, 'batch_size': batch,
        'max_epochs': epochs, 'learning_rate': learning_rate, 'cpu_threads': torch.get_num_threads(),
        'crop_config': {'detect_long_edge': retina_crop.DETECT_LONG_EDGE,
                        'margin_ratio': retina_crop.MARGIN_RATIO,
                        'min_component_fraction': retina_crop.MIN_COMPONENT_FRACTION,
                        'min_fill_ratio': retina_crop.MIN_FILL_RATIO,
                        'min_side_fraction': retina_crop.MIN_SIDE_FRACTION},
    }
    args.out.mkdir(parents=True, exist_ok=True)
    protocol_path = args.out / 'protocol.json'
    if protocol_path.exists() and protocol != json.loads(protocol_path.read_text(encoding='utf-8')):
        raise ValueError('Crop protocol changed; use a fresh output directory')
    baseline.write_json(protocol_path, protocol)
    if args.stage == 'cv' and not (args.out / 'smoke.json').is_file():
        raise ValueError('Fold 0 smoke must pass before full CV')

    manifest_rows = baseline.read_csv(manifest)
    dev = [row for row in manifest_rows if row['split'] == 'dev']
    test_ids = {row['patient_id'] for row in manifest_rows if row['split'] == 'test'}
    folds = {row['patient_id']: int(row['fold']) for row in baseline.read_csv(folds_path)}
    if len(dev) != 3685 or len({row['image_path'] for row in dev}) != len(dev) or test_ids.intersection(folds):
        raise ValueError('Invalid development manifest or holdout overlap')
    assignments = torch.tensor([folds[row['patient_id']] for row in dev])
    labels = torch.tensor([baseline.CLASSES.index(row['label']) for row in dev])
    images = prepare_images(args.out, dev, args.images.resolve(), args.size)
    oof = np.full((len(dev), len(baseline.CLASSES)), np.nan, dtype=np.float32)
    receipts = []
    stage_folds = [0] if args.stage == 'smoke' else range(5)
    for fold in stage_folds:
        indices, values, receipt = run_fold(args, fold, images, labels, assignments, device, weights)
        oof[indices.numpy()] = values
        receipts.append(receipt)
    selected = torch.where(assignments == 0)[0].tolist() if args.stage == 'smoke' else list(range(len(dev)))
    metrics = baseline.save_predictions(args.out / f'{args.stage}-b0.csv',
                                        [dev[index] for index in selected], oof[selected])
    baseline.write_json(args.out / f'{args.stage}.json', {'folds': receipts, 'metrics': metrics})


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('stage', choices=('smoke', 'cv'))
    parser.add_argument('--size', type=int, choices=(224, 448), required=True)
    parser.add_argument('--batch-size', type=int, choices=(16, 32))
    for name in ('artifacts', 'images', 'out', 'control'):
        parser.add_argument(f'--{name}', type=Path, required=True)
    main(parser.parse_args())
