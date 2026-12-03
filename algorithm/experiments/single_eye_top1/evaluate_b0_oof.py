"""Evaluate locked B0 model variants on aligned development OOF probabilities."""
import argparse
from pathlib import Path

import numpy as np

import compare_b0_resolution as cv
import run as baseline
from run_b0_holdout import exclusive_run, paired_summary, write_once


SOURCES = {'224': 'first-comparison', '448': 'b0-448', '320': 'b0-320'}
GUARDRAILS = ('diabetes_to_normal_decreases', 'normal_to_diabetes_does_not_increase',
              'macro_f1_does_not_decrease')


def check(condition, message):
    if not condition:
        raise ValueError(message)


def development(artifacts):
    manifest = artifacts / 'manifest_reviewed.csv'
    fold_table = artifacts / 'fold_assignment_reviewed.csv'
    audited = cv.read_json(artifacts / 'duplicate_review.json')
    hashes = {'manifest_sha256': baseline.digest(manifest), 'fold_sha256': baseline.digest(fold_table)}
    check(audited['status'] == 'PASS' and all(audited[key] == value for key, value in hashes.items()),
          'Frozen development inputs do not match their audit')
    rows = baseline.read_csv(manifest)
    dev = [row for row in rows if row['split'] == 'dev']
    test_patients = {row['patient_id'] for row in rows if row['split'] == 'test'}
    table = baseline.read_csv(fold_table)
    by_patient = {row['patient_id']: int(row['fold']) for row in table}
    check(len(rows) == 4340 and len(dev) == 3685 and len({row['image_path'] for row in rows}) == len(rows) and
          len(by_patient) == len(table) and not test_patients.intersection(by_patient),
          'Invalid frozen development split or patient folds')
    folds = np.array([by_patient[row['patient_id']] for row in dev])
    check(set(folds) == set(range(5)), 'Development folds are incomplete')
    return dev, folds, hashes


def read_oof(directory, dev, folds, size, frozen, reference):
    protocol_path, receipt_path = (directory / name for name in ('protocol.json', 'cv.json'))
    protocol = cv.read_json(protocol_path)
    fields = (*frozen, 'runner_sha256', 'b0_weights_sha256', 'torch', 'torchvision',
              'seed', 'classes', 'cuda', 'gpu', 'cpu_threads')
    check(all(protocol[key] == reference[key] for key in fields),
          f'{size} protocol differs from the reference')
    config = (protocol['models']['b0'] if 'models' in protocol else
              [protocol[key] for key in ('max_epochs', 'batch_size', 'learning_rate')])
    check(protocol.get('input_size', 224) == int(size) and config == reference['models']['b0'],
          f'Unexpected B0 training configuration for {size}')

    predicted, receipt, csv_hash = cv.read_run(directory, dev, folds, size)
    probabilities = np.empty((len(dev), len(baseline.CLASSES)), dtype=np.float64)
    for item in receipt['folds']:
        fold = item['fold']
        path = directory / f'cv-b0-fold{fold}.npy'
        probabilities[folds == fold] = np.load(path, allow_pickle=False)
        check(baseline.digest(path) == item['prediction_sha256'], f'{size} fold {fold} changed while reading')
    check(np.all((probabilities >= 0) & (probabilities <= 1)) and
          np.array_equal(probabilities.argmax(axis=1), predicted), f'Invalid OOF probabilities for {size}')
    labels = np.array([baseline.CLASSES.index(row['label']) for row in dev])
    check(baseline.metrics(labels, predicted)['confusion'] == receipt['metrics']['confusion'],
          f'{size} confusion matrix does not match archived results')
    return probabilities, {'protocol_sha256': baseline.digest(protocol_path),
                           'receipt_sha256': baseline.digest(receipt_path), 'predictions_sha256': csv_hash}


def keyword_counts(dev, predictions):
    counts = {}
    for name, keyword in (('mild', cv.MILD), ('moderate', cv.MODERATE)):
        mask = np.array([row['label'] == 'diabetes' and cv.keyword_stratum(row) == (keyword,) for row in dev])
        counts[name] = {'support': int(mask.sum()),
                        'diabetes_to_normal': int((mask & (predictions == cv.NORMAL)).sum()),
                        'diabetes_recalled': int((mask & (predictions == cv.DIABETES)).sum())}
    return counts


def compare(dev, labels, control, candidate):
    pairs = paired_summary(dev, labels, control, candidate)
    return {key: {'control': value['224'], 'candidate': value['448'],
                  'delta': value['delta_448_minus_224'], 'patient_paired_95ci': value['patient_paired_95ci']}
            for key, value in pairs.items()}


def evaluate(out, locked, dev, folds, probabilities, evidence):
    candidate = locked['candidate']
    if candidate == 'fusion':
        probabilities[candidate] = (probabilities['224'] + probabilities['448']) / 2
    labels = np.array([baseline.CLASSES.index(row['label']) for row in dev])
    predictions = {name: values.argmax(axis=1) for name, values in probabilities.items()}
    metrics = {name: baseline.metrics(labels, pred) for name, pred in predictions.items()}
    paired = {name: compare(dev, labels, predictions[name], predictions[candidate]) for name in ('224', '448')}
    vs_448 = paired['448']
    passed = dict(zip(GUARDRAILS, (
        vs_448['diabetes_to_normal_rate']['delta'] < 0,
        vs_448['normal_to_diabetes_rate']['delta'] <= 0,
        vs_448['macro_f1']['delta'] >= 0,
    ), strict=True))
    breakdown = {str(fold): {name: baseline.metrics(labels[folds == fold], pred[folds == fold])
                             for name, pred in predictions.items()} for fold in range(5)}
    csv_path = out / 'predictions.csv'
    partial = out / 'predictions.partial'
    baseline.save_predictions(partial, dev, probabilities[candidate])
    if csv_path.exists():
        matches = baseline.digest(csv_path) == baseline.digest(partial)
        partial.unlink()
        check(matches, 'Saved candidate predictions changed')
    else:
        partial.replace(csv_path)
    result = {
        'locked_sha256': baseline.digest(out / 'locked.json'),
        'inputs': evidence, 'candidate_predictions_sha256': baseline.digest(csv_path),
        'class_metrics': metrics, 'paired': paired, 'fold_metrics': breakdown,
        'keyword_strata': {name: keyword_counts(dev, pred) for name, pred in predictions.items()},
        'guardrails_vs_448': passed, 'advance_candidate': all(passed.values()),
    }
    write_once(out / 'result.json', result)
    print(f"Compared {candidate} on {len(dev)} development images; advance={result['advance_candidate']}",
          flush=True)


def main(args):
    artifacts = args.artifacts.resolve()
    dev, folds, frozen = development(artifacts)
    directory = artifacts / 'runs'
    reference_path = directory / SOURCES['224'] / 'protocol.json'
    reference = cv.read_json(reference_path)
    check(all(reference[key] == value for key, value in frozen.items()) and
          reference['runner_sha256'] == baseline.digest(Path(baseline.__file__)) and
          reference['classes'] == list(baseline.CLASSES), '224 reference no longer matches frozen inputs')
    out = directory / ('b0-fusion-oof' if args.candidate == 'fusion' else 'b0-320-oof')
    out.mkdir(exist_ok=True)
    with exclusive_run(out / '.run.lock'):
        locked = {'candidate': args.candidate, 'split': 'dev', **frozen,
                  'inputs': ['224', '448'] if args.candidate == 'fusion' else ['224', '448', '320'],
                  'score_rule': 'equal arithmetic mean of class probabilities'
                  if args.candidate == 'fusion' else 'single 320 model',
                  'guardrails_vs_448': list(GUARDRAILS),
                  'bootstrap_replicates': 2000, 'bootstrap_seed': baseline.SEED,
                  'development_images': len(dev), 'development_patients': len({r['patient_id'] for r in dev}),
                  'runner_sha256': baseline.digest(Path(__file__)),
                  'comparison_helper_sha256': baseline.digest(Path(cv.__file__)),
                  'bootstrap_helper_sha256': baseline.digest(Path(paired_summary.__code__.co_filename)),
                  'reference_protocol_sha256': baseline.digest(reference_path)}
        write_once(out / 'locked.json', locked)
        if args.stage == 'lock':
            print(f'Locked {args.candidate} development OOF comparison', flush=True)
            return
        values, evidence = {}, {}
        for size in locked['inputs']:
            values[size], evidence[size] = read_oof(directory / SOURCES[size], dev, folds, size, frozen, reference)
        historical = cv.read_json(directory / SOURCES['448'] / 'comparison.json')['prediction_sha256']
        check(all(evidence[size]['predictions_sha256'] == historical[size] for size in ('224', '448')),
              'Existing OOF predictions differ from the archived comparison')
        evaluate(out, locked, dev, folds, values, evidence)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('stage', choices=('lock', 'evaluate'))
    parser.add_argument('candidate', choices=('fusion', '320'))
    parser.add_argument('--artifacts', required=True, type=Path)
    main(parser.parse_args())
