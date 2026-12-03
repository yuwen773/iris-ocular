"""Train the locked B0 448 candidate and evaluate the frozen holdout once."""
import argparse
from collections import Counter
from contextlib import contextmanager
import json
import os
from pathlib import Path
from statistics import median

import numpy as np
import torch
import torchvision

import compare_b0_resolution as comparison
import run as baseline
import run_b0_resolution as resolution


def require(condition, message):
    if not condition:
        raise ValueError(message)


def read_json(path):
    return json.loads(path.read_text(encoding='utf-8'))


def write_once(path, value):
    if path.exists():
        require(read_json(path) == value, f'Existing receipt differs: {path}')
        return
    baseline.write_json(path, value)


def index_rows(rows, fields):
    indexed = {row['image_path']: tuple(row[field] for field in fields) for row in rows}
    require(len(indexed) == len(rows), 'Duplicate image path')
    return indexed


def paths_for(rows, images):
    paths = [(images / row['image_path']).resolve() for row in rows]
    require(len(set(paths)) == len(rows) and
            all(path.is_relative_to(images) and path.is_file() for path in paths),
            'Invalid or missing source image')
    return paths


def freeze(artifacts, images):
    previous = artifacts / 'runs/first-comparison'
    candidate = artifacts / 'runs/b0-448'
    protocol_path = candidate / 'protocol.json'
    protocol = read_json(protocol_path)
    audit = read_json(artifacts / 'duplicate_review.json')
    paths = {
        'manifest_sha256': artifacts / 'manifest_reviewed.csv',
        'fold_sha256': artifacts / 'fold_assignment_reviewed.csv',
        'runner_sha256': Path(baseline.__file__),
        'resolution_runner_sha256': Path(resolution.__file__),
        'baseline_protocol_sha256': previous / 'protocol.json',
        'b0_weights_sha256': artifacts / 'pretrained' / baseline.B0_WEIGHT_FILE,
    }
    for key, path in paths.items():
        require(baseline.digest(path) == protocol[key], f'CV protocol mismatch: {key}')
    require(audit['status'] == 'PASS' and all(audit[key] == protocol[key] for key in
            ('manifest_sha256', 'fold_sha256')), 'Duplicate review mismatch')
    require(torch.cuda.is_available(), 'CUDA required by the CV protocol')
    torch.set_num_threads(protocol['cpu_threads'])
    runtime = {'torch': str(torch.__version__), 'torchvision': str(torchvision.__version__),
               'cuda': torch.version.cuda, 'gpu': torch.cuda.get_device_name(),
               'seed': baseline.SEED, 'classes': list(baseline.CLASSES)}
    require(all(protocol[key] == value for key, value in runtime.items()), 'CV runtime mismatch')
    size = protocol['input_size']
    require(size == 448 and baseline.CONFIG['b0'] == tuple(protocol[key] for key in
            ('max_epochs', 'batch_size', 'learning_rate')), 'B0 training configuration mismatch')

    rows = baseline.read_csv(paths['manifest_sha256'])
    dev = [row for row in rows if row['split'] == 'dev']
    test = [row for row in rows if row['split'] == 'test']
    require(len(rows) == 4340 and len(dev) == 3685 and len(test) == 655, 'Unexpected split sizes')
    index_rows(rows, ())
    paths_for(rows, images)
    dev_ids = {row['patient_id'] for row in dev}
    test_ids = {row['patient_id'] for row in test}
    fold_rows = baseline.read_csv(paths['fold_sha256'])
    assignment = {row['patient_id']: int(row['fold']) for row in fold_rows}
    require(not dev_ids & test_ids and not test_ids & assignment.keys() and
            dev_ids <= assignment.keys() and len(assignment) == len(fold_rows),
            'Invalid patient split or fold assignment')
    original_path = artifacts / 'manifest.csv'
    original_test = [row for row in baseline.read_csv(original_path) if row['split'] == 'test']
    require(test == original_test, 'Frozen holdout manifest changed')
    support = Counter(row['label'] for row in test)
    require(support['diabetes'] == 70 and set(support) == set(baseline.CLASSES),
            'Unexpected holdout class support')

    cv_path = candidate / 'cv.json'
    cv = read_json(cv_path)['folds']
    require(sorted(fold['fold'] for fold in cv) == list(range(5)), 'CV fold receipts incomplete')
    fold_sizes = Counter(assignment[row['patient_id']] for row in dev)
    for fold in cv:
        stem = candidate / f"cv-b0-fold{fold['fold']}"
        require(fold_sizes[fold['fold']] == fold['validation_images'] and
                len(dev) - fold['validation_images'] == fold['train_images'] and
                baseline.digest(stem.with_suffix('.pt')) == fold['checkpoint_sha256'] and
                baseline.digest(stem.with_suffix('.npy')) == fold['prediction_sha256'],
                f'CV fold {fold["fold"]} does not match its receipt')
    best_epochs = [fold['best_epoch'] for fold in cv]
    epochs = int(median(best_epochs))
    require(epochs == 6, 'Expected the locked six-epoch schedule')

    control_lock_path = previous / 'locked.json'
    control_lock = read_json(control_lock_path)
    control_epochs = control_lock['epochs']['b0']
    require(control_epochs == 5 and baseline.digest(previous / 'cv.json') ==
            control_lock['cv_receipt_sha256'], '224 lock mismatch')
    control_path = previous / 'holdout-b0.csv'
    control_rows = baseline.read_csv(control_path)
    require(index_rows(control_rows, tuple(test[0])) == index_rows(test, tuple(test[0])),
            '224 prediction metadata does not match the frozen holdout')
    control_by_image = {row['image_path']: row['prediction'] for row in control_rows}
    control = [baseline.CLASSES.index(control_by_image[row['image_path']]) for row in test]
    control_receipt_path = previous / 'holdout.json'
    control_receipt = read_json(control_receipt_path)['models']['b0']
    control_checkpoint = previous / 'final-b0.pt'
    test_labels = [baseline.CLASSES.index(row['label']) for row in test]
    require(control_receipt['train']['best_epoch'] == control_epochs and
            baseline.digest(control_checkpoint) == control_receipt['train']['checkpoint_sha256'] and
            baseline.metrics(test_labels, control)['confusion'] == control_receipt['metrics']['confusion'],
            '224 result does not match its archived receipt')
    cache_receipt = candidate / 'development-images.json'
    require(read_json(cache_receipt)['shape'] == [len(dev), 3, size, size],
            'Development cache shape mismatch')
    lock = {
        'cv_protocol': protocol, 'cv_protocol_sha256': baseline.digest(protocol_path),
        'cv_receipt_sha256': baseline.digest(cv_path), 'cv_best_epochs': best_epochs,
        'epochs': epochs, 'control_epochs': control_epochs, 'control_input_size': 224,
        'manifest_before_review_sha256': baseline.digest(original_path),
        'duplicate_review_sha256': baseline.digest(artifacts / 'duplicate_review.json'),
        'development_cache_receipt_sha256': baseline.digest(cache_receipt),
        'development_cache_sha256': read_json(cache_receipt)['sha256'],
        'control_lock_sha256': baseline.digest(control_lock_path),
        'control_receipt_sha256': baseline.digest(control_receipt_path),
        'control_checkpoint_sha256': control_receipt['train']['checkpoint_sha256'],
        'control_predictions_sha256': baseline.digest(control_path),
        'holdout_runner_sha256': baseline.digest(Path(__file__)),
        'comparison_sha256': baseline.digest(Path(comparison.__file__)),
        'development_images': len(dev), 'holdout_images': len(test),
        'development_patients': len(dev_ids), 'holdout_patients': len(test_ids),
        'holdout_support': dict(support), 'source_images': str(images),
    }
    return lock, dev, test, test_labels, control, paths['b0_weights_sha256']


def restore(checkpoint, device):
    model = baseline.make_model('b0').to(device)
    model.load_state_dict(torch.load(checkpoint, map_location=device, weights_only=True))
    return model


def train(out, artifacts, images, dev, weights, lock, device):
    cached = artifacts / 'runs/b0-448'
    development = resolution.prepare_images(cached, dev, images, lock['cv_protocol']['input_size'])
    labels = torch.tensor([baseline.CLASSES.index(row['label']) for row in dev])
    model, receipt = baseline.train('b0', development, labels, torch.arange(len(dev)), None,
                                    lock['epochs'], device, weights)
    checkpoint = out / 'final-b0.pt'
    partial = checkpoint.with_suffix('.partial')
    torch.save(model.state_dict(), partial)
    del model
    restored = restore(partial, device)
    probabilities = baseline.predict(restored, 'b0', development, torch.arange(1), device)
    require(probabilities.shape == (1, len(baseline.CLASSES)) and np.isfinite(probabilities).all(),
            'Final checkpoint reload failed')
    partial.replace(checkpoint)
    receipt.update(checkpoint_sha256=baseline.digest(checkpoint),
                   weight_bytes=checkpoint.stat().st_size, reloaded=True,
                   lock_sha256=baseline.digest(out / 'locked.json'))
    write_once(out / 'train.json', receipt)
    print('Final checkpoint saved and reloaded', flush=True)


def paired_summary(rows, labels, control, candidate):
    patients, inverse = np.unique([row['patient_id'] for row in rows], return_inverse=True)
    classes = len(baseline.CLASSES)
    labels = np.asarray(labels)
    matrices = [
        np.bincount(inverse * classes**2 + labels * classes + predictions,
                    minlength=len(patients) * classes**2).reshape(-1, classes, classes)
        for predictions in (control, candidate)
    ]
    first, second = (comparison.summary(matrix.sum(axis=0)) for matrix in matrices)
    rng = np.random.default_rng(baseline.SEED)
    samples = np.empty((2000, 4))
    for index in range(len(samples)):
        drawn = rng.integers(0, len(patients), len(patients))
        old, new = (comparison.summary(matrix[drawn].sum(axis=0)) for matrix in matrices)
        samples[index] = new - old
    intervals = np.quantile(samples, [0.025, 0.975], axis=0).T
    names = ('diabetes_to_normal_rate', 'diabetes_recall', 'normal_to_diabetes_rate', 'macro_f1')
    return {name: {'224': float(x), '448': float(y), 'delta_448_minus_224': float(y - x),
                   'patient_paired_95ci': interval.tolist()}
            for name, x, y, interval in zip(names, first, second, intervals, strict=True)}


def evaluate(out, images, test, labels, control, lock, device):
    checkpoint = out / 'final-b0.pt'
    receipt = read_json(out / 'train.json')
    require(receipt['best_epoch'] == lock['epochs'] and receipt['reloaded'] and
            receipt['lock_sha256'] == baseline.digest(out / 'locked.json') and
            receipt['checkpoint_sha256'] == baseline.digest(checkpoint), 'Training receipt mismatch')
    record = out / 'holdout-probabilities.npz'
    prediction_path = out / 'holdout-b0.csv'
    completed_path = out / 'holdout.json'
    provenance = (receipt['lock_sha256'], receipt['checkpoint_sha256'])
    if completed_path.exists():
        completed = read_json(completed_path)
        require((completed['lock_sha256'], completed['checkpoint_sha256']) == provenance and
                record.is_file() and baseline.digest(record) == completed['probabilities_sha256'] and
                prediction_path.is_file() and baseline.digest(prediction_path) == completed['prediction_sha256'],
                'Completed holdout artifacts are missing or changed')
        print('Holdout evaluation already complete; archived artifacts verified', flush=True)
        return

    if not record.exists():
        require(not prediction_path.exists(), 'Prediction CSV exists without its probability archive')
        model = restore(checkpoint, device)
        paths = paths_for(test, images)
        predictions = []
        for start in range(0, len(paths), 32):
            batch = torch.stack([resolution.decode(path, lock['cv_protocol']['input_size'])
                                 for path in paths[start:start + 32]])
            predictions.append(baseline.predict(model, 'b0', batch, torch.arange(len(batch)), device))
        partial = record.with_suffix('.partial')
        with partial.open('wb') as stream:
            np.savez(stream, probabilities=np.concatenate(predictions), provenance=provenance)
        partial.replace(record)
        print('Holdout probabilities saved', flush=True)
    with np.load(record, allow_pickle=False) as stored:
        require(tuple(stored['provenance']) == provenance, 'Holdout probabilities provenance mismatch')
        probabilities = stored['probabilities']
    partial_prediction = prediction_path.with_suffix('.partial')
    candidate_metrics = baseline.save_predictions(partial_prediction, test, probabilities)
    if prediction_path.exists():
        matches = baseline.digest(prediction_path) == baseline.digest(partial_prediction)
        partial_prediction.unlink()
        require(matches, 'Existing prediction CSV differs from the saved probabilities')
    else:
        partial_prediction.replace(prediction_path)
    predicted = probabilities.argmax(1)
    write_once(completed_path, {
        'lock_sha256': provenance[0], 'checkpoint_sha256': provenance[1],
        'probabilities_sha256': baseline.digest(record),
        'prediction_sha256': baseline.digest(prediction_path),
        'images': len(test), 'patients': lock['holdout_patients'],
        'bootstrap_seed': baseline.SEED, 'bootstrap_replicates': 2000,
        'class_metrics': {'224': baseline.metrics(labels, control), '448': candidate_metrics},
        'paired': paired_summary(test, labels, control, predicted),
    })
    print('Holdout comparison complete', flush=True)


@contextmanager
def exclusive_run(path):
    with path.open('a+b') as stream:
        stream.seek(0)
        try:
            if os.name == 'nt':
                import msvcrt
                msvcrt.locking(stream.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(stream, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError as error:
            raise RuntimeError('The holdout run directory is in use') from error
        yield


def train_or_verify(out, artifacts, images, dev, weights, lock, device):
    receipt_path = out / 'train.json'
    if receipt_path.exists():
        receipt = read_json(receipt_path)
        require(receipt['best_epoch'] == lock['epochs'] and receipt['reloaded'] and
                receipt['lock_sha256'] == baseline.digest(out / 'locked.json') and
                receipt['checkpoint_sha256'] == baseline.digest(out / 'final-b0.pt'),
                'Existing training receipt mismatch')
        print('Training already complete', flush=True)
        return
    require(not any((out / name).exists() for name in
                    ('holdout.json', 'holdout-b0.csv', 'holdout-probabilities.npz')),
            'Holdout artifacts already exist without a training receipt')
    train(out, artifacts, images, dev, weights, lock, device)


def main(args):
    artifacts, images, out = (path.resolve() for path in (args.artifacts, args.images, args.out))
    require(out.parent == artifacts / 'runs' and out.name == 'b0-448-holdout',
            'Use the independent runs/b0-448-holdout output directory')
    out.mkdir(exist_ok=True)
    with exclusive_run(out / '.run.lock'):
        lock, dev, test, labels, control, weights = freeze(artifacts, images)
        lock_path = out / 'locked.json'
        if lock_path.exists():
            recorded_runner = read_json(lock_path)['holdout_runner_sha256']
            if recorded_runner != lock['holdout_runner_sha256']:
                archived = out / 'runner-at-lock.py'
                require((out / 'holdout.json').is_file() and archived.is_file() and
                        baseline.digest(archived) == recorded_runner, 'Locked holdout runner changed')
                lock['holdout_runner_sha256'] = recorded_runner
        write_once(lock_path, lock)
        print(f"Locked {len(dev)} development images, {len(test)} holdout images, "
              f"{lock['epochs']} training epochs", flush=True)
        device = torch.device('cuda')
        if args.stage == 'train':
            train_or_verify(out, artifacts, images, dev, weights, lock, device)
        elif args.stage == 'evaluate':
            evaluate(out, images, test, labels, control, lock, device)

if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('stage', choices=('lock', 'train', 'evaluate'))
    for option in ('artifacts', 'images', 'out'):
        parser.add_argument(f'--{option}', type=Path, required=True)
    main(parser.parse_args())
