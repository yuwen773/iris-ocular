"""Run the B0 input-size comparison on the frozen development set."""
import argparse
import json
from pathlib import Path

import numpy as np
import torch
import torchvision

import run as baseline


def decode(path, size):
    if size == 224:
        return baseline.decode(path)
    with baseline.Image.open(path) as image:
        target = (size, size)
        image = baseline.ImageOps.contain(image.convert('RGB'), target, baseline.Image.Resampling.BILINEAR)
        return baseline.pil_to_tensor(baseline.ImageOps.pad(image, target, color=0))


def prepare_images(out, rows, root, size):
    """Keep the decoded tensors file-backed so CV fits in limited system RAM."""
    shape = (len(rows), 3, size, size)
    path = out / 'development-images.uint8'
    metadata = out / 'development-images.json'
    if metadata.exists():
        recorded = json.loads(metadata.read_text(encoding='utf-8'))
        if path.stat().st_size != np.prod(shape) or baseline.digest(path) != recorded['sha256']:
            raise ValueError('Decoded development cache does not match its receipt')
    else:
        partial = path.with_suffix('.partial')
        with partial.open('wb') as stream:
            for index, row in enumerate(rows, start=1):
                image = (root / row['image_path']).resolve()
                if not image.is_relative_to(root):
                    raise ValueError('Image path escapes the dataset')
                stream.write(decode(image, size).numpy().tobytes())
                if index % 500 == 0 or index == len(rows):
                    print(f'development images decoded: {index}/{len(rows)}', flush=True)
        partial.replace(path)
        baseline.write_json(metadata, {'shape': shape, 'sha256': baseline.digest(path)})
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

    print(f'{args.stage}, {args.size} px, fold {fold}: train={len(train)}, validation={len(val)}', flush=True)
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
    first = artifacts / 'runs/first-comparison'
    manifest = artifacts / 'manifest_reviewed.csv'
    folds_path = artifacts / 'fold_assignment_reviewed.csv'
    weights = artifacts / 'pretrained' / baseline.B0_WEIGHT_FILE
    reference_protocol = first / 'protocol.json'
    reference = json.loads(reference_protocol.read_text(encoding='utf-8'))
    torch.set_num_threads(reference['cpu_threads'])
    device = torch.device('cuda')
    hashes_and_versions = {
        'manifest_sha256': baseline.digest(manifest), 'fold_sha256': baseline.digest(folds_path),
        'runner_sha256': baseline.digest(Path(baseline.__file__)), 'b0_weights_sha256': baseline.digest(weights),
        'torch': str(torch.__version__), 'torchvision': str(torchvision.__version__),
        'cuda': torch.version.cuda, 'gpu': torch.cuda.get_device_name(), 'seed': baseline.SEED,
        'classes': list(baseline.CLASSES),
    }
    for key, value in hashes_and_versions.items():
        if value != reference[key]:
            raise ValueError(f'Baseline protocol mismatch: {key}')
    epochs, batch, learning_rate = baseline.CONFIG['b0']
    if [epochs, batch, learning_rate] != reference['models']['b0']:
        raise ValueError('Baseline B0 training configuration mismatch')
    batch = args.batch_size if args.batch_size is not None else batch
    baseline.CONFIG['b0'] = (epochs, batch, learning_rate)
    protocol = {
        **hashes_and_versions, 'resolution_runner_sha256': baseline.digest(Path(__file__)),
        'baseline_protocol_sha256': baseline.digest(reference_protocol),
        'input_size': args.size, 'batch_size': batch, 'max_epochs': epochs, 'learning_rate': learning_rate,
        'cpu_threads': torch.get_num_threads(),
    }
    args.out.mkdir(parents=True, exist_ok=True)
    protocol_path = args.out / 'protocol.json'
    if protocol_path.exists() and protocol != json.loads(protocol_path.read_text(encoding='utf-8')):
        raise ValueError('Resolution protocol changed; use a fresh output directory')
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
    for name in ('artifacts', 'images', 'out'):
        parser.add_argument(f'--{name}', type=Path, required=True)
    main(parser.parse_args())

