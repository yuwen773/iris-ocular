"""Compare two B0 runs by pairing their development out-of-fold predictions."""
import argparse
from collections import Counter
import json
from pathlib import Path
import re

import numpy as np

import run as runner


NORMAL = runner.CLASSES.index('normal')
DIABETES = runner.CLASSES.index('diabetes')
MILD = 'mild nonproliferative retinopathy'
MODERATE = 'moderate non proliferative retinopathy'


def read_json(path):
    return json.loads(path.read_text(encoding='utf-8'))


def read_run(directory, rows, folds, name):
    csv_path = directory / 'cv-b0.csv'
    saved = runner.read_csv(csv_path)
    if len(saved) != len(rows) or any(
        any(result[key] != value for key, value in row.items())
        for row, result in zip(rows, saved, strict=True)
    ):
        raise ValueError(f'OOF CSV does not match the development manifest: {directory}')
    if any(row['prediction'] not in runner.CLASSES for row in saved):
        raise ValueError(f'OOF CSV contains an unknown class: {directory}')
    result = read_json(directory / 'cv.json')
    if 'models' in result:
        result = result['models']['b0']
    if [item['fold'] for item in result['folds']] != list(range(5)):
        raise ValueError(f'Expected five completed folds: {directory}')
    pred = np.array([runner.CLASSES.index(row['prediction']) for row in saved])
    scores = np.array([float(row['probability']) for row in saved])
    for receipt in result['folds']:
        fold = receipt['fold']
        stem = directory / f'cv-b0-fold{fold}'
        indices = folds == fold
        file = stem.with_suffix('.npy')
        if (runner.digest(file) != receipt['prediction_sha256'] or
                runner.digest(stem.with_suffix('.pt')) != receipt['checkpoint_sha256']):
            raise ValueError(f'Damaged checkpoint or predictions: {name}, fold {fold}')
        values = np.load(file, allow_pickle=False)
        if (values.shape != (int(indices.sum()), len(runner.CLASSES)) or
                not np.isfinite(values).all() or not np.allclose(values.sum(axis=1), 1, atol=1e-5) or
                not np.array_equal(values.argmax(axis=1), pred[indices]) or
                not np.array_equal(values.max(axis=1).astype(np.float64), scores[indices])):
            raise ValueError(f'Invalid probabilities or receipt mismatch: {name}, fold {fold}')
    return pred, result, runner.digest(csv_path)


def summary(matrix):
    tp = np.diag(matrix)
    support, predicted = matrix.sum(axis=1), matrix.sum(axis=0)
    f1 = np.divide(2 * tp, support + predicted, out=np.zeros(len(tp)), where=support + predicted > 0)
    return np.array([
        matrix[DIABETES, NORMAL] / support[DIABETES],
        matrix[DIABETES, DIABETES] / support[DIABETES],
        matrix[NORMAL, DIABETES] / support[NORMAL],
        f1.mean(),
    ])


def keyword_stratum(row):
    return tuple(sorted({s.strip().casefold() for s in re.split(r'[,;，；]', row['source_keywords']) if s.strip()}))


def main(args):
    manifest_path = args.artifacts / 'manifest_reviewed.csv'
    folds_path = args.artifacts / 'fold_assignment_reviewed.csv'
    rows = [row for row in runner.read_csv(manifest_path) if row['split'] == 'dev']
    assignment_rows = runner.read_csv(folds_path)
    assignment = {row['patient_id']: int(row['fold']) for row in assignment_rows}
    folds = np.array([assignment[row['patient_id']] for row in rows])
    if len(rows) != 3685 or len({row['image_path'] for row in rows}) != len(rows) or len(assignment) != len(assignment_rows):
        raise ValueError('Invalid development manifest or fold table')
    protocol_224 = read_json(args.control / 'protocol.json')
    protocol_448 = read_json(args.candidate / 'protocol.json')
    for protocol in (protocol_224, protocol_448):
        for key, path in [('manifest_sha256', manifest_path), ('fold_sha256', folds_path),
                          ('runner_sha256', Path(runner.__file__))]:
            if runner.digest(path) != protocol[key]:
                raise ValueError(f'Run protocol no longer matches: {key}')
    for key in ('manifest_sha256', 'fold_sha256', 'runner_sha256', 'b0_weights_sha256',
                'torch', 'torchvision', 'cuda', 'gpu', 'cpu_threads', 'seed', 'classes'):
        if protocol_224[key] != protocol_448[key]:
            raise ValueError(f'Run protocols differ on {key}')

    if 'models' in protocol_224:
        epochs, batch, rate = protocol_224['models']['b0']
    else:
        epochs, batch, rate = (protocol_224[key] for key in ('max_epochs', 'batch_size', 'learning_rate'))
    if (protocol_224.get('input_size', 224) != 224 or protocol_448['input_size'] != 448 or
            [epochs, batch, rate] != [protocol_448[key] for key in ('max_epochs', 'batch_size', 'learning_rate')]):
        raise ValueError('Resolutions or B0 training configurations do not match the comparison')

    labels = np.array([runner.CLASSES.index(row['label']) for row in rows])
    vectors, receipts, hashes = zip(*(
        read_run(path, rows, folds, name)
        for name, path in [('224', args.control), ('448', args.candidate)]
    ), strict=True)
    if 'models' in protocol_224:
        audit = read_json(args.artifacts / 'runs/diabetes-error-review/receipt.json')
        if hashes[0] != audit['inputs_sha256']['prediction']:
            raise ValueError('224 OOF CSV differs from the audited baseline')

    for preds, receipt in zip(vectors, receipts, strict=True):
        recalculated = runner.metrics(labels, preds)
        if recalculated['confusion'] != receipt['metrics']['confusion']:
            raise ValueError('OOF confusion matrix differs from run receipt')

    patient_ids, patient_indices = np.unique([row['patient_id'] for row in rows], return_inverse=True)
    n_patients = len(patient_ids)
    classes = len(runner.CLASSES)
    matrix_size = classes ** 2
    matrices = [
        np.bincount(patient_indices * matrix_size + labels * classes + preds,
                    minlength=n_patients * matrix_size).reshape(n_patients, classes, classes)
        for preds in vectors
    ]
    rng = np.random.default_rng(runner.SEED)
    samples = np.empty((2000, 4))
    for index in range(len(samples)):
        drawn = rng.integers(0, n_patients, n_patients)
        sampled_control, sampled_candidate = (summary(matrix[drawn].sum(axis=0)) for matrix in matrices)
        samples[index] = sampled_candidate - sampled_control
    intervals = np.quantile(samples, [0.025, 0.975], axis=0).T
    control, candidate = (summary(matrix.sum(axis=0)) for matrix in matrices)
    metric_names = ('diabetes_to_normal_rate', 'diabetes_recall', 'normal_to_diabetes_rate', 'macro_f1')
    y0, y1 = vectors
    diabetes = labels == DIABETES
    normal = labels == NORMAL
    keys = [keyword_stratum(row) for row in rows]
    strata = {}
    for keyword in (MILD, MODERATE):
        mask = diabetes & np.array([terms == (keyword,) for terms in keys])
        strata[keyword] = {
            'support': int(mask.sum()),
            '224': {'predicted_diabetes': int((mask & (y0 == DIABETES)).sum()),
                    'predicted_normal': int((mask & (y0 == NORMAL)).sum())},
            '448': {'predicted_diabetes': int((mask & (y1 == DIABETES)).sum()),
                    'predicted_normal': int((mask & (y1 == NORMAL)).sum())},
        }

    output = {
        'development_images': len(rows), 'development_patients': n_patients,
        'input_sizes': [224, 448], 'batch_size': batch, 'prediction_sha256': dict(zip(('224', '448'), hashes)),
        'class_metrics': {
            variant: {'accuracy': receipt['metrics']['accuracy'], 'support': receipt['metrics']['support'],
                      'recall': receipt['metrics']['recall'], 'confusion': receipt['metrics']['confusion']}
            for variant, receipt in zip(('224', '448'), receipts, strict=True)
        },
        'metrics': {
            key: {'224': float(control[index]), '448': float(candidate[index]),
                  'delta_448_minus_224': float(candidate[index] - control[index]),
                  'patient_paired_95ci': intervals[index].tolist()}
            for index, key in enumerate(metric_names)
        },
        'counts': {
            variant: {'diabetes': int(diabetes.sum()), 'normal': int(normal.sum()),
                      'diabetes_to_normal': int((diabetes & (preds == NORMAL)).sum()),
                      'diabetes_to_diabetes': int((diabetes & (preds == DIABETES)).sum()),
                      'normal_to_diabetes': int((normal & (preds == DIABETES)).sum())}
            for variant, preds in zip(('224', '448'), vectors, strict=True)
        },
        'paired_diabetes_transitions': {
            f'{runner.CLASSES[old]}_to_{runner.CLASSES[new]}': count
            for (old, new), count in sorted(Counter(zip(y0[diabetes], y1[diabetes])).items())
        },
        'keyword_strata': strata,
        'folds': dict(zip(('224', '448'), [receipt['folds'] for receipt in receipts], strict=True)),
        'bootstrap': {'unit': 'patient', 'replicates': len(samples), 'seed': runner.SEED},
    }
    runner.write_json(args.candidate / 'comparison.json', output)
    print(json.dumps({key: output[key] for key in ('metrics', 'counts', 'keyword_strata')}, indent=2))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    for option in ('artifacts', 'control', 'candidate'):
        parser.add_argument(f'--{option}', type=Path, required=True)
    main(parser.parse_args())

