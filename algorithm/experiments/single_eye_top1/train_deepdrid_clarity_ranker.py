"""Fit a two-view clarity ranker on DeepDRiD training; score the untouched challenge set."""
import argparse
from collections import defaultdict
import csv
import hashlib
from io import BytesIO
from pathlib import Path
import re
import subprocess
from zipfile import ZipFile
from xml.etree import ElementTree as ET

import numpy as np
from PIL import Image, ImageOps
import torch
import torch.nn.functional as F

import audit_deepdrid_cohort as source
import evaluate_deepdrid_sharpness as fixed
import run as baseline
from run_b0_holdout import exclusive_run, write_once


TRAIN = 'regular_fundus_images/regular-fundus-training'
TEST = 'regular_fundus_images/Online-Challenge1&2-Evaluation'
CLARITY_LEVELS = (1, 4, 6, 8, 10)
REGULARIZATION = 0.1
FEATURE_NAMES = (
    'log_laplacian_variance', 'foreground_fraction', 'green_dynamic_range',
    'green_median', 'dark_foreground_fraction', 'bright_foreground_fraction', 'edge_p90',
)


def check(condition, message):
    if not condition:
        raise ValueError(message)


def image_features(content):
    with Image.open(BytesIO(content)) as image:
        resized = ImageOps.contain(image.convert('RGB'), (448, 448), Image.Resampling.BILINEAR)
        green = np.array(ImageOps.pad(resized, (448, 448), color=0), dtype=np.float32)[:, :, 1]
    mask = green > 16
    foreground = green[mask]
    if not len(foreground):
        return np.zeros(len(FEATURE_NAMES))
    low, median, high = np.percentile(foreground, [5, 50, 95])
    scaled = np.clip((green - low) / max(high - low, 1.0), 0, 1)
    keep = mask[1:, 1:] & mask[1:, :-1] & mask[:-1, 1:]
    gradient = np.abs(scaled[1:, 1:] - scaled[1:, :-1]) + np.abs(scaled[1:, 1:] - scaled[:-1, 1:])
    return np.array([np.log1p(fixed.sharpness(content)), mask.mean(), (high - low) / 255,
                     median / 255, (foreground < 36).mean(), (foreground > 230).mean(),
                     np.quantile(gradient[keep], .9) if keep.any() else 0.0], dtype=np.float64)


def challenge_labels(path):
    with ZipFile(path) as book:
        names = book.namelist()
        shared = ([''.join(node.text or '' for node in row.findall('.//{*}t'))
                   for row in ET.fromstring(book.read('xl/sharedStrings.xml')).findall('{*}si')]
                  if 'xl/sharedStrings.xml' in names else [])
        sheet = ET.fromstring(book.read('xl/worksheets/sheet1.xml'))
    rows = []
    for item in sheet.findall('.//{*}row'):
        row = {}
        for cell in item.findall('{*}c'):
            value = cell.findtext('{*}v') or cell.findtext('.//{*}t') or ''
            if cell.get('t') == 's' and value:
                value = shared[int(value)]
            if value:
                row[re.match(r'[A-Z]+', cell.get('r')).group()] = value
        if row:
            rows.append(row)
    check(rows[0].get('A') == 'image_id' and rows[0].get('D') == 'Clarity',
          'Unexpected publisher Challenge2 workbook columns')
    return [{'image_id': row['A'], 'Clarity': row['D']} for row in rows[1:]]


def split_rows(dataset, split, labels_path):
    folder = dataset / split
    if split == TRAIN:
        with labels_path.open(encoding='utf-8-sig', newline='') as stream:
            labels = list(csv.DictReader(stream))
    else:
        labels = challenge_labels(labels_path)
    images = sorted(path for path in (folder / 'Images').rglob('*') if path.suffix.lower() == '.jpg')
    indexed = {path.stem: path for path in images}
    expected = 1200 if split == TRAIN else 400
    check(len(labels) == len(images) == len(indexed) == expected, 'Incomplete publisher split')
    check({Path(row['image_id'].replace('\\', '/')).stem for row in labels} == set(indexed),
          'Label and image identities do not match')
    result = []
    for label in labels:
        identity = Path(label['image_id'].replace('\\', '/')).stem
        matching = re.fullmatch(r'(\d+)_([lr])(\d+)', identity)
        value = float(label['Clarity'])
        check(matching is not None and value in CLARITY_LEVELS, 'Unexpected publisher identity or clarity score')
        patient, eye, view = matching.groups()
        check('patient_id' not in label or label['patient_id'] == patient, 'Patient ID does not match filename')
        result.append({'image': identity, 'patient': patient, 'eye': eye, 'view': int(view),
                       'clarity': int(value), 'path': indexed[identity]})
    return result


def eye_pairs(rows, require_complete=True):
    grouped = defaultdict(list)
    for row in rows:
        grouped[(row['patient'], row['eye'])].append(row)
    eligible = {eye: views for eye, views in grouped.items()
                if len(views) == 2 and {row['view'] for row in views} == {1, 2}}
    if require_complete:
        check(len(eligible) == len(grouped), 'Expected two distinctly identified views per eye')
    return [tuple(sorted(views, key=lambda row: row['view'])) for _, views in sorted(eligible.items())
            if views[0]['clarity'] != views[1]['clarity']], len(grouped) - len(eligible)


def measure(rows):
    return {row['image']: measure_one(row['path'].read_bytes()) for row in rows}


def measure_one(content):
    return {'sha256': hashlib.sha256(content).hexdigest(), 'values': image_features(content).tolist()}


def comparisons(pairs, features):
    vectors = np.array([np.array(features[b['image']]['values']) - features[a['image']]['values']
                        for a, b in pairs])
    target = np.array([float(b['clarity'] > a['clarity']) for a, b in pairs])
    return vectors, target


def fit(features, targets):
    mean, scale = features.mean(0), features.std(0)
    scale[scale <= 1e-12] = 1.0
    values = torch.from_numpy((features - mean) / scale)
    target = torch.from_numpy(targets)
    weight = torch.zeros(features.shape[1], dtype=torch.float64, requires_grad=True)
    bias = torch.zeros((), dtype=torch.float64, requires_grad=True)
    optimizer = torch.optim.LBFGS([weight, bias], max_iter=100, line_search_fn='strong_wolfe',
                                  tolerance_grad=1e-8, tolerance_change=1e-12)

    def objective():
        optimizer.zero_grad()
        loss = F.binary_cross_entropy_with_logits(values @ weight + bias, target)
        loss = loss + REGULARIZATION * weight.square().sum() / 2
        loss.backward()
        return loss

    optimizer.step(objective)
    loss = objective()
    check(torch.isfinite(loss).item(), 'Nonfinite optimization objective')
    return {'mean': mean.tolist(), 'scale': scale.tolist(), 'weight': weight.detach().tolist(),
            'bias': bias.item(), 'objective': loss.item()}


def evaluate(pairs, measurements, fitted):
    vectors, y = comparisons(pairs, measurements)
    fitted_scores = ((vectors - fitted['mean']) / fitted['scale']) @ fitted['weight'] + fitted['bias']
    methods = {'first_view': -np.ones(len(y)), 'laplacian': vectors[:, 0], 'learned': fitted_scores}
    patients, group = np.unique([a['patient'] for a, _ in pairs], return_inverse=True)
    rng = np.random.default_rng(42)
    sampled = rng.integers(0, len(patients), size=(2000, len(patients)))
    observations = np.bincount(group)[sampled].sum(1)
    draws, scores = {}, {}
    for name, values in methods.items():
        correct = np.where(values == 0, .5, (values > 0) == (y > 0))
        totals = np.bincount(group, weights=correct)
        draws[name] = totals[sampled].sum(1) / observations
        scores[name] = {'agreement': float(correct.mean()), 'ties': int((values == 0).sum()),
                        'correct': int((correct == 1).sum()), 'picked_second': int((values > 0).sum()),
                        'patient_95ci': np.quantile(draws[name], [.025, .975]).tolist()}
    differences = {name: {'delta': scores['learned']['agreement'] - scores[name]['agreement'],
                          'patient_paired_95ci': np.quantile(draws['learned'] - draws[name], [.025, .975]).tolist()}
                   for name in ('first_view', 'laplacian')}
    passes = {
        'agreement_above_chance': scores['learned']['patient_95ci'][0] > .5,
        'better_than_both_baselines': all(item['patient_paired_95ci'][0] > 0 for item in differences.values()),
    }
    return {'eyes': len(pairs), 'patients': len(patients), 'scores': scores, 'learned_minus': differences,
            'decisions': passes, 'advance': all(passes.values())}


def main(args):
    artifacts, dataset = (value.resolve() for value in (args.artifacts, args.dataset))
    output = artifacts / 'runs/deepdrid-learned-clarity-v2'
    train_file = dataset / TRAIN / 'regular-fundus-training.csv'
    test_file = dataset / TEST / 'Challenge2_labels.xlsx'
    head = subprocess.check_output(['git', '-C', str(dataset), 'rev-parse', 'HEAD'], text=True).strip()
    changes = subprocess.check_output(['git', '-C', str(dataset), 'status', '--porcelain', '--', TRAIN, TEST],
                                      text=True).strip()
    check(head == source.PUBLISHER_COMMIT and not changes and train_file.is_file() and test_file.is_file(),
          'Expected an unchanged publisher checkout with the training and challenge splits')
    paths = {name: baseline.digest(path) for name, path in (('training', train_file), ('challenge', test_file))}
    validation_receipt = artifacts / 'runs/deepdrid-dr-validation/overlap-audit.json'
    seen = baseline.read_csv(dataset / source.STUDY_DIR / 'regular-fundus-validation.csv')
    output.mkdir(exist_ok=True)
    with exclusive_run(output / '.run.lock'):
        lock = {'publisher_commit': head, 'source_label_sha256': paths,
                'seen_validation_labels_sha256': baseline.digest(dataset / source.STUDY_DIR /
                                                                'regular-fundus-validation.csv'),
                'seen_validation_screen_sha256': baseline.digest(validation_receipt),
                'features': list(FEATURE_NAMES), 'lr_l2': REGULARIZATION,
                'runner_sha256': baseline.digest(Path(__file__)),
                'score_helper_sha256': baseline.digest(Path(fixed.__file__)),
                'cohort_helper_sha256': baseline.digest(Path(source.__file__)),
                'torch': str(torch.__version__), 'numpy': np.__version__,
                'fit': 'regular training split with exactly views 1 and 2; logistic loss on view2 minus view1',
                'target': 'view2 has higher author Clarity; ignore author ties',
                'cohort_rule': 'exclude challenge patients appearing in training or seen validation, including SHA duplicates',
                'advance': 'patient 95% lower bound above chance; paired lower bounds above both baselines',
                'bootstrap': {'unit': 'patient', 'draws': 2000, 'seed': 42}}
        lock_path = output / 'locked.json'
        if args.stage != 'lock':
            check(lock_path.is_file(), 'Lock the ranker before training or testing')
        write_once(lock_path, lock)
        lock_sha = baseline.digest(lock_path)
        print('Locked learned clarity comparison', flush=True)
        if args.stage == 'lock':
            return
        model_path, training_path = output / 'model.json', output / 'train-features.json'
        if args.stage == 'train':
            if model_path.exists():
                existing = fixed.evaluation.cv.read_json(model_path)
                check(existing['locked_sha256'] == lock_sha and
                      existing['features_sha256'] == baseline.digest(training_path), 'Training archive changed')
                print('Existing ranker verified', flush=True)
                return
            rows = split_rows(dataset, TRAIN, train_file)
            values = measure(rows)
            pairs, ignored_eyes = eye_pairs(rows, require_complete=False)
            x, y = comparisons(pairs, values)
            check(set(y) == {0., 1.}, 'Requires both training orderings')
            torch.set_num_threads(2)
            model = fit(x, y)
            write_once(training_path, values)
            write_once(model_path, {**model, 'locked_sha256': lock_sha,
                                    'features_sha256': baseline.digest(training_path),
                                    'patients': sorted({row['patient'] for row in rows}),
                                    'images': len(rows), 'training_pairs': len(pairs), 'excluded_nonstandard_eyes': ignored_eyes})
            print(f'Fitted clarity ranker on {len(pairs)} training pairs', flush=True)
            return
        check(model_path.is_file(), 'Fit the ranker before opening challenge labels')
        fitted = fixed.evaluation.cv.read_json(model_path)
        check(fitted['locked_sha256'] == lock_sha and fitted['features_sha256'] == baseline.digest(training_path),
              'Ranker and sealed training features do not match')
        result_path, test_values_path = output / 'result.json', output / 'challenge-features.json'
        model_hash = baseline.digest(model_path)
        if result_path.exists():
            previous = fixed.evaluation.cv.read_json(result_path)
            check(previous['locked_sha256'] == lock_sha and previous['model_sha256'] == model_hash and
                  previous['challenge_features_sha256'] == baseline.digest(test_values_path),
                  'Challenge archive was changed')
            print('Existing challenge evaluation verified', flush=True)
            return
        test = split_rows(dataset, TEST, test_file)
        measurements = measure(test)
        training = fixed.evaluation.cv.read_json(training_path)
        screened = fixed.evaluation.cv.read_json(validation_receipt)
        old_digests = {item['sha256'] for item in training.values()} | set(screened['image_sha256_by_id'].values())
        old_patients = set(fitted['patients']) | {row['patient_id'] for row in seen}
        shared_ids = {row['patient'] for row in test if row['patient'] in old_patients}
        duplicates = {row['patient'] for row in test if measurements[row['image']]['sha256'] in old_digests}
        kept = [row for row in test if row['patient'] not in shared_ids | duplicates]
        write_once(test_values_path, measurements)
        pairs, _ = eye_pairs(kept)
        check(bool(pairs), 'No eligible challenge pairs after cohort audit')
        result = evaluate(pairs, measurements, fitted)
        write_once(result_path, {
            **result, 'locked_sha256': lock_sha, 'model_sha256': model_hash,
            'challenge_features_sha256': baseline.digest(test_values_path), 'eligible_images': len(kept),
            'excluded_patient_id_count': len(shared_ids), 'excluded_exact_duplicate_patient_count': len(duplicates)})
        print(f'Challenge clarity ranking complete; {len(pairs)} pairs; advance={result["advance"]}', flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('stage', choices=('lock', 'train', 'test'))
    for option in ('artifacts', 'dataset'):
        parser.add_argument(f'--{option}', type=Path, required=True)
    main(parser.parse_args())
