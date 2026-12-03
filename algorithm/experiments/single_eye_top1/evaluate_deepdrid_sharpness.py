"""Test a fixed, image-only sharpness ranking on DeepDRiD paired views."""
import argparse
from collections import defaultdict
import hashlib
from io import BytesIO
from pathlib import Path

import numpy as np
from PIL import Image, ImageOps

import analyze_deepdrid_view_quality as quality
import audit_deepdrid_cohort as source
import evaluate_b0_oof as evaluation
import run as baseline
import validate_b0_deepdrid as validation
from run_b0_holdout import exclusive_run, write_once


def sharpness(image_bytes):
    """Variance of the green-channel Laplacian in the eroded lit region."""
    with Image.open(BytesIO(image_bytes)) as image:
        resized = ImageOps.contain(image.convert('RGB'), (448, 448), Image.Resampling.BILINEAR)
        green = np.array(ImageOps.pad(resized, (448, 448), color=0), dtype=np.float32)[:, :, 1]
    foreground = green > 16
    core = (foreground[4:-4, 4:-4] & foreground[:-8, 4:-4] & foreground[8:, 4:-4] &
            foreground[4:-4, :-8] & foreground[4:-4, 8:])
    if not core.any():
        return 0.0
    samples = green[4:-4, 4:-4][core]
    low, high = np.percentile(samples, [5, 95])
    if high <= low:
        return 0.0
    green = np.clip((green - low) / (high - low), 0, 1)
    laplacian = (green[3:-5, 4:-4] + green[5:-3, 4:-4] + green[4:-4, 3:-5] +
                 green[4:-4, 5:-3] - 4 * green[4:-4, 4:-4])
    return float(laplacian[core].var(dtype=np.float64))


def two_views(rows):
    groups = defaultdict(list)
    for row in rows:
        groups[(row['patient'], row['eye'])].append(row)
    return [tuple(sorted(views, key=lambda row: row['image']))
            for _, views in sorted(groups.items())
            if len(views) == 2 and views[0]['grade'] == views[1]['grade']]


def agreement(pairs, scores):
    patients, indices = np.unique([a['patient'] for a, _ in pairs], return_inverse=True)
    differences = np.array([scores[b['image']] - scores[a['image']] for a, b in pairs])
    matched = np.where(differences == 0, 0.5, differences > 0)
    totals = np.bincount(indices)
    agreement_sum = np.bincount(indices, weights=matched)
    rng = np.random.default_rng(baseline.SEED)
    draw = rng.integers(0, len(patients), size=(2000, len(patients)))
    replicates = agreement_sum[draw].sum(axis=1) / totals[draw].sum(axis=1)
    return {'eyes': len(pairs), 'patients': len(patients), 'concordant': int((differences > 0).sum()),
            'discordant': int((differences < 0).sum()), 'ties': int((differences == 0).sum()),
            'rate': float(matched.mean()), 'patient_95ci': np.quantile(replicates, [.025, .975]).tolist()}


def downstream(pairs, scores, outputs):
    selected = [(a, b if scores[b['image']] > scores[a['image']] else a) for a, b in pairs]
    patients, (fixed, ranked) = quality.tables(selected, outputs)
    before, after = fixed.sum(0), ranked.sum(0)
    base, candidate = (validation.matrix_values(matrix)[:-1] for matrix in (before, after))
    rng = np.random.default_rng(baseline.SEED)
    draws, skipped = [], 0
    while len(draws) < 2000:
        indices = rng.integers(0, len(patients), len(patients))
        reference, selected_matrix = fixed[indices].sum(0), ranked[indices].sum(0)
        if (reference.sum(axis=1) == 0).any():
            skipped += 1
            continue
        draws.append(validation.matrix_values(selected_matrix)[:-1] - validation.matrix_values(reference)[:-1])
    intervals = np.quantile(draws, [.025, .975], axis=0).T
    return {
        'eyes': len(pairs), 'patients': len(patients), 'selected_view2': sum(a != b for a, b in selected),
        'first_view_confusion': before.tolist(), 'ranked_view_confusion': after.tolist(),
        'bootstrap_skipped_single_class': skipped,
        'paired': {key: {'first_view': float(old), 'ranked_view': float(new), 'delta': float(new - old),
                         'patient_paired_95ci': interval.tolist()}
                   for key, old, new, interval in zip(validation.METRICS[:-1], base, candidate, intervals,
                                                     strict=True)},
    }


def run(args):
    artifacts, dataset = (value.resolve() for value in (args.artifacts, args.dataset))
    runs = artifacts / 'runs'
    external, matched = runs / 'deepdrid-dr-validation', runs / 'deepdrid-matched-clarity'
    rows, labels = source.publisher_rows(dataset)
    report = evaluation.cv.read_json(external / 'result.json')
    external_lock = evaluation.cv.read_json(external / 'locked.json')
    audit = evaluation.cv.read_json(external / 'overlap-audit.json')
    matched_lock, matched_result = (evaluation.cv.read_json(matched / name)
                                    for name in ('locked.json', 'result.json'))
    source_hashes = {name: baseline.digest(external / name) for name in
                     ('overlap-audit.json', 'locked.json', 'probabilities.npz', 'result.json')}
    evaluation.check(external_lock['source_reference_sha256'] == baseline.digest(labels) and
                     source_hashes['locked.json'] == report['locked_sha256'] and
                     source_hashes['probabilities.npz'] == report['probabilities_sha256'] and
                     source_hashes == matched_lock['source_sha256'] and
                     baseline.digest(matched / 'locked.json') == matched_result['locked_sha256'],
                     'Archived external or clarity evidence changed')
    eligible = [row for row in rows if row['patient'] not in audit['excluded_patients'] and row['grade'] >= 0]
    pairs = two_views(eligible)
    evaluation.check({row['grade'] > 0 for row, _ in pairs} == {True, False}, 'Both classes are required')
    indexed = {row['image']: row for row in eligible}
    author_pairs = [(indexed[low], indexed[high]) for low, high in matched_result['pairs']]
    out = runs / 'deepdrid-sharpness-selection'
    out.mkdir(exist_ok=True)
    with exclusive_run(out / '.run.lock'):
        write_once(out / 'locked.json', {
            'source_sha256': source_hashes, 'matched_result_sha256': baseline.digest(matched / 'result.json'),
            'runner_sha256': baseline.digest(Path(__file__)),
            'grouping_helper_sha256': baseline.digest(Path(quality.__file__)),
            'metric_helper_sha256': baseline.digest(Path(validation.__file__)),
            'provenance_helper_sha256': baseline.digest(Path(source.__file__)),
            'method': '448px green Laplacian variance, foreground>16 with 4px cross erosion, p5-p95 normalization',
            'tie_selection': 'view 1', 'agreement_ties': 'half credit', 'baseline': 'view 1',
            'bootstrap': {'unit': 'patient', 'draws': 2000, 'seed': baseline.SEED},
            'advancement': ['agreement interval lower bound above 0.5', 'dr_to_normal decreases',
                            'no_dr_to_dr does not increase', 'binary_macro_f1 does not decline'],
            'exploratory': True,
        })
        print('Locked sharpness ranking and view selection rules', flush=True)
        if args.stage == 'lock':
            return
        scores_path = out / 'scores.json'
        result_path = out / 'result.json'
        lock_sha = baseline.digest(out / 'locked.json')
        if result_path.exists():
            result = evaluation.cv.read_json(result_path)
            evaluation.check(result['locked_sha256'] == lock_sha and
                             result['scores_sha256'] == baseline.digest(scores_path),
                             'Saved sharpness result does not match its source')
            print('Saved sharpness experiment verified', flush=True)
            return
        scores = {}
        for row in eligible:
            content = (dataset / row['path']).read_bytes()
            evaluation.check(hashlib.sha256(content).hexdigest() == audit['image_sha256_by_id'][row['image']],
                             'Image content differs from the overlap audit')
            scores[row['image']] = sharpness(content)
        write_once(scores_path, scores)
        agreement_result = agreement(author_pairs, scores)
        with np.load(external / 'probabilities.npz', allow_pickle=False) as record:
            identities = record['image_ids'].tolist()
            evaluation.check(identities == [row['image'] for row in eligible] and
                             record['lock'].item() == source_hashes['locked.json'], 'Stored probabilities misaligned')
            outputs = dict(zip(identities, record['original'].argmax(axis=1), strict=True))
        selection = downstream(pairs, scores, outputs)
        metrics = selection['paired']
        decisions = {'agreement_above_chance': agreement_result['patient_95ci'][0] > .5,
                     'dr_to_normal_decreases': metrics['dr_to_normal']['delta'] < 0,
                     'no_dr_to_dr_nonincrease': metrics['no_dr_to_dr']['delta'] <= 0,
                     'macro_f1_nondecrease': metrics['binary_macro_f1']['delta'] >= 0}
        write_once(result_path, {
            'locked_sha256': lock_sha, 'scores_sha256': baseline.digest(scores_path),
            'author_agreement': agreement_result, 'view_selection': selection, 'decisions': decisions,
            'advance': all(decisions.values()),
        })
        print(f'Sharpness rank compared on {agreement_result["eyes"]} labelled pairs; advance={all(decisions.values())}',
              flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('stage', choices=('lock', 'evaluate'))
    for option in ('artifacts', 'dataset'):
        parser.add_argument(f'--{option}', type=Path, required=True)
    run(parser.parse_args())
