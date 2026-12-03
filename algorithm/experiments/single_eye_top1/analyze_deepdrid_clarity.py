"""Compare the two B0 predictions for the same eye when published clarity differs."""
import argparse
from collections import defaultdict, Counter
import csv
from pathlib import Path

import numpy as np

import audit_deepdrid_cohort as source
import analyze_deepdrid_view_quality as quality
import evaluate_b0_oof as evaluation
import run as baseline
import validate_b0_deepdrid as validation
from run_b0_holdout import exclusive_run, write_once


CLARITY_SCALE = {1, 4, 6, 8, 10}


def pairs_by_clarity(rows, clarity):
    eyes = defaultdict(list)
    for row in rows:
        eyes[(row['patient'], row['eye'])].append(row)
    pairs = []
    for _, views in sorted(eyes.items()):
        if len(views) != 2 or views[0]['grade'] != views[1]['grade']:
            continue
        measured = [clarity.get(row['image']) for row in views]
        if None in measured or measured[0] == measured[1]:
            continue
        pairs.append(tuple(sorted(views, key=lambda row: clarity[row['image']])))
    return pairs


def run(args):
    artifacts, dataset = (path.resolve() for path in (args.artifacts, args.dataset))
    runs = artifacts / 'runs'
    experiment = runs / 'deepdrid-dr-validation'
    rows, label_file = source.publisher_rows(dataset)
    with label_file.open(encoding='utf-8-sig', newline='') as stream:
        values = {row['image_id']: int(row['Clarity']) for row in csv.DictReader(stream)
                  if row['Clarity']}
    evaluation.check(set(values.values()) <= CLARITY_SCALE, 'Unexpected published Clarity code')
    prior = evaluation.cv.read_json(experiment / 'result.json')
    external_lock = evaluation.cv.read_json(experiment / 'locked.json')
    audited = evaluation.cv.read_json(experiment / 'overlap-audit.json')
    anchors = {name: baseline.digest(experiment / name) for name in
               ('overlap-audit.json', 'locked.json', 'probabilities.npz', 'result.json')}
    evaluation.check(anchors['locked.json'] == prior['locked_sha256'] and
                     anchors['probabilities.npz'] == prior['probabilities_sha256'] and
                     anchors['overlap-audit.json'] == external_lock['overlap_audit_sha256'] and
                     baseline.digest(label_file) == external_lock['source_reference_sha256'],
                     'Archived external evidence does not match its hashes')
    eligible = [row for row in rows if row['patient'] not in audited['excluded_patients'] and row['grade'] >= 0]
    out = runs / 'deepdrid-matched-clarity'
    out.mkdir(exist_ok=True)
    with exclusive_run(out / '.run.lock'):
        write_once(out / 'locked.json', {
            'source_sha256': anchors, 'labels_sha256': baseline.digest(label_file),
            'runner_sha256': baseline.digest(Path(__file__)),
            'grouping_helper_sha256': baseline.digest(Path(quality.__file__)),
            'scoring_sha256': baseline.digest(Path(validation.__file__)),
            'sample_rule': 'same patient and eye, same valid grade, two different Clarity values',
            'clarity_scale': sorted(CLARITY_SCALE), 'exploratory': True,
            'bootstrap': {'unit': 'patient', 'draws': 2000, 'seed': baseline.SEED},
        })
        print('Locked same-eye clarity comparison', flush=True)
        if args.stage == 'lock':
            return
        pairs = pairs_by_clarity(eligible, values)
        evaluation.check({low['grade'] > 0 for low, _ in pairs} == {True, False}, 'Both grade groups required')
        with np.load(experiment / 'probabilities.npz', allow_pickle=False) as record:
            identities = record['image_ids'].tolist()
            evaluation.check(identities == [row['image'] for row in eligible] and
                             record['lock'].item() == anchors['locked.json'], 'Prior predictions are misaligned')
            outputs = dict(zip(identities, record['original'].argmax(axis=1), strict=True))
        patients, (low, high) = quality.tables(pairs, outputs)
        before, after = low.sum(0), high.sum(0)
        original = validation.matrix_values(before)[:-1]
        candidate = validation.matrix_values(after)[:-1]
        rng = np.random.default_rng(baseline.SEED)
        draws = []
        skipped = 0
        while len(draws) < 2000:
            sample = rng.integers(0, len(patients), len(patients))
            a, b = low[sample].sum(axis=0), high[sample].sum(axis=0)
            if (a.sum(axis=1) == 0).any():
                skipped += 1
                continue
            draws.append(validation.matrix_values(b)[:-1] - validation.matrix_values(a)[:-1])
        quantiles = np.quantile(draws, [0.025, 0.975], axis=0).T
        write_once(out / 'result.json', {
            'locked_sha256': baseline.digest(out / 'locked.json'), 'matched_eyes': len(pairs),
            'patients': len(patients), 'grade_counts': dict(Counter(str(low['grade']) for low, _ in pairs)),
            'lower_clarity_confusion': before.tolist(), 'higher_clarity_confusion': after.tolist(),
            'pairs': [[a['image'], b['image']] for a, b in pairs],
            'bootstrap_skipped_single_class': skipped,
            'paired': {metric: {'lower_clarity': float(old), 'higher_clarity': float(new),
                                'delta': float(new - old), 'patient_paired_95ci': interval.tolist()}
                       for metric, old, new, interval in
                       zip(validation.METRICS[:-1], original, candidate, quantiles, strict=True)},
        })
        print(f'Same-eye clarity comparison complete: {len(pairs)} eyes, {len(patients)} patients', flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('stage', choices=('lock', 'evaluate'))
    for option in ('artifacts', 'dataset'):
        parser.add_argument(f'--{option}', type=Path, required=True)
    run(parser.parse_args())
