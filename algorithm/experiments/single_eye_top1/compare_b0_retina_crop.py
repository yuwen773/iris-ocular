"""Compare the B0 fundus-crop candidate with the frozen 448 control.

Both runs hold out the same patients with the same folds, the same seed and
the same training configuration; the only difference is the preprocessing.
The comparison pairs the two out-of-fold prediction sets image by image and
resamples patients to put an interval on every difference.
"""
import argparse
from collections import Counter
import json
from pathlib import Path

import numpy as np

import run as runner
from compare_b0_resolution import keyword_stratum, read_run


NORMAL = runner.CLASSES.index('normal')
DIABETES = runner.CLASSES.index('diabetes')
MILD = 'mild nonproliferative retinopathy'
MODERATE = 'moderate non proliferative retinopathy'
METRIC_NAMES = ('diabetes_to_normal_rate', 'diabetes_recall', 'normal_to_diabetes_rate',
                'non_diabetes_to_diabetes_rate', 'macro_f1')


def read_json(path):
    return json.loads(path.read_text(encoding='utf-8'))


def summary(matrix):
    """The five decision metrics plus the macro F1 of the eight classes."""
    true_positive = np.diag(matrix)
    support, predicted = matrix.sum(axis=1), matrix.sum(axis=0)
    f1 = np.divide(2 * true_positive, support + predicted, out=np.zeros(len(true_positive)),
                   where=support + predicted > 0)
    non_diabetes_support = support.sum() - support[DIABETES]
    non_diabetes_to_diabetes = predicted[DIABETES] - true_positive[DIABETES]
    return np.array([
        np.divide(matrix[DIABETES, NORMAL], support[DIABETES], out=np.zeros(1), where=support[DIABETES] > 0)[0],
        np.divide(matrix[DIABETES, DIABETES], support[DIABETES], out=np.zeros(1), where=support[DIABETES] > 0)[0],
        np.divide(matrix[NORMAL, DIABETES], support[NORMAL], out=np.zeros(1), where=support[NORMAL] > 0)[0],
        np.divide(non_diabetes_to_diabetes, non_diabetes_support, out=np.zeros(1), where=non_diabetes_support > 0)[0],
        f1.mean(),
    ])


def class_f1(matrix):
    """The F1 of every class of a confusion matrix."""
    true_positive = np.diag(matrix)
    support, predicted = matrix.sum(axis=1), matrix.sum(axis=0)
    f1 = np.divide(2 * true_positive, support + predicted, out=np.zeros(len(true_positive)),
                   where=support + predicted > 0)
    return dict(zip(runner.CLASSES, (float(value) for value in f1)))


def main(args):
    manifest_path = args.artifacts / 'manifest_reviewed.csv'
    folds_path = args.artifacts / 'fold_assignment_reviewed.csv'
    rows = [row for row in runner.read_csv(manifest_path) if row['split'] == 'dev']
    assignment_rows = runner.read_csv(folds_path)
    assignment = {row['patient_id']: int(row['fold']) for row in assignment_rows}
    folds = np.array([assignment[row['patient_id']] for row in rows])
    if len(rows) != 3685 or len({row['image_path'] for row in rows}) != len(rows) or len(assignment) != len(assignment_rows):
        raise ValueError('Invalid development manifest or fold table')
    control_protocol = read_json(args.control / 'protocol.json')
    candidate_protocol = read_json(args.candidate / 'protocol.json')
    for protocol in (control_protocol, candidate_protocol):
        for key, path in [('manifest_sha256', manifest_path), ('fold_sha256', folds_path),
                          ('runner_sha256', Path(runner.__file__))]:
            if runner.digest(path) != protocol[key]:
                raise ValueError(f'Run protocol no longer matches: {key}')
    for key in ('manifest_sha256', 'fold_sha256', 'runner_sha256', 'b0_weights_sha256',
                'torch', 'torchvision', 'cuda', 'gpu', 'cpu_threads', 'seed', 'classes',
                'input_size', 'batch_size', 'max_epochs', 'learning_rate'):
        if control_protocol[key] != candidate_protocol[key]:
            raise ValueError(f'Control and candidate protocols differ on {key}')
    if candidate_protocol['preprocessing'] != 'fundus_crop':
        raise ValueError('Candidate run is not the fundus-crop run')

    labels = np.array([runner.CLASSES.index(row['label']) for row in rows])
    control_pred, control_receipt, control_hash = read_run(args.control, rows, folds, '448 control')
    candidate_pred, candidate_receipt, candidate_hash = read_run(args.candidate, rows, folds, 'crop candidate')
    archived = read_json(args.control / 'comparison.json')
    if archived['prediction_sha256']['448'] != control_hash:
        raise ValueError('The 448 control predictions changed since the resolution comparison')

    for preds, receipt in ((control_pred, control_receipt), (candidate_pred, candidate_receipt)):
        if runner.metrics(labels, preds)['confusion'] != receipt['metrics']['confusion']:
            raise ValueError('OOF confusion matrix differs from the run receipt')

    patient_ids, patient_indices = np.unique([row['patient_id'] for row in rows], return_inverse=True)
    n_patients = len(patient_ids)
    classes = len(runner.CLASSES)
    matrices = [
        np.bincount(patient_indices * classes ** 2 + labels * classes + preds,
                    minlength=n_patients * classes ** 2).reshape(n_patients, classes, classes)
        for preds in (control_pred, candidate_pred)
    ]
    rng = np.random.default_rng(runner.SEED)
    samples = np.empty((2000, len(METRIC_NAMES)))
    for index in range(len(samples)):
        drawn = rng.integers(0, n_patients, n_patients)
        sampled = [summary(matrix[drawn].sum(axis=0)) for matrix in matrices]
        samples[index] = sampled[1] - sampled[0]
    intervals = np.quantile(samples, [0.025, 0.975], axis=0).T
    control_values, candidate_values = (summary(matrix.sum(axis=0)) for matrix in matrices)

    diabetes = labels == DIABETES
    normal = labels == NORMAL
    non_diabetes = ~diabetes
    keys = [keyword_stratum(row) for row in rows]
    strata = {}
    for keyword in (MILD, MODERATE):
        mask = diabetes & np.array([terms == (keyword,) for terms in keys])
        strata[keyword] = {
            'support': int(mask.sum()),
            'control': {'predicted_diabetes': int((mask & (control_pred == DIABETES)).sum()),
                        'predicted_normal': int((mask & (control_pred == NORMAL)).sum())},
            'candidate': {'predicted_diabetes': int((mask & (candidate_pred == DIABETES)).sum()),
                          'predicted_normal': int((mask & (candidate_pred == NORMAL)).sum())},
        }

    control_metrics = runner.metrics(labels, control_pred)
    candidate_metrics = runner.metrics(labels, candidate_pred)
    audit = read_json(args.candidate / 'crop-audit.json')
    cropped = [record for record in audit['records'] if record['status'] == 'cropped']
    removed = np.array([record['removed_fraction'] for record in cropped])
    crop_audit = {
        'summary': audit['summary'],
        'preprocessing_seconds': audit['preprocessing_seconds'],
        'cropped_subset': {
            'images': len(cropped),
            'removed_fraction_median': float(np.median(removed)),
            'removed_fraction_p90': float(np.quantile(removed, 0.9)),
            'removed_fraction_max': float(removed.max()),
            'area_fraction_median': float(np.median([record['area_fraction'] for record in cropped])),
            'fill_ratio_median': float(np.median([record['fill_ratio'] for record in cropped])),
        },
    }
    output = {
        'development_images': len(rows), 'development_patients': n_patients,
        'control': 'runs/b0-448', 'candidate': 'runs/b0-448-retina-crop',
        'prediction_sha256': {'control_448': control_hash, 'candidate_crop': candidate_hash},
        'metrics': {
            key: {'control': float(control_values[index]), 'candidate': float(candidate_values[index]),
                  'delta_candidate_minus_control': float(candidate_values[index] - control_values[index]),
                  'patient_paired_95ci': intervals[index].tolist()}
            for index, key in enumerate(METRIC_NAMES)
        },
        'counts': {
            'control': {'diabetes': int(diabetes.sum()), 'normal': int(normal.sum()),
                        'non_diabetes': int(non_diabetes.sum()),
                        'diabetes_to_normal': int((diabetes & (control_pred == NORMAL)).sum()),
                        'diabetes_to_diabetes': int((diabetes & (control_pred == DIABETES)).sum()),
                        'normal_to_diabetes': int((normal & (control_pred == DIABETES)).sum()),
                        'non_diabetes_to_diabetes': int((non_diabetes & (control_pred == DIABETES)).sum()),
                        'disagreements': int((control_pred != candidate_pred).sum())},
            'candidate': {'diabetes': int(diabetes.sum()), 'normal': int(normal.sum()),
                          'non_diabetes': int(non_diabetes.sum()),
                          'diabetes_to_normal': int((diabetes & (candidate_pred == NORMAL)).sum()),
                          'diabetes_to_diabetes': int((diabetes & (candidate_pred == DIABETES)).sum()),
                          'normal_to_diabetes': int((normal & (candidate_pred == DIABETES)).sum()),
                          'non_diabetes_to_diabetes': int((non_diabetes & (candidate_pred == DIABETES)).sum()),
                          'disagreements': int((control_pred != candidate_pred).sum())},
        },
        'class_recall': {
            'control': control_metrics['recall'], 'candidate': candidate_metrics['recall'],
            'delta_candidate_minus_control': {key: candidate_metrics['recall'][key] - control_metrics['recall'][key]
                                              for key in runner.CLASSES}},
        'class_f1': {
            'control': class_f1(np.array(control_metrics['confusion'])),
            'candidate': class_f1(np.array(candidate_metrics['confusion'])),
            'support': control_metrics['support']},
        'confusion': {'control': control_metrics['confusion'], 'candidate': candidate_metrics['confusion']},
        'paired_diabetes_transitions': {
            f'{runner.CLASSES[old]}_to_{runner.CLASSES[new]}': count
            for (old, new), count in sorted(Counter(zip(control_pred[diabetes], candidate_pred[diabetes])).items())
        },
        'keyword_strata': strata,
        'guardrails_vs_448': {
            'diabetes_to_normal_decreases': bool(candidate_values[0] < control_values[0]),
            'normal_to_diabetes_does_not_increase': bool(candidate_values[2] <= control_values[2]),
            'macro_f1_does_not_decrease': bool(candidate_values[4] >= control_values[4]),
        },
        'crop_audit': crop_audit,
        'folds': {'control': control_receipt['folds'], 'candidate': candidate_receipt['folds']},
        'bootstrap': {'unit': 'patient', 'replicates': len(samples), 'seed': runner.SEED},
    }
    runner.write_json(args.candidate / 'comparison.json', output)
    print(json.dumps({key: output[key] for key in ('metrics', 'counts', 'keyword_strata',
                                                   'guardrails_vs_448')}, indent=2))
    print(json.dumps(output['crop_audit'], indent=2))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    for option in ('artifacts', 'control', 'candidate'):
        parser.add_argument(f'--{option}', type=Path, required=True)
    main(parser.parse_args())
