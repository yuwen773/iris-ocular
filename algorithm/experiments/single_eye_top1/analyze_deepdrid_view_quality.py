"""Compare quality across same-patient eyes with matching DeepDRiD grades."""
import argparse
from collections import defaultdict
from pathlib import Path

import numpy as np

import audit_deepdrid_cohort as source
import evaluate_b0_oof as evaluation
import run as baseline
import validate_b0_deepdrid as validation
from run_b0_holdout import exclusive_run, write_once


def matched_views(rows):
    patients = defaultdict(lambda: defaultdict(list))
    for row in rows:
        patients[row['patient']][row['eye']].append(row)
    pairs = []
    for _, eyes in sorted(patients.items()):
        if set(eyes) != {'left', 'right'} or any(len(images) != 2 for images in eyes.values()):
            continue
        left, right = eyes['left'], eyes['right']
        if (len({row['grade'] for row in left + right}) != 1 or left[0]['grade'] < 0 or
                any(len({row['quality'] for row in images}) != 1 for images in (left, right)) or
                left[0]['quality'] == right[0]['quality']):
            continue
        low, high = sorted((left, right), key=lambda images: images[0]['quality'])
        pairs.extend(zip(sorted(low, key=lambda row: row['image']), sorted(high, key=lambda row: row['image']),
                         strict=True))
    return pairs


def tables(pairs, outputs):
    patients, groups = np.unique([low['patient'] for low, _ in pairs], return_inverse=True)
    truth = np.array([low['grade'] > 0 for low, _ in pairs], dtype=np.int64)
    result = []
    for quality in (0, 1):
        predicted = np.array([outputs[pair[quality]['image']] for pair in pairs])
        outcomes = np.select([predicted == validation.NORMAL, predicted == validation.DR], [0, 2], default=1)
        result.append(np.bincount(groups * 8 + truth * 4 + outcomes, minlength=len(patients) * 8)
                      .reshape(-1, 2, 4))
    return patients, result


def run(args):
    artifacts, dataset = (path.resolve() for path in (args.artifacts, args.dataset))
    runs = artifacts / 'runs'
    external = runs / 'deepdrid-dr-validation'
    out = runs / 'deepdrid-patient-grade-quality'
    dataset_rows, labels = source.publisher_rows(dataset)
    evidence = evaluation.cv.read_json(external / 'result.json')
    lock = evaluation.cv.read_json(external / 'locked.json')
    audited = evaluation.cv.read_json(external / 'overlap-audit.json')
    names = {name: baseline.digest(external / name) for name in
             ('locked.json', 'overlap-audit.json', 'probabilities.npz', 'result.json')}
    evaluation.check(lock['overlap_audit_sha256'] == names['overlap-audit.json'] and
                     lock['source_reference_sha256'] == baseline.digest(labels) and
                     evidence['locked_sha256'] == names['locked.json'] and
                     evidence['probabilities_sha256'] == names['probabilities.npz'],
                     'External experiment references do not match')
    eligible = [r for r in dataset_rows if r['patient'] not in audited['excluded_patients'] and r['grade'] >= 0]
    out.mkdir(exist_ok=True)
    with exclusive_run(out / '.run.lock'):
        write_once(out / 'locked.json', {
            'source_sha256': names, 'runner_sha256': baseline.digest(Path(__file__)),
            'scoring_sha256': baseline.digest(Path(validation.__file__)),
            'eligible': 'both eyes of the same patient, same valid DR grade, two views per eye, opposite quality',
            'bootstrap': {'unit': 'patient', 'draws': 2000, 'seed': baseline.SEED},
            'exploratory': True,
        })
        print('Locked patient- and grade-matched quality comparison', flush=True)
        if args.stage == 'lock':
            return
        with np.load(external / 'probabilities.npz', allow_pickle=False) as record:
            evaluation.check(record['lock'].item() == names['locked.json'] and record['image_ids'].tolist() ==
                             [row['image'] for row in eligible], 'External probabilities are misaligned')
            outputs = dict(zip(record['image_ids'].tolist(), record['original'].argmax(axis=1), strict=True))
        pairs = matched_views(eligible)
        evaluation.check({low['grade'] > 0 for low, _ in pairs} == {True, False},
                         'Matched analysis requires both DR and no-DR eyes')
        patients, (low_table, high_table) = tables(pairs, outputs)
        low_matrix, high_matrix = low_table.sum(axis=0), high_table.sum(axis=0)
        low, high = (validation.matrix_values(m)[:-1] for m in (low_matrix, high_matrix))
        rng = np.random.default_rng(baseline.SEED)
        samples = []
        while len(samples) < 2000:
            drawn = rng.integers(0, len(patients), len(patients))
            a, b = low_table[drawn].sum(axis=0), high_table[drawn].sum(axis=0)
            if (a.sum(axis=1) == 0).any():
                continue
            samples.append(validation.matrix_values(b)[:-1] - validation.matrix_values(a)[:-1])
        intervals = np.quantile(samples, [0.025, 0.975], axis=0).T
        result = {
            'locked_sha256': baseline.digest(out / 'locked.json'),
            'views_per_quality': len(pairs), 'eyes_per_quality': len(patients), 'patients': len(patients),
            'pairs': [[a['image'], b['image']] for a, b in pairs],
            'low_quality_confusion': low_matrix.tolist(), 'high_quality_confusion': high_matrix.tolist(),
            'paired': {metric: {'quality_0': float(before), 'quality_1': float(after),
                                'delta': float(after - before), 'patient_paired_95ci': interval.tolist()}
                       for metric, before, after, interval in
                       zip(validation.METRICS[:-1], low, high, intervals, strict=True)},
        }
        write_once(out / 'result.json', result)
        print(f'Matched quality comparison complete: {len(pairs)} views per quality, {len(patients)} patients', flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('stage', choices=('lock', 'evaluate'))
    for option in ('artifacts', 'dataset'):
        parser.add_argument(f'--{option}', type=Path, required=True)
    run(parser.parse_args())
