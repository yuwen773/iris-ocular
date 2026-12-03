"""Assess fixed DR scores on eyes where neither original image ranks DR first."""
import argparse
from pathlib import Path

import numpy as np

import audit_deepdrid_cohort as source
import audit_deepdrid_ranker_overlap as storage
import evaluate_deepdrid_challenge_b0 as challenge
import validate_b0_deepdrid as diagnosis
from run_b0_holdout import exclusive_run


SCORES = ('maximum_dr_probability', 'maximum_dr_margin')


def measure(probabilities, grades, patients):
    keep = (probabilities.argmax(axis=-1) != diagnosis.DR).all(axis=1)
    values = probabilities[keep]
    dr = values[:, :, diagnosis.DR]
    others = np.delete(values, diagnosis.DR, axis=2)
    metrics = (dr.max(axis=1), (dr - others.max(axis=2)).max(axis=1))
    truth = grades[keep] > 0
    ids, groups = np.unique(patients[keep], return_inverse=True)
    n = len(ids)
    positive, negative = groups[truth], groups[~truth]
    source.check(positive.size and negative.size, 'Both reference groups must be present')
    positive_counts = np.bincount(positive, minlength=n)
    negative_counts = np.bincount(negative, minlength=n)
    rng = np.random.default_rng(42)
    samples = []
    while len(samples) < 2000:
        counts = np.bincount(rng.integers(0, n, n), minlength=n)
        if (counts @ positive_counts) and (counts @ negative_counts):
            samples.append(counts)
    counts = np.asarray(samples)
    comparison_counts = (counts @ positive_counts) * (counts @ negative_counts)
    result, bootstrap = {}, []
    for name, score in zip(SCORES, metrics, strict=True):
        diff = score[truth, None] - score[None, ~truth]
        wins = (diff > 0).astype(float) + 0.5 * (diff == 0)
        patient_wins = np.zeros((n, n))
        np.add.at(patient_wins, (positive[:, None], negative[None, :]), wins)
        draws = np.einsum('bi,ij,bj->b', counts, patient_wins, counts) / comparison_counts
        result[name] = {'auc': float(wins.mean()), 'patient_paired_95ci': np.quantile(draws, [.025, .975]).tolist()}
        bootstrap.append(draws)
    result['margin_minus_probability'] = {
        'delta': result[SCORES[1]]['auc'] - result[SCORES[0]]['auc'],
        'patient_paired_95ci': np.quantile(bootstrap[1] - bootstrap[0], [.025, .975]).tolist(),
    }
    return {'patients': n, 'dr_eyes': int(truth.sum()), 'no_dr_eyes': int((~truth).sum()), **result}


def main(args):
    root, dataset = args.artifacts.resolve() / 'runs', args.dataset.resolve()
    cohorts = {
        'challenge': ('deepdrid-challenge-b0-detail-sensitivity', 'deepdrid-challenge-b0-view-fusion',
                      'images', 'scores', 'cohort-lock.json'),
        'validation': ('deepdrid-dr-validation', 'deepdrid-validation-multiview-v2',
                       'image_ids', 'original', 'locked.json'),
    }
    rank_result = root / 'deepdrid-b0-score-rank' / 'result.json'
    provenance = storage.read(rank_result)['splits']
    paths = {k: [root / items[0] / 'probabilities.npz', root / items[1] / 'locked.json',
                 root / items[1] / 'result.json'] for k, items in cohorts.items()}
    hashes = {k: [source.digest(path) for path in paths[k]] for k in cohorts}
    out = root / 'deepdrid-b0-missed-score'
    out.mkdir(exist_ok=True)
    with exclusive_run(out / '.run.lock'):
        lock_file = out / 'locked.json'
        if args.stage == 'evaluate':
            source.check(lock_file.is_file(), 'Lock scores before evaluation')
        storage.seal(lock_file, {
            'rank_result_sha256': source.digest(rank_result), 'input_sha256': hashes,
            'runner_sha256': source.digest(Path(__file__)),
            'eligible': 'both original eight-class top-1 predictions are not diabetic retinopathy',
            'scores': list(SCORES), 'thresholds': None, 'bootstrap': {'unit': 'patient', 'draws': 2000, 'seed': 42},
        })
        if args.stage == 'lock':
            print('Frozen score comparisons locked', flush=True)
            return
        validation, csv = source.publisher_rows(dataset)
        sheet = dataset / storage.TEST / 'Challenge1_labels.xlsx'
        labels = {'challenge': challenge.dr_labels(sheet),
                  'validation': {row['image']: row['grade'] for row in validation}}
        refs = {'challenge': sheet, 'validation': csv}
        splits = {}
        for split, (_, _, ids_key, scores_key, parent_file) in cohorts.items():
            probabilities, parent_lock, prior_result = paths[split]
            lock = storage.read(parent_lock)
            allowed = lock['input_sha256']
            prior = provenance[split]
            source.check(hashes[split] == [allowed['probabilities.npz'], prior['replay_lock_sha256'],
                                           prior['replay_result_sha256']] and
                         source.digest(refs[split]) == lock.get('reference_sha256', lock.get('label_sha256')),
                         f'{split}: score archive or grade source differs')
            with np.load(probabilities, allow_pickle=False) as archive:
                images, scores = archive[ids_key], archive[scores_key]
                source.check(archive['lock'].item() == allowed[parent_file], f'{split}: cohort lock differs')
            order = np.argsort(images)
            pairs = images[order].reshape(-1, 2)
            grade = labels[split]
            source.check(all(b == a[:-1] + '2' and a.endswith('1') and grade[a] == grade[b] and
                             grade[a] in range(5) for a, b in pairs), f'{split}: paired grades differ')
            grades = np.array([grade[a] for a, _ in pairs])
            patients = np.array([a.split('_', 1)[0] for a, _ in pairs])
            result = measure(scores[order].reshape(-1, 2, 8), grades, patients)
            expected = storage.read(prior_result)['selection_ceiling']
            source.check((result['dr_eyes'], result['no_dr_eyes']) ==
                         (expected['dr_neither_dr'], expected['no_dr_neither_dr']),
                         f'{split}: missed cohort differs')
            splits[split] = result
        storage.seal(out / 'result.json', {'locked_sha256': source.digest(lock_file), 'splits': splits})
        print('Frozen score comparisons reproduced for both splits', flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('stage', choices=('lock', 'evaluate'))
    for option in ('artifacts', 'dataset'):
        parser.add_argument(f'--{option}', type=Path, required=True)
    main(parser.parse_args())
