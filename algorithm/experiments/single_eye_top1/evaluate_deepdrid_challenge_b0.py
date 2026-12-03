"""Evaluate frozen two-view selection rules on the DeepDRiD challenge DR endpoint."""
import argparse
from pathlib import Path
import subprocess
from xml.etree import ElementTree as ET
from zipfile import ZipFile

import numpy as np

import audit_deepdrid_cohort as source
import audit_deepdrid_ranker_overlap as overlap


def dr_labels(path):
    with ZipFile(path) as book:
        strings = ([''.join(x.text or '' for x in s.findall('.//{*}t'))
                    for s in ET.fromstring(book.read('xl/sharedStrings.xml')).findall('{*}si')]
                   if 'xl/sharedStrings.xml' in book.namelist() else [])
        sheet = ET.fromstring(book.read('xl/worksheets/sheet1.xml'))
    rows = []
    for row in sheet.findall('.//{*}row'):
        cells = {}
        for cell in row.findall('{*}c'):
            col = cell.get('r').rstrip('0123456789')
            value = cell.findtext('{*}v') or cell.findtext('.//{*}t') or ''
            if cell.get('t') == 's' and value:
                value = strings[int(value)]
            if value:
                cells[col] = value
        if cells:
            rows.append(cells)
    source.check(rows[0].get('A') == 'image_id' and rows[0].get('B') == 'DR_Levels',
                 'Unexpected challenge DR workbook header')
    result = {Path(row['A'].replace('\\', '/')).stem: int(row['B']) for row in rows[1:]}
    source.check(len(result) == len(rows) - 1 == 400 and set(result.values()) <= set(range(5)),
                 'Incomplete or invalid DR reference grades')
    return result


def metric(matrix):
    negatives, positives = matrix.sum(axis=1)
    tn, tp = matrix[0, :2].sum(), matrix[1, 2]
    f1 = (2 * tn / (negatives + matrix[:, :2].sum()) + 2 * tp / (positives + matrix[:, 2].sum())) / 2
    return np.array([matrix[1, 0] / positives, tp / positives, matrix[0, 2] / negatives, f1])


def compare(eyes, methods, normal, diabetes, seed):
    patients, groups = np.unique([row['patient'] for row in eyes], return_inverse=True)
    labels = np.array([row['grade'] > 0 for row in eyes], dtype=int)
    tables = {}
    for name, pred in methods.items():
        code = np.select([pred == normal, pred == diabetes], [0, 2], default=1)
        keys = groups * 6 + labels * 3 + code
        tables[name] = np.bincount(keys, minlength=len(patients) * 6).reshape(-1, 2, 3)
    matrices = {name: table.sum(0) for name, table in tables.items()}
    values = {name: metric(matrix) for name, matrix in matrices.items()}
    rng = np.random.default_rng(seed)
    controls = ('first', 'pixels')
    samples = {name: [] for name in controls}
    while len(samples['first']) < 2000:
        pick = rng.integers(0, len(patients), len(patients))
        base = tables['first'][pick].sum(0)
        if (base.sum(axis=1) == 0).any():
            continue
        learned = metric(tables['learned'][pick].sum(0))
        for name in controls:
            samples[name].append(learned - metric(tables[name][pick].sum(0)))
    names = ('dr_to_normal', 'dr_recall', 'no_dr_to_dr', 'binary_macro_f1')
    paired = {}
    for name in controls:
        interval = np.quantile(samples[name], [.025, .975], axis=0).T
        paired[name] = {key: {'delta': float(delta), 'patient_paired_95ci': bounds.tolist()}
                        for key, delta, bounds in zip(names, values['learned'] - values[name], interval, strict=True)}
    return {'patients': len(patients), 'eyes': len(eyes),
            'grade_counts': np.bincount([row['grade'] for row in eyes], minlength=5).tolist(),
            'matrices': {name: matrix.tolist() for name, matrix in matrices.items()},
            'metrics': {name: dict(zip(names, value.tolist(), strict=True)) for name, value in values.items()},
            'learned_minus': paired}


def predict(rows, dataset, checkpoint):
    import torch
    import run as baseline
    import run_b0_resolution as resolution
    from run_b0_holdout import restore

    device = torch.device('cuda')
    model = restore(checkpoint, device)
    result = []
    for start in range(0, len(rows), 32):
        images = torch.stack([resolution.decode(dataset / row['path'], 448) for row in rows[start:start + 32]])
        result.append(baseline.predict(model, 'b0', images, torch.arange(len(images)), device))
    return np.concatenate(result)


def evaluate(dataset, out, rows, model, features, excluded, lock_sha, checkpoint, protocol):
    import torch
    import torchvision
    import validate_b0_deepdrid as dr
    from run_b0_holdout import exclusive_run

    source.check(torch.cuda.is_available() and torch.cuda.get_device_name() == protocol['gpu'] and
                 str(torch.__version__) == protocol['torch'] and torch.version.cuda == protocol['cuda'] and
                 str(torchvision.__version__) == protocol['torchvision'], 'Frozen CUDA runtime unavailable')
    torch.set_num_threads(protocol['cpu_threads'])
    with exclusive_run(out / '.run.lock'):
        kept = sorted((row for row in rows if row['patient'] not in excluded), key=lambda row: row['image'])
        grades = dr_labels(dataset / overlap.TEST / 'Challenge1_labels.xlsx')
        source.check(set(grades) == {row['image'] for row in rows}, 'Reference IDs differ from images')
        eyes = []
        for first, second in zip(kept[::2], kept[1::2], strict=True):
            a, b = first['image'], second['image']
            source.check(a[-1] == '1' and b == a[:-1] + '2' and grades[a] == grades[b],
                         'Patient and eye grade or view pairing differ')
            eyes.append({'patient': first['patient'], 'grade': grades[a], 'first': a, 'second': b})
        source.check({row['grade'] > 0 for row in eyes} == {True, False}, 'Both DR label groups are required')
        archive = out / 'probabilities.npz'
        result = out / 'result.json'
        if result.exists():
            previous = overlap.read(result)
            source.check(previous['locked_sha256'] == lock_sha and
                         previous['probabilities_sha256'] == source.digest(archive), 'Sealed result changed')
            print('Frozen downstream result verified', flush=True)
            return
        if not archive.exists():
            scores = predict(kept, dataset, checkpoint)
            temporary = archive.with_suffix('.partial')
            with temporary.open('wb') as stream:
                np.savez(stream, scores=scores, images=[row['image'] for row in kept], lock=lock_sha)
            temporary.replace(archive)
        with np.load(archive, allow_pickle=False) as saved:
            source.check(saved['images'].tolist() == [row['image'] for row in kept] and
                         saved['lock'].item() == lock_sha, 'Predictions do not match the evaluation lock')
            values = saved['scores']
        source.check(values.shape == (len(kept), 8) and np.isfinite(values).all() and
                     np.all((values >= 0) & (values <= 1)) and np.allclose(values.sum(1), 1, atol=1e-5),
                     'Invalid B0 scores')
        first, second = values.argmax(1)[::2], values.argmax(1)[1::2]
        delta = np.array([np.array(features[row['second']]['values']) - features[row['first']]['values']
                          for row in eyes])
        score = ((delta - model['mean']) / model['scale']) @ model['weight'] + model['bias']
        methods = {'first': first, 'second': second, 'pixels': np.where(delta[:, 0] > 0, second, first),
                   'learned': np.where(score > 0, second, first)}
        outcome = compare(eyes, methods, dr.NORMAL, dr.DR, 42)
        source.check(source.digest(checkpoint) == overlap.read(out / 'locked.json')['checkpoint_sha256'],
                     'Checkpoint changed during execution')
        overlap.seal(result, {**outcome, 'excluded_patients': len(excluded),
                              'picked_second': {'pixels': int((delta[:, 0] > 0).sum()),
                                                'learned': int((score > 0).sum())},
                              'locked_sha256': lock_sha, 'probabilities_sha256': source.digest(archive)})
        print(f'Downstream evaluation complete: {outcome["eyes"]} eyes, {outcome["patients"]} patients',
              flush=True)


def main(args):
    artifacts, dataset, images = (x.resolve() for x in (args.artifacts, args.dataset, args.original_images))
    root = artifacts / 'runs'
    out = root / 'deepdrid-challenge-b0-selection'
    rank = root / 'deepdrid-learned-clarity-v2'
    detail = root / 'deepdrid-clarity-detail-sensitivity'
    base = root / 'b0-448-holdout'
    checkpoint = base / 'final-b0.pt'
    checkpoint_sha = source.digest(checkpoint)
    b0_lock = base / 'locked.json'
    train = overlap.read(base / 'train.json')
    result, model, features = (overlap.read(rank / name) for name in
                               ('result.json', 'model.json', 'challenge-features.json'))
    matched = overlap.read(detail / 'overlap-audit.json')
    source.check(train['checkpoint_sha256'] == checkpoint_sha and train['best_epoch'] == 6 and
                 train['lock_sha256'] == source.digest(b0_lock) and
                 result['model_sha256'] == source.digest(rank / 'model.json') and
                 result['challenge_features_sha256'] == source.digest(rank / 'challenge-features.json') and
                 overlap.read(detail / 'result.json')['screen_sha256'] == source.digest(detail / 'overlap-audit.json'),
                 'Frozen training, selection or overlap receipts differ')
    source.check(subprocess.check_output(['git', '-C', str(dataset), 'rev-parse', 'HEAD'],
                                        text=True).strip() == source.PUBLISHER_COMMIT and
                 not subprocess.check_output(['git', '-C', str(dataset), 'status', '--porcelain', '--',
                                              overlap.TEST], text=True).strip(),
                 'Challenge dataset differs from its publisher revision')
    rows = overlap.image_rows(dataset, overlap.TEST, {key: item['sha256'] for key, item in features.items()})
    manifest = artifacts / 'manifest_reviewed.csv'
    out.mkdir(exist_ok=True)
    lock_path = out / 'locked.json'
    if args.stage != 'lock':
        source.check(lock_path.is_file(), 'Lock the downstream comparison first')
    overlap.seal(lock_path, {
        'runner_sha256': source.digest(Path(__file__)), 'checkpoint_sha256': checkpoint_sha,
        'b0_training_lock_sha256': source.digest(b0_lock), 'ranker_result_sha256': source.digest(rank / 'result.json'),
        'ranker_model_sha256': result['model_sha256'], 'features_sha256': result['challenge_features_sha256'],
        'prior_screen_sha256': source.digest(detail / 'overlap-audit.json'),
        'reference_sha256': source.digest(dataset / overlap.TEST / 'Challenge1_labels.xlsx'),
        'source_manifest_sha256': source.digest(manifest), 'dataset_revision': source.PUBLISHER_COMMIT,
        'audit_helper_sha256': source.digest(Path(source.__file__)),
        'predict_helper_sha256': {name: source.digest(Path(__file__).with_name(name)) for name in
                                  ('run.py', 'run_b0_resolution.py', 'run_b0_holdout.py')},
        'policies': {'first': 'view1', 'second': 'view2', 'pixels': 'greater Laplacian, tie view1',
                     'learned': 'positive frozen pair score selects view2, tie view1'},
        'exclusions': 'prior detail screen; B0 exact or pHash<=8 and ORB>=12; whole patient',
        'reference': 'grade 0 no DR, 1 through 4 DR; both captures share the eye grade',
        'bootstrap': {'unit': 'patient', 'draws': 2000, 'seed': 42},
        'exploratory': 'Challenge clarity results previously examined; new B0 endpoint',
    })
    audit_path = out / 'b0-overlap-audit.json'
    if args.stage == 'audit':
        if not audit_path.exists():
            overlap.seal(audit_path, source.audit_inputs(rows, dataset, images, manifest))
        checked = overlap.read(audit_path)
        print(f'B0 source audit flagged {len(checked["excluded_patients"])} patients', flush=True)
    elif args.stage == 'evaluate':
        checked = overlap.read(audit_path)
        source.check(checked['manifest_sha256'] == source.digest(manifest) and
                     checked['audit_runner_sha256'] == source.digest(Path(source.__file__)) and
                     checked['image_sha256_by_id'] == {key: item['sha256'] for key, item in features.items()},
                     'Audit evidence does not match the source images')
        excluded = set(matched['excluded_patients']) | set(checked['excluded_patients'])
        evaluate(dataset, out, rows, model, features, excluded, source.digest(lock_path), checkpoint,
                 overlap.read(b0_lock)['cv_protocol'])
    else:
        print('Locked challenge B0 comparison', flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('stage', choices=('lock', 'audit', 'evaluate'))
    for name in ('artifacts', 'dataset', 'original-images'):
        parser.add_argument(f'--{name}', type=Path, required=True)
    main(parser.parse_args())
