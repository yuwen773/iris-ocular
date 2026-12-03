"""Describe the frozen B0 DR score rank by reference grade in both DeepDRiD splits."""
import argparse
from pathlib import Path

import numpy as np

import audit_deepdrid_cohort as source
import audit_deepdrid_ranker_overlap as storage
import evaluate_deepdrid_challenge_b0 as challenge
import validate_b0_deepdrid as diagnosis
from run_b0_holdout import exclusive_run


def summarize(probabilities, grades):
    ordered = np.argsort(-probabilities, axis=-1, kind='stable')
    ranks = (ordered == diagnosis.DR).argmax(axis=-1) + 1
    best_rank = ranks.min(axis=1)
    fused = probabilities.astype(np.float64).sum(axis=1).argmax(axis=1)
    result = {}
    for grade in range(5):
        keep = grades == grade
        result[str(grade)] = {
            'eyes': int(keep.sum()),
            'first_top1_dr': int((keep & (ranks[:, 0] == 1)).sum()),
            'second_top1_dr': int((keep & (ranks[:, 1] == 1)).sum()),
            'fused_top1_dr': int((keep & (fused == diagnosis.DR)).sum()),
            'best_dr_rank': np.bincount(best_rank[keep], minlength=9)[1:].tolist(),
            'both_top2_dr_neither_top1': int((keep & (ranks == 2).all(axis=1)).sum()),
        }
    return result


def main(args):
    root, dataset = args.artifacts.resolve() / 'runs', args.dataset.resolve()
    validation_rows, validation_csv = source.publisher_rows(dataset)
    test_sheet = dataset / storage.TEST / 'Challenge1_labels.xlsx'
    validator_audit = storage.read(root / 'deepdrid-dr-validation' / 'overlap-audit.json')
    excluded = set(validator_audit['excluded_patients'])
    validation_grades = {r['image']: r['grade'] for r in validation_rows
                         if r['patient'] not in excluded and r['grade'] >= 0}
    cases = {
        'challenge': ('deepdrid-challenge-b0-detail-sensitivity', 'deepdrid-challenge-b0-view-fusion',
                      'images', 'scores', 'cohort-lock.json', test_sheet, challenge.dr_labels(test_sheet)),
        'validation': ('deepdrid-dr-validation', 'deepdrid-validation-multiview-v2',
                       'image_ids', 'original', 'locked.json', validation_csv, validation_grades),
    }
    payload = {'runner_sha256': source.digest(Path(__file__)), 'splits': {}}
    for split, (archive, replay, ids_key, scores_key, cohort_file, reference, labels) in cases.items():
        run, analysis = root / archive, root / replay
        lock_path, result_path = analysis / 'locked.json', analysis / 'result.json'
        lock, report = storage.read(lock_path), storage.read(result_path)
        inputs = lock['input_sha256']
        archive_ref = lock.get('reference_sha256', lock.get('label_sha256'))
        source.check(archive_ref == source.digest(reference) and
                     report['locked_sha256'] == source.digest(lock_path) and
                     all(source.digest(run / name) == sha for name, sha in inputs.items()),
                     f'{split}: frozen input or reference differs')
        with np.load(run / 'probabilities.npz', allow_pickle=False) as record:
            names = record[ids_key].tolist()
            scores = record[scores_key]
            source.check(record['lock'].item() == inputs[cohort_file] and
                         len(set(names)) == len(names) == 2 * report['eyes'] and
                         scores.shape == (len(names), 8) and np.isfinite(scores).all() and
                         np.all((scores >= 0) & (scores <= 1)) and np.allclose(scores.sum(1), 1, atol=1e-5),
                         f'{split}: invalid probability archive')
        indices = np.argsort(names)
        pairs = np.asarray(names)[indices].reshape(-1, 2).tolist()
        source.check(all(a.endswith('1') and b == a[:-1] + '2' and
                         labels[a] == labels[b] and labels[a] in range(5) for a, b in pairs),
                     f'{split}: invalid reference score pairing')
        grades = np.asarray([labels[a] for a, _ in pairs])
        summary = summarize(scores[indices].reshape(-1, 2, 8), grades)
        for key, method in [('first_top1_dr', 'first'), ('second_top1_dr', 'second'), ('fused_top1_dr', 'fusion')]:
            source.check([summary['0'][key], sum(summary[str(g)][key] for g in range(1, 5))] ==
                         [row[2] for row in report['matrices'][method]], f'{split}: archived Top-1 counts differ')
        missed = sum(sum(summary[str(g)]['best_dr_rank'][1:]) for g in range(1, 5))
        source.check(missed == report['selection_ceiling']['dr_neither_dr'],
                     f'{split}: archived both-view miss count differs')
        payload['splits'][split] = {'replay_lock_sha256': source.digest(lock_path),
                                    'replay_result_sha256': source.digest(result_path), 'by_grade': summary}
    out = root / 'deepdrid-b0-score-rank'
    out.mkdir(exist_ok=True)
    with exclusive_run(out / '.run.lock'):
        storage.seal(out / 'result.json', payload)
    print('Frozen DR score ranks reproduced for both splits', flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    for option in ('artifacts', 'dataset'):
        parser.add_argument(f'--{option}', type=Path, required=True)
    main(parser.parse_args())
