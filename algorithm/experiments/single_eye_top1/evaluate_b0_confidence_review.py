"""Evaluate a confidence filter on the archived normal/diabetes review rule."""
import argparse
from pathlib import Path

import numpy as np

import evaluate_b0_disagreement_review as review
import evaluate_b0_oof as evaluation
import run as baseline
from run_b0_holdout import exclusive_run, write_once


def filter_reviews(original, original_max, mirrored, mirrored_max):
    all_conflicts = review.review_predictions(original, mirrored)
    return np.where(mirrored_max > original_max, all_conflicts, original)


def run(args):
    artifacts = args.artifacts.resolve()
    runs = artifacts / 'runs'
    dev, folds, inputs = evaluation.development(artifacts)
    base, historical, flip, previous = (runs / name for name in
        ('b0-448', 'first-comparison', 'b0-flip-oof', 'b0-disagreement-review-oof'))
    flip_result = evaluation.cv.read_json(flip / 'result.json')
    previous_result = evaluation.cv.read_json(previous / 'result.json')
    previous_lock = evaluation.cv.read_json(previous / 'locked.json')
    evaluation.check(all(previous_lock[key] == value for key, value in inputs.items()) and
                     previous_result['locked_sha256'] == baseline.digest(previous / 'locked.json') and
                     previous_lock['flip_result_sha256'] == baseline.digest(flip / 'result.json') and
                     previous_result['prediction_sha256'] == baseline.digest(previous / 'predictions.csv'),
                     'Prior disagreement evidence does not match the current inputs')
    out = runs / 'b0-confidence-review-oof'
    out.mkdir(exist_ok=True)
    with exclusive_run(out / '.run.lock'):
        lock = {**inputs, 'split': 'dev',
                'rule': 'normal/diabetes disagreement and strictly higher flipped top-1 probability',
                'tie': 'keep original classification', 'review_limit': review.REVIEW_LIMIT,
                'guardrails': list(evaluation.GUARDRAILS) + ['review_rate_within_limit'],
                'development_images': len(dev), 'bootstrap_seed': baseline.SEED, 'bootstrap_replicates': 2000,
                'previous_result_sha256': baseline.digest(previous / 'result.json'),
                'flip_result_sha256': baseline.digest(flip / 'result.json'),
                'runner_sha256': baseline.digest(Path(__file__)),
                'review_helper_sha256': baseline.digest(Path(review.__file__)),
                'evaluator_sha256': baseline.digest(Path(evaluation.__file__)),
                'comparison_sha256': baseline.digest(Path(evaluation.cv.__file__)),
                'baseline_runner_sha256': baseline.digest(Path(baseline.__file__)),
                'archive_helper_sha256': baseline.digest(Path(write_once.__code__.co_filename))}
        write_once(out / 'locked.json', lock)
        print('Locked confidence-filtered disagreement review', flush=True)
        if args.stage == 'lock':
            return
        reference = evaluation.cv.read_json(historical / 'protocol.json')
        original, evidence = evaluation.read_oof(base, dev, folds, '448', inputs, reference)
        evaluation.check(evidence == flip_result['inputs']['448'] == previous_result['input_448'],
                         'Stored 448 source differs from the reviewed inputs')
        mirrored = np.empty_like(original)
        for fold in range(5):
            receipt_path = flip / f'flip-fold{fold}.json'
            receipt = evaluation.cv.read_json(receipt_path)
            probability_path = flip / f'flip-fold{fold}.npy'
            index = folds == fold
            expected = flip_result['inputs']['flip']['fold_receipt_sha256'][str(fold)]
            evaluation.check(baseline.digest(receipt_path) == expected and receipt['fold'] == fold and
                             receipt['images'] == int(index.sum()) and
                             baseline.digest(probability_path) == receipt['sha256'], 'Flip probability hash mismatch')
            matrix = np.load(probability_path, allow_pickle=False)
            evaluation.check(matrix.shape == (int(index.sum()), review.REVIEW) and np.isfinite(matrix).all() and
                             np.all((matrix >= 0) & (matrix <= 1)) and
                             np.allclose(matrix.sum(axis=1), 1, atol=1e-5), 'Invalid flipped probabilities')
            mirrored[index] = matrix
        before, mirrored_guess = original.argmax(axis=1), mirrored.argmax(axis=1)
        old_policy = review.review_predictions(before, mirrored_guess)
        after = filter_reviews(before, original.max(axis=1), mirrored_guess, mirrored.max(axis=1))
        labels = np.array([baseline.CLASSES.index(row['label']) for row in dev])
        evaluation.check(np.array_equal(review.patient_tables(dev, labels, old_policy).sum(axis=0),
                                        previous_result['candidate_confusion']), 'Prior review counts do not match')
        initial, modified, paired = review.compare(dev, labels, before, after)
        _, _, vs_old = review.compare(dev, labels, old_policy, after)
        referred = after == review.REVIEW
        mild_count = sum(mark and row['label'] == 'diabetes' and
                         evaluation.cv.keyword_stratum(row) == (evaluation.cv.MILD,)
                         for row, mark in zip(dev, referred, strict=True))
        decisions = dict(zip(lock['guardrails'], (paired['diabetes_to_normal']['delta'] < 0,
                        paired['normal_to_diabetes']['delta'] <= 0, paired['macro_f1']['delta'] >= 0,
                        paired['review_rate']['candidate'] <= review.REVIEW_LIMIT), strict=True))
        prediction = out / 'predictions.csv'
        review.save_csv(prediction, dev, before, mirrored_guess, after)
        write_once(out / 'result.json', {
            'locked_sha256': baseline.digest(out / 'locked.json'), 'input_448': evidence,
            'prediction_sha256': baseline.digest(prediction), 'paired': paired, 'paired_vs_all_conflicts': vs_old,
            '448_confusion': initial.tolist(), 'candidate_confusion': modified.tolist(),
            'referred_already_correct': int(((before == labels) & referred).sum()),
            'referred_mild': int(mild_count), 'decisions': decisions, 'advance': all(decisions.values()),
        })
        print(f'Confidence-filtered review: {int(referred.sum())} referred; advance={all(decisions.values())}',
              flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('stage', choices=('lock', 'evaluate'))
    parser.add_argument('--artifacts', required=True, type=Path)
    run(parser.parse_args())
