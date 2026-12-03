"""Freeze and score the publisher's labelled DeepDRiD validation cohort."""
import argparse
from pathlib import Path

import numpy as np
import torch

import audit_deepdrid_cohort as cohort
import evaluate_b0_confidence_review as confidence
import evaluate_b0_disagreement_review as review
import evaluate_b0_oof as evaluation
import run as baseline
import run_b0_resolution as resolution
from run_b0_holdout import exclusive_run, restore, write_once


METRICS = ('dr_to_normal', 'dr_recall', 'no_dr_to_dr', 'binary_macro_f1', 'review_rate')
REVIEW, NORMAL, DR = review.REVIEW, review.NORMAL, review.DIABETES


def matrix_values(matrix):
    # Prediction columns are normal, any other non-DR class, DR, review.
    negatives, positives = matrix.sum(axis=1)
    correct_negatives, correct_positives = matrix[0, :2].sum(), matrix[1, 2]
    negative_f1 = (2 * correct_negatives) / (negatives + matrix[:, :2].sum())
    positive_f1 = (2 * correct_positives) / (positives + matrix[:, 2].sum())
    return np.array([matrix[1, 0] / positives, correct_positives / positives,
                     matrix[0, 2] / negatives, (negative_f1 + positive_f1) / 2,
                     matrix[:, 3].sum() / (negatives + positives)])


def estimates(rows, predictions):
    _, groups = np.unique([row['patient'] for row in rows], return_inverse=True)
    labels = np.array([row['grade'] > 0 for row in rows], dtype=np.int64)
    tables = {}
    for name, outputs in predictions.items():
        encoded = np.select([outputs == NORMAL, outputs == DR, outputs == REVIEW], [0, 2, 3], default=1)
        tables[name] = np.bincount(8 * groups + 4 * labels + encoded,
                                  minlength=8 * (int(groups.max()) + 1)).reshape(-1, 2, 4)
    totals = {name: table.sum(0) for name, table in tables.items()}
    values = {name: matrix_values(matrix) for name, matrix in totals.items()}
    n = len(tables['original'])
    rng = np.random.default_rng(baseline.SEED)
    differences = {'all_conflicts': [], 'confidence': []}
    while len(differences['confidence']) < 2000:
        drawn = rng.integers(0, n, n)
        control = tables['original'][drawn].sum(axis=0)
        if (control.sum(axis=1) == 0).any():
            continue
        for name in differences:
            differences[name].append(matrix_values(tables[name][drawn].sum(0)) - matrix_values(control))
    paired = {}
    for name, draws in differences.items():
        intervals = np.quantile(draws, [0.025, 0.975], axis=0).T
        paired[name] = {metric: {'delta': float(d), 'patient_paired_95ci': interval.tolist()}
                        for metric, d, interval in zip(METRICS, values[name] - values['original'], intervals,
                                                       strict=True)}
    return {'images': len(rows), 'patients': n, 'matrix': {name: m.tolist() for name, m in totals.items()},
            'metrics': {name: dict(zip(METRICS, m.tolist(), strict=True)) for name, m in values.items()},
            'paired': paired}


def predict(rows, dataset, checkpoint):
    device = torch.device('cuda')
    model = restore(checkpoint, device)
    original, flipped = [], []
    for start in range(0, len(rows), 32):
        images = torch.stack([resolution.decode(dataset / row['path'], 448) for row in rows[start:start + 32]])
        order = torch.arange(len(images))
        original.append(baseline.predict(model, 'b0', images, order, device))
        flipped.append(baseline.predict(model, 'b0', images.flip((-1,)), order, device))
    return np.concatenate(original), np.concatenate(flipped)


def run(args):
    artifacts, dataset = (p.resolve() for p in (args.artifacts, args.dataset))
    root = artifacts / 'runs'
    manifest = artifacts / 'manifest_reviewed.csv'
    evaluation.development(artifacts)
    base = root / 'b0-448-holdout'
    checkpoint = base / 'final-b0.pt'
    checkpoint_hash = baseline.digest(checkpoint)
    training = evaluation.cv.read_json(base / 'train.json')
    evaluation.check(training['checkpoint_sha256'] == checkpoint_hash and training['best_epoch'] == 6 and
                     training['lock_sha256'] == baseline.digest(base / 'locked.json'),
                     'Final 448 checkpoint is outside the original training lock')
    frozen = evaluation.cv.read_json(base / 'locked.json')['cv_protocol']
    evaluation.check(torch.cuda.is_available() and str(torch.__version__) == frozen['torch'] and
                     torch.version.cuda == frozen['cuda'] and torch.cuda.get_device_name() == frozen['gpu'] and
                     str(resolution.torchvision.__version__) == frozen['torchvision'],
                     'CUDA runtime differs from the checkpoint protocol')
    torch.set_num_threads(frozen['cpu_threads'])
    out = root / 'deepdrid-dr-validation'
    out.mkdir(exist_ok=True)
    with exclusive_run(out / '.run.lock'):
        rows, reference = cohort.publisher_rows(dataset)
        audit_path = out / 'overlap-audit.json'
        evaluation.check(audit_path.is_file(), 'Run the standalone overlap audit first')
        audit = evaluation.cv.read_json(audit_path)
        evaluation.check(audit['audit_runner_sha256'] == baseline.digest(Path(cohort.__file__)) and
                         audit['fingerprint_helper_sha256'] ==
                         baseline.digest(Path(cohort.__file__).with_name('audit_duplicates.py')),
                         'Overlap audit code differs from its receipt')
        evaluation.check(audit['manifest_sha256'] == baseline.digest(manifest) and
                         audit['image_sha256_by_id'] ==
                         {row['image']: baseline.digest(dataset / row['path']) for row in rows},
                         'Images or original manifest differ from the audited inputs')
        included = [row for row in rows if row['patient'] not in audit['excluded_patients'] and row['grade'] >= 0]
        primary = np.array([row['quality'] == 1 for row in included])
        evaluation.check({r['grade'] > 0 for r, gradeable in zip(included, primary, strict=True) if gradeable}
                         == {True, False}, 'Primary cohort requires both diabetic retinopathy and no DR')
        lock = {
            'external_source_commit': cohort.PUBLISHER_COMMIT, 'source_reference_sha256': baseline.digest(reference),
            'overlap_audit_sha256': baseline.digest(audit_path), 'checkpoint_sha256': checkpoint_hash,
            'runner_sha256': baseline.digest(Path(__file__)),
            'review_rule_sha256': baseline.digest(Path(review.__file__)),
            'confidence_rule_sha256': baseline.digest(Path(confidence.__file__)),
            'cohort_helper_sha256': baseline.digest(Path(cohort.__file__)),
            'model_runner_sha256': baseline.digest(Path(baseline.__file__)),
            'preprocessing_runner_sha256': baseline.digest(Path(resolution.__file__)),
            'primary': 'publisher Overall quality=1 and eye grade 0..4',
            'secondary': 'all eligible rows with eye grade 0..4',
            'truth': 'eye grade 0 is no DR; eye grades 1 through 4 are DR',
            'review': 'unresolved for binary recall and F1',
            'bootstrap': {'unit': 'patient', 'draws': 2000, 'seed': baseline.SEED},
            'metrics': list(METRICS),
        }
        lock_path = out / 'locked.json'
        if args.stage == 'evaluate':
            evaluation.check(lock_path.is_file(), 'Freeze the external cohort before inference')
        write_once(lock_path, lock)
        print(f'External cohort locked: {len(included)} graded images, {int(primary.sum())} primary images',
              flush=True)
        if args.stage == 'lock':
            return
        record = out / 'probabilities.npz'
        result_path = out / 'result.json'
        provenance = baseline.digest(lock_path)
        if result_path.exists():
            saved = evaluation.cv.read_json(result_path)
            evaluation.check(saved['locked_sha256'] == provenance and record.is_file() and
                             saved['probabilities_sha256'] == baseline.digest(record),
                             'Completed external result or predictions changed')
            print('External result already complete; archive verified', flush=True)
            return
        if not record.exists():
            original_scores, flipped_scores = predict(included, dataset, checkpoint)
            partial = record.with_suffix('.partial')
            with partial.open('wb') as stream:
                np.savez(stream, original=original_scores, flipped=flipped_scores, lock=provenance,
                         image_ids=[row['image'] for row in included])
            partial.replace(record)
        with np.load(record, allow_pickle=False) as data:
            evaluation.check(data['lock'].item() == provenance and data['image_ids'].tolist() ==
                             [row['image'] for row in included], 'Saved probabilities do not match the locked cohort')
            original_scores, flipped_scores = data['original'], data['flipped']
        for scores in (original_scores, flipped_scores):
            evaluation.check(scores.shape == (len(included), REVIEW) and np.isfinite(scores).all() and
                             np.all((scores >= 0) & (scores <= 1)) and
                             np.allclose(scores.sum(axis=1), 1, atol=1e-5), 'Invalid model probability archive')
        first, second = original_scores.argmax(axis=1), flipped_scores.argmax(axis=1)
        candidates = {'original': first, 'all_conflicts': review.review_predictions(first, second),
                      'confidence': confidence.filter_reviews(first, original_scores.max(axis=1),
                                                              second, flipped_scores.max(axis=1))}
        primary_rows = [row for row, gradeable in zip(included, primary, strict=True) if gradeable]
        write_once(result_path, {'locked_sha256': provenance, 'probabilities_sha256': baseline.digest(record),
                                 'primary': estimates(primary_rows, {name: p[primary] for name, p in candidates.items()}),
                                 'secondary': estimates(included, candidates)})
        print('External DR comparison complete', flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('stage', choices=('lock', 'evaluate'))
    for option in ('artifacts', 'dataset'):
        parser.add_argument(f'--{option}', type=Path, required=True)
    run(parser.parse_args())
