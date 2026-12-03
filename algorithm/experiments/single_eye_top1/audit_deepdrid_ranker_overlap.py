"""Replay the frozen clarity ranker after a conservative near-duplicate screen."""
import argparse
import csv
import json
from pathlib import Path
import re
import subprocess

import audit_deepdrid_cohort as source


TRAIN = 'regular_fundus_images/regular-fundus-training'
TEST = 'regular_fundus_images/Online-Challenge1&2-Evaluation'


def read(path):
    return json.loads(path.read_text(encoding='utf-8'))


def seal(path, payload):
    if path.exists():
        source.check(read(path) == payload, 'Existing audit evidence differs')
    else:
        pending = path.with_suffix('.partial')
        pending.write_text(json.dumps(payload, indent=2) + '\n', encoding='utf-8')
        pending.replace(path)


def image_rows(dataset, folder, hashes):
    paths = sorted(p for p in (dataset / folder / 'Images').rglob('*') if p.suffix.lower() == '.jpg')
    source.check(len(paths) == len(hashes) and {p.stem for p in paths} == set(hashes), 'Image identities differ')
    rows = []
    for path in paths:
        match = re.fullmatch(r'(\d+)_[lr]\d+', path.stem)
        source.check(match is not None and source.digest(path) == hashes[path.stem], 'Archived image SHA differs')
        rows.append({'path': path.relative_to(dataset).as_posix(), 'image': path.stem, 'patient': match[1]})
    return rows


def screen(dataset, out, rank, seen):
    model_input = read(rank / 'train-features.json')
    challenge_input = read(rank / 'challenge-features.json')
    train = image_rows(dataset, TRAIN, {name: info['sha256'] for name, info in model_input.items()})
    validation = image_rows(dataset, source.STUDY_DIR, seen['image_sha256_by_id'])
    challenge = image_rows(dataset, TEST, {name: info['sha256'] for name, info in challenge_input.items()})
    manifest = out / 'compared-images.csv'
    expected = [{'image_path': row['path'], 'split': name}
                for name, rows in (('training', train), ('seen_validation', validation)) for row in rows]
    if manifest.exists():
        with manifest.open(encoding='utf-8', newline='') as stream:
            source.check(list(csv.DictReader(stream)) == expected, 'Compared source manifest differs')
    else:
        pending = manifest.with_suffix('.partial')
        with pending.open('w', encoding='utf-8', newline='') as stream:
            writer = csv.DictWriter(stream, fieldnames=('image_path', 'split'))
            writer.writeheader()
            writer.writerows(expected)
        pending.replace(manifest)
    result = source.audit_inputs(challenge, dataset, dataset, manifest)
    return {**result, 'compared_training_images': len(train), 'compared_validation_images': len(validation),
            'challenge_images': len(challenge)}


def replay(dataset, out, rank, screened, lock_sha):
    import train_deepdrid_clarity_ranker as ranker

    challenge_file = dataset / TEST / 'Challenge2_labels.xlsx'
    test = ranker.split_rows(dataset, TEST, challenge_file)
    train_ids = set(read(rank / 'model.json')['patients'])
    with (dataset / source.STUDY_DIR / 'regular-fundus-validation.csv').open(
            encoding='utf-8-sig', newline='') as stream:
        prior_ids = {row['patient_id'] for row in csv.DictReader(stream)}
    old = train_ids | prior_ids
    excluded = set(screened['excluded_patients'])
    kept = [row for row in test if row['patient'] not in old | excluded]
    pairs, _ = ranker.eye_pairs(kept)
    source.check(bool(pairs), 'No challenge pairs remain after the sensitivity screen')
    data = ranker.evaluate(pairs, read(rank / 'challenge-features.json'), read(rank / 'model.json'))
    seal(out / 'result.json', {
        **data, 'sensitivity_only': True, 'locked_sha256': lock_sha,
        'screen_sha256': source.digest(out / 'overlap-audit.json'),
        'excluded_challenge_patients': len(excluded), 'eligible_images': len(kept),
    })
    print(f'Near-duplicate sensitivity: {len(pairs)} eye pairs; advance={data["advance"]}', flush=True)


def main(args):
    artifacts, dataset = (path.resolve() for path in (args.artifacts, args.dataset))
    rank = artifacts / 'runs/deepdrid-learned-clarity-v2'
    validation = artifacts / 'runs/deepdrid-dr-validation'
    out = artifacts / 'runs/deepdrid-clarity-near-duplicate'
    head = subprocess.check_output(['git', '-C', str(dataset), 'rev-parse', 'HEAD'], text=True).strip()
    changed = subprocess.check_output(['git', '-C', str(dataset), 'status', '--porcelain', '--',
                                       TRAIN, TEST, source.STUDY_DIR], text=True).strip()
    source.check(head == source.PUBLISHER_COMMIT and not changed, 'Dataset is outside its frozen publisher revision')
    original = read(rank / 'result.json')
    model = read(rank / 'model.json')
    prior_lock = read(rank / 'locked.json')
    hashes = {filename: source.digest(rank / filename) for filename in
              ('locked.json', 'model.json', 'train-features.json', 'challenge-features.json', 'result.json')}
    xlsx = dataset / TEST / 'Challenge2_labels.xlsx'
    seen_labels = dataset / source.STUDY_DIR / 'regular-fundus-validation.csv'
    seen_screen = validation / 'overlap-audit.json'
    source.check(original['model_sha256'] == hashes['model.json'] and
                 original['locked_sha256'] == hashes['locked.json'] and
                 model['locked_sha256'] == hashes['locked.json'] and
                 model['features_sha256'] == hashes['train-features.json'] and
                 original['challenge_features_sha256'] == hashes['challenge-features.json'] and
                 source.digest(xlsx) == prior_lock['source_label_sha256']['challenge'] and
                 source.digest(seen_labels) == prior_lock['seen_validation_labels_sha256'] and
                 source.digest(seen_screen) == prior_lock['seen_validation_screen_sha256'],
                 'Original ranker evidence differs')
    out.mkdir(exist_ok=True)
    lock_path = out / 'locked.json'
    if args.stage != 'lock':
        source.check(lock_path.is_file(), 'Lock the sensitivity rules before screening')
    seal(lock_path, {
        'source_hashes': hashes, 'publisher_commit': head, 'runner_sha256': source.digest(Path(__file__)),
        'scoring_helper_sha256': source.digest(Path(__file__).with_name('train_deepdrid_clarity_ranker.py')),
        'audit_helper_sha256': source.digest(Path(source.__file__)),
        'fingerprint_helper_sha256': source.digest(Path(source.__file__).with_name('audit_duplicates.py')),
        'seen_screen_sha256': source.digest(seen_screen),
        'screen_rule': 'exclude challenge patient for exact hash or Hamming<=8 with at least 12 ORB inliers',
        'sensitivity_only': True,
    })
    audit_path = out / 'overlap-audit.json'
    if args.stage == 'audit':
        if not audit_path.exists():
            seal(audit_path, screen(dataset, out, rank, read(seen_screen)))
        result = read(audit_path)
        print(f"Screened challenge images; {result['pairs']}; excluded patients={len(result['excluded_patients'])}",
              flush=True)
    elif args.stage == 'replay':
        source.check(audit_path.is_file(), 'Complete the overlap audit before replay')
        screened = read(audit_path)
        source.check(screened['manifest_sha256'] == source.digest(out / 'compared-images.csv') and
                     screened['audit_runner_sha256'] == source.digest(Path(source.__file__)) and
                     screened['fingerprint_helper_sha256'] ==
                     source.digest(Path(source.__file__).with_name('audit_duplicates.py')),
                     'Near-duplicate screen does not match its provenance')
        archived = read(rank / 'challenge-features.json')
        source.check(screened['image_sha256_by_id'] == {key: value['sha256'] for key, value in archived.items()},
                     'Screened challenge images do not match the evaluated set')
        replay(dataset, out, rank, screened, source.digest(lock_path))
    else:
        print('Locked near-duplicate sensitivity study', flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('stage', choices=('lock', 'audit', 'replay'))
    for option in ('artifacts', 'dataset'):
        parser.add_argument(f'--{option}', type=Path, required=True)
    main(parser.parse_args())
