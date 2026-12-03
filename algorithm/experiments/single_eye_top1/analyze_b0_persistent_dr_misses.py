"""Describe persistent development misses and compare four archived B0 input conditions."""

import argparse
from collections import Counter, defaultdict
import csv
from pathlib import Path

import numpy as np

import evaluate_b0_oof as evaluation
import run as baseline
from evaluate_b0_fixed_checkpoint_crop import DIABETES, NORMAL, verify_probabilities
from train_deepdrid_clarity_ranker import FEATURE_NAMES, image_features


QUALITY = ('log_laplacian_variance', 'green_dynamic_range', 'green_median',
           'dark_foreground_fraction', 'near_black_fraction', 'fundus_fraction')
ARMS = ('whole_whole', 'whole_crop', 'crop_whole', 'crop_crop')


def read_receipt(directory, inputs, folds, records):
    check = evaluation.check
    receipt = evaluation.cv.read_json(directory / 'result.json')
    check(receipt['split'] == 'dev' and all(receipt['evidence'][k] == h for k, h in inputs.items()),
          f'Development receipt mismatch: {directory}')
    csv_path, npz_path = (directory / name for name in ('predictions.csv', 'probabilities.npz'))
    for path in (csv_path, npz_path):
        check(baseline.digest(path) == receipt['outputs'][path.name], f'Hash mismatch: {path}')
    rows = baseline.read_csv(csv_path)
    check(len(rows) == len(records) and all(all(row[k] == v for k, v in ref.items())
                                           and int(row['fold']) == fold
                                           for row, ref, fold in zip(rows, records, folds, strict=True)),
          f'OOF order or labels differ: {directory}')
    with np.load(npz_path, allow_pickle=False) as archive:
        check(np.array_equal(archive['folds'], folds), f'Probability folds differ: {directory}')
        matrices = [archive[name] for name in ('whole', 'crop')]
    for name, values in zip(('whole', 'crop'), matrices, strict=True):
        verify_probabilities(values, len(rows))
        check(np.array_equal(values.argmax(axis=1), [baseline.CLASSES.index(r[name + '_top1']) for r in rows])
              and np.array_equal(values[:, DIABETES], [float(r[name + '_dr_score']) for r in rows]),
              f'Probability rows differ from the CSV: {directory} {name}')
    return receipt, rows, matrices


def describe(group):
    n = len(group)
    misses = sum(r['persistent'] for r in group)
    return {'images': n, 'patients': len({r['patient_id'] for r in group}), 'persistent': misses,
            'whole_only': sum(r['whole_only'] for r in group), 'crop_only': sum(r['crop_only'] for r in group),
            'rate': misses / n if n else None}


def grouped(rows, key):
    groups = defaultdict(list)
    for row in rows:
        groups[row[key]].append(row)
    return {str(label): describe(items) for label, items in sorted(groups.items())}


def quality_summary(rows, feature):
    values = np.array([row[feature] for row in rows])
    edges = np.quantile(values, [.25, .5, .75])
    bins = np.searchsorted(edges, values, side='right')
    mask = np.array([row['persistent'] for row in rows])
    bands = {f'q{q + 1}': [row for row, bucket in zip(rows, bins, strict=True) if bucket == q]
             for q in range(4)}
    # Keep the pooled quartile boundaries for both common source-keyword strata.
    support = {label: {band: describe([row for row in subset if row['keyword'] == label])
                       for band, subset in bands.items()}
               for label in ('mild', 'moderate')}
    return {'bounds': edges.tolist(), 'quartiles': {k: describe(v) for k, v in bands.items()},
            'persistent_median': float(np.median(values[mask])),
            'other_diabetes_median': float(np.median(values[~mask])), 'by_keyword': support}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ('artifacts', 'images'):
        parser.add_argument(f'--{name}', type=Path, required=True)
    args = parser.parse_args()
    images = args.images.resolve()
    records, folds, inputs = evaluation.development(args.artifacts)
    runs = args.artifacts / 'runs'
    original = runs / 'b0-fixed-checkpoint-crop-oof'
    reverse = runs / 'b0-crop-checkpoint-whole-oof'
    first, first_rows, original_prob = read_receipt(original, inputs, folds, records)
    second, _, reverse_prob = read_receipt(reverse, inputs, folds, records)
    check = evaluation.check
    check(all(first['evidence'][k] == second['evidence'][k]
              for k in ('crop_audit_sha256', 'whole_cache_sha256', 'crop_cache_sha256'))
          and second['evidence']['whole_trained_probabilities_sha256'] == first['outputs']['probabilities.npz'],
          'The four conditions do not reference the same frozen inputs')
    probabilities = dict(zip(ARMS, (*original_prob, *reverse_prob), strict=True))
    predicted = {key: value.argmax(axis=1) for key, value in probabilities.items()}
    truth = np.array([baseline.CLASSES.index(row['label']) for row in records])
    positives = truth == DIABETES
    miss = (predicted['whole_whole'] == NORMAL) & (predicted['whole_crop'] == NORMAL) & positives
    check(int(miss.sum()) == first['paired_errors']['diabetes_to_normal']['both'] == 147
          and int(positives.sum()) == 370, 'Persistent group differs from the archived original pair')
    metadata_path = runs / 'b0-dev-holdout-distribution' / 'dev-images.csv'
    with metadata_path.open(newline='', encoding='utf-8-sig') as stream:
        meta = list(csv.DictReader(stream))
    check(len(records) == len(meta) and all(all(entry[k] == v for k, v in row.items()) and int(entry['fold']) == f
                                          for entry, row, f in zip(meta, records, folds, strict=True)),
          'Development geometry rows do not align')
    dr_records = []
    for i in np.flatnonzero(positives):
        row = records[i]
        path = (images / row['image_path']).resolve()
        check(path.is_relative_to(images), 'Image escapes source root')
        features = dict(zip(FEATURE_NAMES, image_features(path.read_bytes()), strict=True))
        stratum = evaluation.cv.keyword_stratum(row)
        keyword = ('mild' if stratum == (evaluation.cv.MILD,) else
                   'moderate' if stratum == (evaluation.cv.MODERATE,) else 'other')
        dr_records.append({
            **row, 'keyword': keyword, 'fold': int(folds[i]),
            'persistent': bool(miss[i]),
            'whole_only': bool(predicted['whole_whole'][i] == NORMAL and not miss[i]),
            'crop_only': bool(predicted['whole_crop'][i] == NORMAL and not miss[i]),
            'crop_status': first_rows[i]['crop_status'],
            'near_black_fraction': float(meta[i]['near_black_fraction']),
            'fundus_fraction': float(meta[i]['fundus_fraction']),
            **{name: float(features[name]) for name in QUALITY if name in features},
            **{arm + '_top1': baseline.CLASSES[predicted[arm][i]] for arm in ARMS},
            **{arm + '_dr_score': float(probabilities[arm][i, DIABETES]) for arm in ARMS},
        })

    def persistent_outcomes(arm):
        return dict(Counter(baseline.CLASSES[prediction] for prediction in predicted[arm][miss]))

    metrics = {arm: baseline.metrics(truth, predicted[arm]) for arm in ARMS}
    paired = {
        'input_with_whole_training': ('whole_whole', 'whole_crop'),
        'input_with_crop_training': ('crop_whole', 'crop_crop'),
        'training_with_whole_input': ('whole_whole', 'crop_whole'),
        'training_with_crop_input': ('whole_crop', 'crop_crop'),
    }
    result = {
        'split': 'dev', 'arms': metrics, 'all_dr': describe(dr_records),
        'persistent_patients': len({row['patient_id'] for row in dr_records if row['persistent']}),
        'persistent_outcomes': {arm: persistent_outcomes(arm) for arm in ARMS},
        'persistent_scores': {arm: {'mean': float(probabilities[arm][miss, DIABETES].mean()),
                                    'median': float(np.median(probabilities[arm][miss, DIABETES]))}
                              for arm in ARMS},
        'persistent_both_normal_across_four': int((miss & (predicted['crop_whole'] == NORMAL)
                                                     & (predicted['crop_crop'] == NORMAL)).sum()),
        'paired_metrics': {name: evaluation.compare(records, truth, predicted[a], predicted[b])
                           for name, (a, b) in paired.items()},
        'keyword': grouped(dr_records, 'keyword'), 'exact_source_keyword': grouped(dr_records, 'source_keywords'),
        'fold': grouped(dr_records, 'fold'), 'crop_status': grouped(dr_records, 'crop_status'),
        'quality': {key: quality_summary(dr_records, key) for key in QUALITY},
        'source_sha256': {p.relative_to(args.artifacts).as_posix(): baseline.digest(p)
                          for p in (original / 'result.json', reverse / 'result.json', metadata_path)},
    }
    out = reverse / 'persistent-miss-audit'
    out.mkdir(exist_ok=True)
    row_file = out / 'development-dr-images.csv'
    with row_file.with_suffix('.partial').open('w', newline='', encoding='utf-8-sig') as stream:
        writer = csv.DictWriter(stream, fieldnames=list(dr_records[0]))
        writer.writeheader()
        writer.writerows(dr_records)
    row_file.with_suffix('.partial').replace(row_file)
    result['per_image_sha256'] = baseline.digest(row_file)
    baseline.write_json(out / 'result.json', result)
    print(f'Analyzed {int(miss.sum())} persistent misses among {len(dr_records)} development candidates', flush=True)


if __name__ == '__main__':
    main()
