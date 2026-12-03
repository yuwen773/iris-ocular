"""Compare equal probability fusion and archived selection on the same challenge eyes."""
import argparse
from pathlib import Path
import subprocess

import numpy as np

import audit_deepdrid_cohort as source
import audit_deepdrid_ranker_overlap as storage
import evaluate_deepdrid_challenge_b0 as challenge
import validate_b0_deepdrid as diagnosis
from run_b0_holdout import exclusive_run


METRICS = ('dr_to_normal', 'dr_recall', 'no_dr_to_dr', 'binary_macro_f1')
CONTROLS = ('first', 'pixels', 'learned')


def transitions(before, after, truth):
    positive = before == diagnosis.DR
    predicted = after == diagnosis.DR
    normal = before == diagnosis.NORMAL
    changed_normal = after == diagnosis.NORMAL
    return {
        'dr_rescued': int((truth & ~positive & predicted).sum()),
        'dr_lost': int((truth & positive & ~predicted).sum()),
        'dr_normal_avoided': int((truth & normal & ~changed_normal).sum()),
        'dr_normal_added': int((truth & ~normal & changed_normal).sum()),
        'no_dr_false_added': int((~truth & ~positive & predicted).sum()),
        'no_dr_false_avoided': int((~truth & positive & ~predicted).sum()),
    }


def ceiling(first, second, truth):
    left, right = first == diagnosis.DR, second == diagnosis.DR
    return {
        'dr_eyes': int(truth.sum()), 'no_dr_eyes': int((~truth).sum()),
        'dr_both_dr': int((truth & left & right).sum()),
        'dr_exactly_one_dr': int((truth & (left ^ right)).sum()),
        'dr_neither_dr': int((truth & ~left & ~right).sum()),
        'no_dr_both_dr': int((~truth & left & right).sum()),
        'no_dr_exactly_one_dr': int((~truth & (left ^ right)).sum()),
        'no_dr_neither_dr': int((~truth & ~left & ~right).sum()),
    }


def compare(rows, methods):
    truth = np.array([row['grade'] > 0 for row in rows])
    patients, groups = np.unique([row['patient'] for row in rows], return_inverse=True)
    source.check(set(truth) == {False, True}, 'Both DR grade groups are required')
    tables = {}
    for name, pred in methods.items():
        code = np.select([pred == diagnosis.NORMAL, pred == diagnosis.DR], [0, 2], default=1)
        tables[name] = np.bincount(groups * 6 + truth * 3 + code,
                                  minlength=len(patients) * 6).reshape(-1, 2, 3)
    matrices = {name: table.sum(0) for name, table in tables.items()}
    measures = {name: challenge.metric(matrix) for name, matrix in matrices.items()}
    signals = ('learned_minus_first', 'fusion_minus_first', 'fusion_minus_pixels', 'fusion_minus_learned')
    contrasts = [tuple(label.split('_minus_')) for label in signals]
    simulated = {name: [] for name in signals}
    rng = np.random.default_rng(42)
    while len(simulated[signals[0]]) < 2000:
        pick = rng.integers(0, len(patients), len(patients))
        picked = {name: table[pick].sum(0) for name, table in tables.items()}
        if (picked['first'].sum(axis=1) == 0).any():
            continue
        rates = {name: challenge.metric(matrix) for name, matrix in picked.items()}
        for name, (a, b) in zip(signals, contrasts, strict=True):
            simulated[name].append(rates[a] - rates[b])
    paired = {}
    for name, (a, b) in zip(signals, contrasts, strict=True):
        bounds = np.quantile(simulated[name], [.025, .975], axis=0).T
        paired[name] = {key: {'delta': float(delta), 'patient_paired_95ci': ci.tolist()}
                        for key, delta, ci in zip(METRICS, measures[a] - measures[b], bounds, strict=True)}
    delta = measures['fusion'] - measures['first']
    return {'eyes': len(rows), 'patients': len(patients),
            'matrices': {name: value.tolist() for name, value in matrices.items()},
            'metrics': {name: dict(zip(METRICS, value.tolist(), strict=True)) for name, value in measures.items()},
            'paired': paired, 'selection_ceiling': ceiling(methods['first'], methods['second'], truth),
            'learned_vs_first_transitions': transitions(methods['first'], methods['learned'], truth),
            'fusion_vs_first_transitions': transitions(methods['first'], methods['fusion'], truth),
            'point_checks_vs_first': {'dr_to_normal_decreases': bool(delta[0] < 0),
                                      'no_dr_to_dr_nonincrease': bool(delta[2] <= 0),
                                      'macro_f1_nondecrease': bool(delta[3] >= 0)}}


def main(args):
    artifacts, dataset = (p.resolve() for p in (args.artifacts, args.dataset))
    runs = artifacts / 'runs'
    prior = runs / 'deepdrid-challenge-b0-detail-sensitivity'
    rank = runs / 'deepdrid-learned-clarity-v2'
    out = runs / 'deepdrid-challenge-b0-view-fusion'
    files = {name: source.digest(prior / name) for name in
             ('locked.json', 'cohort-lock.json', 'detail-screen.json', 'probabilities.npz', 'result.json')}
    prior_lock, cohort, result = (storage.read(prior / name) for name in
                                  ('locked.json', 'cohort-lock.json', 'result.json'))
    rank_model, rank_features = rank / 'model.json', rank / 'challenge-features.json'
    labels = dataset / storage.TEST / 'Challenge1_labels.xlsx'
    source.check(cohort['locked_sha256'] == files['locked.json'] and
                 cohort['screen_sha256'] == files['detail-screen.json'] and
                 result['locked_sha256'] == files['cohort-lock.json'] and
                 result['probabilities_sha256'] == files['probabilities.npz'] and
                 prior_lock['reference_sha256'] == source.digest(labels) and
                 prior_lock['ranker_model_sha256'] == source.digest(rank_model) and
                 prior_lock['features_sha256'] == source.digest(rank_features),
                 'Prior probabilities, cohort or label provenance differs')
    source.check(subprocess.check_output(['git', '-C', str(dataset), 'rev-parse', 'HEAD'],
                                        text=True).strip() == prior_lock['dataset_revision'],
                 'Dataset revision differs')
    out.mkdir(exist_ok=True)
    with exclusive_run(out / '.run.lock'):
        lock = out / 'locked.json'
        if args.stage == 'evaluate':
            source.check(lock.is_file(), 'Lock the fusion experiment before evaluation')
        storage.seal(lock, {
            'input_sha256': files, 'reference_sha256': prior_lock['reference_sha256'],
            'ranker_model_sha256': prior_lock['ranker_model_sha256'], 'features_sha256': prior_lock['features_sha256'],
            'runner_sha256': source.digest(Path(__file__)), 'metric_helper_sha256': source.digest(Path(challenge.__file__)),
            'scoring': 'argmax of equally averaged class probability vectors; no fitting or threshold changes',
            'selector_ceiling': 'reference-assisted binary selection from the two fixed top-1 categories',
            'point_checks_vs_first': ['DR to normal decreases', 'no-DR to DR nonincrease', 'macro F1 nondecrease'],
            'bootstrap': {'unit': 'patient', 'draws': 2000, 'seed': 42}, 'exploratory': True,
        })
        if args.stage == 'lock':
            print('Locked equal probability fusion and error decomposition', flush=True)
            return

        with np.load(prior / 'probabilities.npz', allow_pickle=False) as record:
            images = record['images'].tolist()
            values = record['scores']
            source.check(images == cohort['image_ids'] and record['lock'].item() == files['cohort-lock.json'] and
                         values.shape == (len(images), 8) and np.isfinite(values).all() and
                         np.all((values >= 0) & (values <= 1)) and np.allclose(values.sum(1), 1, atol=1e-5),
                         'Archive does not match the locked cohort or valid probabilities')
        grades = challenge.dr_labels(labels)
        pairs = list(zip(images[::2], images[1::2], strict=True))
        source.check(all(a.endswith('1') and b == a[:-1] + '2' and grades[a] == grades[b] for a, b in pairs),
                     'Published grades or same-eye pairing differ')
        rows = [{'patient': first.split('_', 1)[0], 'grade': grades[first]} for first, _ in pairs]
        features = storage.read(rank_features)
        model = storage.read(rank_model)
        delta = np.array([np.asarray(features[b]['values']) - features[a]['values'] for a, b in pairs])
        score = ((delta - model['mean']) / model['scale']) @ model['weight'] + model['bias']
        first, second = values[::2].argmax(1), values[1::2].argmax(1)
        methods = {'first': first, 'second': second, 'pixels': np.where(delta[:, 0] > 0, second, first),
                   'learned': np.where(score > 0, second, first),
                   'fusion': (values[::2].astype(np.float64) + values[1::2]).argmax(1)}
        summary = compare(rows, methods)
        source.check(all(summary['matrices'][name] == result['matrices'][name] for name in (*CONTROLS, 'second')) and
                     summary['patients'] == result['patients'] and summary['eyes'] == result['eyes'],
                     'Replayed controls do not reproduce the original result')
        storage.seal(out / 'result.json', {**summary, 'locked_sha256': source.digest(lock)})
        print(f'Fusion comparison complete on {summary["eyes"]} eyes', flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('stage', choices=('lock', 'evaluate'))
    for option in ('artifacts', 'dataset'):
        parser.add_argument(f'--{option}', type=Path, required=True)
    main(parser.parse_args())
