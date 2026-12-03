"""Compare frozen 224, 320 and 448 B0 development predictions by image."""

import argparse
from collections import Counter
import csv
from pathlib import Path

import numpy as np

import evaluate_b0_oof as evaluation
import run as baseline


SIZES = ('224', '320', '448')
NORMAL = baseline.CLASSES.index('normal')
DIABETES = baseline.CLASSES.index('diabetes')
FOUR_VIEWS = ('whole_whole_top1', 'whole_crop_top1', 'crop_whole_top1', 'crop_crop_top1')


def paired_counts(reference, alternative):
    return {'n': len(reference), 'reference_errors': int(reference.sum()),
            'alternative_errors': int(alternative.sum()),
            'removed': int((reference & ~alternative).sum()),
            'added': int((~reference & alternative).sum()),
            'both': int((reference & alternative).sum())}


def compare_errors(truth, before, after):
    all_images = np.ones(len(truth), dtype=bool)
    dr = truth == DIABETES
    normal = truth == NORMAL
    definitions = {
        'any_top1_error': (all_images, before != truth, after != truth),
        'diabetes_not_recalled': (dr, before != DIABETES, after != DIABETES),
        'diabetes_to_normal': (dr, before == NORMAL, after == NORMAL),
        'normal_to_diabetes': (normal, before == DIABETES, after == DIABETES),
        'non_diabetes_to_diabetes': (~dr, before == DIABETES, after == DIABETES),
    }
    return {name: paired_counts(old[mask], new[mask]) for name, (mask, old, new) in definitions.items()}


def target_cases(runs, records, folds, reference):
    out = runs / 'b0-crop-checkpoint-whole-oof' / 'persistent-miss-audit'
    audit = evaluation.cv.read_json(out / 'result.json')
    source = out / 'development-dr-images.csv'
    check = evaluation.check
    check(audit['split'] == 'dev' and baseline.digest(source) == audit['per_image_sha256'],
          'Persistent-miss audit differs from its receipt')
    with source.open(encoding='utf-8-sig', newline='') as stream:
        data = list(csv.DictReader(stream))
    by_path = {row['image_path']: row for row in data}
    dr = [(i, row) for i, row in enumerate(records) if row['label'] == 'diabetes']
    check(len(dr) == len(data) == len(by_path) == 370
          and by_path.keys() == {row['image_path'] for _, row in dr}, 'Missing diabetes candidate rows')
    targets = {}
    for i, row in dr:
        case = by_path[row['image_path']]
        check(all(case[key] == value for key, value in row.items()) and int(case['fold']) == folds[i]
              and case['whole_whole_top1'] == baseline.CLASSES[reference[i]],
              'Persistent-miss audit differs from the frozen 448 development rows')
        if all(case[view] == 'normal' for view in FOUR_VIEWS):
            targets[i] = case['keyword']
    check(len(targets) == audit['persistent_both_normal_across_four'] == 97,
          'Unexpected persistent-miss cohort size')
    return targets, audit['per_image_sha256']


def recovery(indices, predictions, records):
    first, second = (predictions[s][indices] == DIABETES for s in ('224', '320'))
    return {
        'n': len(indices), 'patients': len({records[i]['patient_id'] for i in indices}),
        'both_correct': int((first & second).sum()), '224_only': int((first & ~second).sum()),
        '320_only': int((~first & second).sum()), 'neither_correct': int((~first & ~second).sum()),
        'both_lower_sizes_normal': int(((predictions['224'][indices] == NORMAL)
                                        & (predictions['320'][indices] == NORMAL)).sum()),
        'by_size': {s: dict(Counter(baseline.CLASSES[int(y)] for y in predictions[s][indices]))
                    for s in SIZES},
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--artifacts', required=True, type=Path)
    args = parser.parse_args()
    runs = args.artifacts / 'runs'
    rows, folds, frozen = evaluation.development(args.artifacts)
    check = evaluation.check
    baseline_protocol = evaluation.cv.read_json(runs / evaluation.SOURCES['224'] / 'protocol.json')
    receipt_path = runs / 'b0-320-oof' / 'result.json'
    existing = evaluation.cv.read_json(receipt_path)
    probabilities, sources = {}, {}
    for size in SIZES:
        probabilities[size], sources[size] = evaluation.read_oof(
            runs / evaluation.SOURCES[size], rows, folds, size, frozen, baseline_protocol)
        check(sources[size] == existing['inputs'][size], f'{size} differs from the archived comparison')
    predictions = {size: probabilities[size].argmax(axis=1) for size in SIZES}
    labels = np.array([baseline.CLASSES.index(row['label']) for row in rows])
    targets, target_sha = target_cases(runs, rows, folds, predictions['448'])
    cohort = np.array(list(targets))
    arms = ('224', '320')
    report = {
        'split': 'dev', 'images': len(rows), 'patients': len({row['patient_id'] for row in rows}),
        'sources': sources, 'manifest_and_folds': frozen, 'persistent_audit_sha256': target_sha,
        'resolution_comparison_sha256': baseline.digest(receipt_path),
        'persistent_97': recovery(cohort, predictions, rows),
        'persistent_by_keyword': {
            keyword: recovery(np.array([i for i in targets if targets[i] == keyword]), predictions, rows)
            for keyword in sorted(set(targets.values()))
        },
        'all_448_dr_to_normal': recovery(np.flatnonzero((labels == DIABETES)
                                                       & (predictions['448'] == NORMAL)), predictions, rows),
        'compared_with_448': {
            size: {'counts': compare_errors(labels, predictions['448'], predictions[size]),
                   'paired_metrics': evaluation.compare(rows, labels, predictions['448'], predictions[size])}
            for size in arms
        },
        'macro_f1': {size: baseline.metrics(labels, predictions[size])['macro_f1'] for size in SIZES},
    }
    out = runs / 'b0-resolution-disagreements-oof'
    out.mkdir(exist_ok=True)
    file = out / 'development-pairs.csv'
    with file.with_suffix('.partial').open('w', encoding='utf-8-sig', newline='') as stream:
        columns = ['fold', 'persistent_97', 'persistent_keyword', 'recovered_by']
        for size in SIZES:
            columns.extend((f'top1_{size}', f'dr_score_{size}', f'correct_{size}'))
        writer = csv.DictWriter(stream, fieldnames=[*rows[0], *columns])
        writer.writeheader()
        for i, row in enumerate(rows):
            entries = dict(row, fold=folds[i], persistent_97=i in targets, persistent_keyword=targets.get(i, ''))
            entries['recovered_by'] = '+'.join(size for size in arms if predictions[size][i] == DIABETES) if i in targets else ''
            for size in SIZES:
                entries[f'top1_{size}'] = baseline.CLASSES[predictions[size][i]]
                entries[f'dr_score_{size}'] = float(probabilities[size][i, DIABETES])
                entries[f'correct_{size}'] = bool(predictions[size][i] == labels[i])
            writer.writerow(entries)
    file.with_suffix('.partial').replace(file)
    report['per_image_sha256'] = baseline.digest(file)
    baseline.write_json(out / 'result.json', report)
    print(f'Compared three resolutions on {len(rows)} archived development rows and {len(cohort)} persistent misses')


if __name__ == '__main__':
    main()
