"""Replay both 448 inputs on the original B0 development-fold checkpoints."""

import argparse
from collections import Counter
import csv
from pathlib import Path

import numpy as np
import torch
import torchvision

import evaluate_b0_oof as evaluation
import run as baseline
from run_b0_holdout import exclusive_run, restore


NORMAL = baseline.CLASSES.index('normal')
DIABETES = baseline.CLASSES.index('diabetes')
SCORE_TOLERANCE = 1e-6


def cached_inputs(directory, shape):
    path = directory / 'development-images.uint8'
    receipt = evaluation.cv.read_json(directory / 'development-images.json')
    evaluation.check(receipt['shape'] == list(shape) and path.stat().st_size == np.prod(shape)
                     and baseline.digest(path) == receipt['sha256'], f'Cache receipt mismatch: {path}')
    return torch.from_numpy(np.memmap(path, mode='c', dtype=np.uint8, shape=shape)), receipt['sha256']


def verify_probabilities(values, rows):
    evaluation.check(values.shape == (rows, len(baseline.CLASSES)) and np.isfinite(values).all()
                     and np.all((values >= 0) & (values <= 1))
                     and np.allclose(values.sum(axis=1), 1, atol=1e-5), 'Invalid probability matrix')


def verify_replay(reference, actual, label):
    verify_probabilities(actual, len(reference))
    max_error = float(np.abs(reference - actual).max())
    evaluation.check(max_error <= SCORE_TOLERANCE
                     and np.array_equal(reference.argmax(axis=1), actual.argmax(axis=1)),
                     f'{label} replay mismatch: max absolute probability error {max_error}')
    return {'bitwise_equal': bool(np.array_equal(reference, actual)), 'max_abs_error': max_error}


def replay(control, crop, rows, folds, inputs):
    read_json = evaluation.cv.read_json
    first, second = (read_json(path / 'protocol.json') for path in (control, crop))
    control_protocol_sha = baseline.digest(control / 'protocol.json')
    expected = {
        **inputs, 'runner_sha256': baseline.digest(Path(baseline.__file__)),
        'input_size': 448, 'classes': list(baseline.CLASSES), 'batch_size': 32,
        'gpu': torch.cuda.get_device_name(), 'cuda': torch.version.cuda,
        'torch': str(torch.__version__), 'torchvision': str(torchvision.__version__),
    }
    evaluation.check(all(first[k] == second[k] == value for k, value in expected.items())
                     and second['control_protocol_sha256'] == control_protocol_sha,
                     'Unexpected protocol or runtime')
    torch.set_num_threads(first['cpu_threads'])
    archived_pred, archived, csv_sha = evaluation.cv.read_run(control, rows, folds, '448')
    evaluation.check(csv_sha == read_json(control / 'comparison.json')['prediction_sha256']['448'],
                     'Whole-frame prediction CSV differs from the resolution receipt')
    audit_path = crop / 'crop-audit.json'
    audit = read_json(audit_path)
    records = audit['records']
    evaluation.check(audit['images'] == len(rows) == len(records)
                     and audit['crop_config'] == second['crop_config']
                     and audit['crop_module_sha256'] == second['crop_module_sha256']
                     and all(record['image_path'] == row['image_path']
                             and record['status'] in ('cropped', 'unchanged', 'fallback')
                             for row, record in zip(rows, records, strict=True)),
                     'Development crop audit does not align with frozen images')
    original, original_sha = cached_inputs(control, (len(rows), 3, 448, 448))
    cropped, cropped_sha = cached_inputs(crop, (len(rows), 3, 448, 448))
    changed = np.array([record['status'] == 'cropped' for record in records])
    for indices in torch.as_tensor(np.flatnonzero(~changed)).split(32):
        evaluation.check(torch.equal(original[indices], cropped[indices]),
                         'One or more unapplied crops changed the cached model input')
    shape = (len(rows), len(baseline.CLASSES))
    whole, alternate = (np.full(shape, np.nan, dtype=np.float32) for _ in range(2))
    checks = {}
    device = torch.device('cuda')
    for receipt in archived['folds']:
        fold = receipt['fold']
        stem = control / f'cv-b0-fold{fold}'
        checkpoint = stem.with_suffix('.pt')
        probabilities = stem.with_suffix('.npy')
        evaluation.check(baseline.digest(checkpoint) == receipt['checkpoint_sha256']
                         and baseline.digest(probabilities) == receipt['prediction_sha256'],
                         f'Fold {fold} archived input changed')
        indices = np.flatnonzero(folds == fold)
        model = restore(checkpoint, device)
        indices_t = torch.as_tensor(indices)
        whole[indices] = baseline.predict(model, 'b0', original, indices_t, device)
        replay_check = verify_replay(np.load(probabilities, allow_pickle=False), whole[indices],
                                     f'Fold {fold} whole-frame')
        alternate[indices] = baseline.predict(model, 'b0', cropped, indices_t, device)
        verify_probabilities(alternate[indices], len(indices))
        checks[str(fold)] = {'images': len(indices), 'checkpoint_sha256': receipt['checkpoint_sha256'],
                             'archived_probabilities_sha256': receipt['prediction_sha256'],
                             **replay_check}
        print(f"Verified fold {fold}: {len(indices)} pairs, whole-frame max error "
              f"{replay_check['max_abs_error']:.3g}", flush=True)
        del model
    for values in (whole, alternate):
        verify_probabilities(values, len(rows))
    evaluation.check(np.array_equal(whole.argmax(axis=1), archived_pred), 'OOF replay class mismatch')
    unchanged = verify_replay(whole[~changed], alternate[~changed], 'Unchanged pixels')
    evidence = {
        **inputs, 'whole_protocol_sha256': control_protocol_sha,
        'crop_protocol_sha256': baseline.digest(crop / 'protocol.json'),
        'crop_audit_sha256': baseline.digest(audit_path), 'whole_predictions_sha256': csv_sha,
        'whole_cache_sha256': original_sha, 'crop_cache_sha256': cropped_sha,
        'checkpoints': checks, 'unchanged_input': {'images': int((~changed).sum()), **unchanged},
        'analysis_script_sha256': baseline.digest(Path(__file__)), 'runtime': expected,
    }
    return whole, alternate, records, changed, evidence


def error_pairs(truth, whole, cropped):
    counts = {}
    specs = {
        'diabetes_to_normal': (truth == DIABETES, NORMAL),
        'diabetes_recalled': (truth == DIABETES, DIABETES),
        'normal_to_diabetes': (truth == NORMAL, DIABETES),
        'other_conditions_to_diabetes': ((truth != NORMAL) & (truth != DIABETES), DIABETES),
    }
    for name, (in_group, target) in specs.items():
        first, second = whole[in_group] == target, cropped[in_group] == target
        counts[name] = {'n': int(in_group.sum()), 'whole': int(first.sum()), 'crop': int(second.sum()),
                        'whole_only': int((first & ~second).sum()), 'crop_only': int((~first & second).sum()),
                        'both': int((first & second).sum())}
    return counts


def score_changes(whole, cropped, rows):
    first, second = (values[:, DIABETES].astype(np.float64) for values in (whole, cropped))
    delta = second - first
    patients, inverse = np.unique([row['patient_id'] for row in rows], return_inverse=True)
    sums = np.bincount(inverse, weights=delta)
    counts = np.bincount(inverse)
    rng = np.random.default_rng(baseline.SEED)
    draw = rng.integers(0, len(patients), size=(2000, len(patients)))
    sampled_means = sums[draw].sum(axis=1) / counts[draw].sum(axis=1)
    return {
        'images': len(first), 'patients': len(patients), 'whole_mean': float(first.mean()),
        'crop_mean': float(second.mean()), 'mean_delta': float(delta.mean()),
        'mean_delta_patient_paired_95ci': np.quantile(sampled_means, [.025, .975]).tolist(),
        'delta_q10_q25_median_q75_q90': np.quantile(delta, [.1, .25, .5, .75, .9]).tolist(),
        'increased': int((delta > SCORE_TOLERANCE).sum()), 'decreased': int((delta < -SCORE_TOLERANCE).sum()),
        'within_tolerance': int((np.abs(delta) <= SCORE_TOLERANCE).sum()),
    }


def auc(labels, values):
    scores = values[:, DIABETES]
    positive = scores[labels == DIABETES, None]
    negative = scores[None, labels != DIABETES]
    return float((positive > negative).mean() + 0.5 * (positive == negative).mean())


def save(out, rows, folds, whole, cropped, records, changed, evidence):
    labels = np.array([baseline.CLASSES.index(r['label']) for r in rows])
    first, second = (values.argmax(axis=1) for values in (whole, cropped))
    score_groups = {'all': np.ones(len(rows), dtype=bool), 'diabetes': labels == DIABETES,
                    'normal': labels == NORMAL, 'other_conditions': (labels != NORMAL) & (labels != DIABETES),
                    'diabetes_actual_crop': (labels == DIABETES) & changed,
                    'normal_actual_crop': (labels == NORMAL) & changed}
    scores = {name: score_changes(whole[mask], cropped[mask], [r for r, keep in zip(rows, mask) if keep])
              for name, mask in score_groups.items()}
    summary = {
        'split': 'dev', 'images': len(rows), 'patients': len({r['patient_id'] for r in rows}),
        'evidence': evidence, 'class_order': list(baseline.CLASSES),
        'crop_status': dict(Counter(r['status'] for r in records)),
        'class_metrics': {'whole': baseline.metrics(labels, first), 'crop': baseline.metrics(labels, second)},
        'paired_metrics': evaluation.compare(rows, labels, first, second),
        'paired_errors': error_pairs(labels, first, second),
        'actual_crop_paired_errors': error_pairs(labels[changed], first[changed], second[changed]),
        'fold_errors': {str(f): error_pairs(labels[folds == f], first[folds == f], second[folds == f])
                        for f in range(5)},
        'keyword_strata': {'whole': evaluation.keyword_counts(rows, first),
                           'crop': evaluation.keyword_counts(rows, second)},
        'dr_score_groups': scores, 'dr_ovr_auc': {'whole': auc(labels, whole), 'crop': auc(labels, cropped)},
        'changed_top1': int((first != second).sum()),
    }
    arrays = out / 'probabilities.npz'
    with arrays.with_suffix('.partial').open('wb') as stream:
        np.savez_compressed(stream, whole=whole, crop=cropped, folds=folds)
    arrays.with_suffix('.partial').replace(arrays)
    csv_path = out / 'predictions.csv'
    with csv_path.with_suffix('.partial').open('w', newline='', encoding='utf-8') as stream:
        columns = ('fold', 'crop_status', 'removed_fraction', 'whole_top1', 'crop_top1',
                   'whole_dr_score', 'crop_dr_score', 'delta_dr_score')
        writer = csv.DictWriter(stream, fieldnames=[*rows[0], *columns])
        writer.writeheader()
        for i, row in enumerate(rows):
            left, right = float(whole[i, DIABETES]), float(cropped[i, DIABETES])
            record = records[i]
            writer.writerow(dict(row, fold=folds[i], crop_status=record['status'],
                                 removed_fraction=record['removed_fraction'] if changed[i] else '',
                                 whole_top1=baseline.CLASSES[first[i]], crop_top1=baseline.CLASSES[second[i]],
                                 whole_dr_score=left, crop_dr_score=right, delta_dr_score=right - left))
    csv_path.with_suffix('.partial').replace(csv_path)
    summary['outputs'] = {path.name: baseline.digest(path) for path in (arrays, csv_path)}
    baseline.write_json(out / 'result.json', summary)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--artifacts', required=True, type=Path)
    args = parser.parse_args()
    evaluation.check(torch.cuda.is_available(), 'CUDA is required for the archived-runtime replay')
    rows, folds, inputs = evaluation.development(args.artifacts)
    runs = args.artifacts / 'runs'
    out = runs / 'b0-fixed-checkpoint-crop-oof'
    out.mkdir(exist_ok=True)
    with exclusive_run(out / '.run.lock'):
        payload = replay(runs / 'b0-448', runs / 'b0-448-retina-crop', rows, folds, inputs)
        save(out, rows, folds, *payload)
    print(f'Completed {len(rows)} paired development predictions in {out}', flush=True)


if __name__ == '__main__':
    main()
