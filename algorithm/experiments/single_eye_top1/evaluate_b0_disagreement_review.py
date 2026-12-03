"""Evaluate a development-only human-review rule for normal/diabetes disagreement."""
import argparse
import csv
from pathlib import Path

import numpy as np

import evaluate_b0_oof as evaluation
import run as baseline
from run_b0_holdout import exclusive_run, write_once


REVIEW = len(baseline.CLASSES)
METRICS = ('diabetes_to_normal', 'diabetes_recall', 'normal_to_diabetes', 'macro_f1', 'review_rate')
NORMAL, DIABETES = evaluation.cv.NORMAL, evaluation.cv.DIABETES
REVIEW_LIMIT = 0.05


def review_predictions(original, flipped):
    conflict = ((original == NORMAL) & (flipped == DIABETES)) | (
        (original == DIABETES) & (flipped == NORMAL))
    return np.where(conflict, REVIEW, original)


def metric_values(matrix):
    correct = np.diag(matrix[:, :REVIEW])
    support = matrix.sum(axis=1)
    denominator = support + matrix[:, :REVIEW].sum(axis=0)
    f1 = np.divide(2 * correct, denominator, out=np.zeros(REVIEW), where=denominator != 0)
    return np.array([matrix[DIABETES, NORMAL] / support[DIABETES],
                     matrix[DIABETES, DIABETES] / support[DIABETES],
                     matrix[NORMAL, DIABETES] / support[NORMAL],
                     f1.mean(), matrix[:, REVIEW].sum() / support.sum()])


def patient_tables(dev, labels, predictions):
    patients, group = np.unique([row['patient_id'] for row in dev], return_inverse=True)
    stride = REVIEW * (REVIEW + 1)
    keys = group * stride + labels * (REVIEW + 1) + predictions
    return np.bincount(keys, minlength=len(patients) * stride).reshape(-1, REVIEW, REVIEW + 1)


def compare(dev, labels, original, candidate):
    original_tables = patient_tables(dev, labels, original)
    candidate_tables = patient_tables(dev, labels, candidate)
    initial, modified = original_tables.sum(axis=0), candidate_tables.sum(axis=0)
    originals, candidates = metric_values(initial), metric_values(modified)
    rng = np.random.default_rng(baseline.SEED)
    resamples = np.empty((2000, len(METRICS)))
    for i in range(len(resamples)):
        draw = rng.integers(0, len(original_tables), len(original_tables))
        resamples[i] = metric_values(candidate_tables[draw].sum(axis=0)) - metric_values(
            original_tables[draw].sum(axis=0))
    intervals = np.quantile(resamples, [0.025, 0.975], axis=0).T
    paired = {metric: {'448': float(before), 'candidate': float(after),
                       'delta': float(after - before), 'patient_paired_95ci': interval.tolist()}
              for metric, before, after, interval in zip(METRICS, originals, candidates, intervals, strict=True)}
    return initial, modified, paired


def save_csv(path, dev, original, flipped, candidate):
    pending = path.with_suffix('.partial')
    fields = ('image_path', 'patient_id', 'eye', 'label', 'original', 'flipped', 'output')
    with pending.open('w', encoding='utf-8', newline='') as stream:
        writer = csv.writer(stream)
        writer.writerow(fields)
        for row, before, mirror, after in zip(dev, original, flipped, candidate, strict=True):
            writer.writerow([*[row[field] for field in fields[:4]], baseline.CLASSES[before],
                             baseline.CLASSES[mirror], 'review' if after == REVIEW else baseline.CLASSES[after]])
    if path.exists():
        unchanged = baseline.digest(path) == baseline.digest(pending)
        pending.unlink()
        evaluation.check(unchanged, 'Saved review predictions differ from the reproduced output')
    else:
        pending.replace(path)


def run(args):
    artifacts = args.artifacts.resolve()
    runs = artifacts / 'runs'
    base, earlier, flip = (runs / name for name in ('b0-448', 'first-comparison', 'b0-flip-oof'))
    dev, folds, inputs = evaluation.development(artifacts)
    flip_lock = evaluation.cv.read_json(flip / 'locked.json')
    flip_result = evaluation.cv.read_json(flip / 'result.json')
    evaluation.check(all(flip_lock[key] == value for key, value in inputs.items()) and
                     baseline.digest(flip / 'locked.json') == flip_result['locked_sha256'],
                     'Flip result is outside the frozen development protocol')
    out = runs / 'b0-disagreement-review-oof'
    out.mkdir(exist_ok=True)
    with exclusive_run(out / '.run.lock'):
        lock = {**inputs, 'split': 'dev', 'rule': 'normal/diabetes argmax disagreement becomes review',
                'review_limit': REVIEW_LIMIT, 'development_images': len(dev),
                'bootstrap_seed': baseline.SEED, 'bootstrap_replicates': 2000,
                'ordinary_gates': list(evaluation.GUARDRAILS),
                '448_receipt_sha256': baseline.digest(base / 'cv.json'),
                'flip_result_sha256': baseline.digest(flip / 'result.json'),
                'runner_sha256': baseline.digest(Path(__file__)),
                'oof_evaluator_sha256': baseline.digest(Path(evaluation.__file__)),
                'oof_comparison_sha256': baseline.digest(Path(evaluation.cv.__file__)),
                'baseline_runner_sha256': baseline.digest(Path(baseline.__file__)),
                'archive_helper_sha256': baseline.digest(Path(write_once.__code__.co_filename))}
        write_once(out / 'locked.json', lock)
        print('Locked development-only disagreement review', flush=True)
        if args.stage == 'lock':
            return
        ref = evaluation.cv.read_json(earlier / 'protocol.json')
        values, evidence = evaluation.read_oof(base, dev, folds, '448', inputs, ref)
        evaluation.check(evidence == flip_result['inputs']['448'], 'Original probabilities differ from the flip experiment')
        mirrored = np.empty(len(dev), dtype=np.int64)
        for fold in range(5):
            receipt_path = flip / f'flip-fold{fold}.json'
            array_path = flip / f'flip-fold{fold}.npy'
            receipt = evaluation.cv.read_json(receipt_path)
            index = folds == fold
            evaluation.check(baseline.digest(receipt_path) ==
                             flip_result['inputs']['flip']['fold_receipt_sha256'][str(fold)] and
                             receipt['fold'] == fold and receipt['images'] == int(index.sum()) and
                             baseline.digest(array_path) == receipt['sha256'], f'Flip fold {fold} changed')
            matrix = np.load(array_path, allow_pickle=False)
            evaluation.check(matrix.shape == (int(index.sum()), REVIEW) and np.isfinite(matrix).all() and
                             np.all((matrix >= 0) & (matrix <= 1)) and
                             np.allclose(matrix.sum(axis=1), 1, atol=1e-5), 'Invalid flip probability array')
            mirrored[index] = matrix.argmax(axis=1)
        original = values.argmax(axis=1)
        candidate = review_predictions(original, mirrored)
        labels = np.array([baseline.CLASSES.index(row['label']) for row in dev])
        initial, modified, paired = compare(dev, labels, original, candidate)
        referred_mild = sum(after == REVIEW and row['label'] == 'diabetes' and
                            evaluation.cv.keyword_stratum(row) == (evaluation.cv.MILD,)
                            for row, after in zip(dev, candidate, strict=True))
        decisions = dict(zip(evaluation.GUARDRAILS, (paired['diabetes_to_normal']['delta'] < 0,
                        paired['normal_to_diabetes']['delta'] <= 0, paired['macro_f1']['delta'] >= 0), strict=True))
        decisions['review_rate_within_limit'] = paired['review_rate']['candidate'] <= REVIEW_LIMIT
        predictions_path = out / 'predictions.csv'
        save_csv(predictions_path, dev, original, mirrored, candidate)
        write_once(out / 'result.json', {
            'locked_sha256': baseline.digest(out / 'locked.json'), 'paired': paired,
            'prediction_sha256': baseline.digest(predictions_path),
            'input_448': evidence, 'output_class_order': [*baseline.CLASSES, 'review'],
            '448_confusion': initial.tolist(), 'candidate_confusion': modified.tolist(),
            'referred_already_correct': int(((original == labels) & (candidate == REVIEW)).sum()),
            'referred_mild': int(referred_mild), 'decisions': decisions, 'advance': all(decisions.values()),
        })
        print(f'Disagreement review: {int((candidate == REVIEW).sum())} referred; advance={all(decisions.values())}',
              flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('stage', choices=('lock', 'evaluate'))
    parser.add_argument('--artifacts', type=Path, required=True)
    run(parser.parse_args())
