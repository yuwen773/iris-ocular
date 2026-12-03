"""Replay challenge DR selection with the historically calibrated detail overlap rule."""
import argparse
import csv
from pathlib import Path
import subprocess

import numpy as np

import audit_deepdrid_cohort as source
import audit_deepdrid_detail_overlap as detail
import audit_deepdrid_ranker_overlap as overlap
import evaluate_deepdrid_challenge_b0 as challenge


def prepare_manifest(path, manifest, images):
    with manifest.open(encoding='utf-8', newline='') as stream:
        rows = list(csv.DictReader(stream))
    expected = []
    for row in rows:
        image = (images / row['image_path']).resolve()
        source.check(image.is_relative_to(images) and image.is_file(), 'B0 reference image path differs')
        expected.append({'image_path': image.as_posix(), 'split': row['split']})
    if path.exists():
        with path.open(encoding='utf-8', newline='') as stream:
            source.check(list(csv.DictReader(stream)) == expected, 'Prepared reference image list differs')
    else:
        partial = path.with_suffix('.partial')
        with partial.open('w', encoding='utf-8', newline='') as stream:
            writer = csv.DictWriter(stream, fieldnames=('image_path', 'split'))
            writer.writeheader()
            writer.writerows(expected)
        partial.replace(path)


def compare_shared_archive(new, old):
    with np.load(new, allow_pickle=False) as left, np.load(old, allow_pickle=False) as right:
        old_ids = {name: i for i, name in enumerate(right['images'].tolist())}
        hits = [(i, old_ids[name]) for i, name in enumerate(left['images'].tolist()) if name in old_ids]
        a, b = np.asarray(hits).T
        new_scores, old_scores = left['scores'][a], right['scores'][b]
    return {'shared_images': len(a), 'max_probability_difference': float(np.abs(new_scores - old_scores).max()),
            'changed_top1': int(np.count_nonzero(new_scores.argmax(1) != old_scores.argmax(1)))}


def main(args):
    artifacts, dataset, images = (path.resolve() for path in (args.artifacts, args.dataset, args.original_images))
    runs = artifacts / 'runs'
    initial = runs / 'deepdrid-challenge-b0-selection'
    prior_rank = runs / 'deepdrid-clarity-detail-sensitivity'
    learned = runs / 'deepdrid-learned-clarity-v2'
    out = runs / 'deepdrid-challenge-b0-detail-sensitivity'
    base = runs / 'b0-448-holdout'
    original = overlap.read(initial / 'locked.json')
    prior_result = overlap.read(initial / 'result.json')
    certification = overlap.read(initial / 'cohort-verification.json')
    audit_path = initial / 'b0-overlap-audit.json'
    prior_rank_audit = prior_rank / 'overlap-audit.json'
    manifest = artifacts / 'manifest_reviewed.csv'
    checkpoint = base / 'final-b0.pt'
    source.check(certification['locked_sha256'] == source.digest(initial / 'locked.json') and
                 certification['result_sha256'] == source.digest(initial / 'result.json') and
                 certification['b0_overlap_audit_sha256'] == source.digest(audit_path) and
                 certification['probabilities_sha256'] == source.digest(initial / 'probabilities.npz') and
                 original['prior_screen_sha256'] == source.digest(prior_rank_audit) and
                 original['source_manifest_sha256'] == source.digest(manifest) and
                 original['checkpoint_sha256'] == source.digest(checkpoint) and
                 original['ranker_model_sha256'] == source.digest(learned / 'model.json') and
                 original['features_sha256'] == source.digest(learned / 'challenge-features.json') and
                 original['reference_sha256'] ==
                 source.digest(dataset / overlap.TEST / 'Challenge1_labels.xlsx') and
                 original['runner_sha256'] == source.digest(Path(challenge.__file__)),
                 'Frozen original comparison, model, labels or cohort was changed')
    source.check(subprocess.check_output(['git', '-C', str(dataset), 'rev-parse', 'HEAD'],
                                        text=True).strip() == source.PUBLISHER_COMMIT and
                 not subprocess.check_output(['git', '-C', str(dataset), 'status', '--porcelain',
                                              '--', overlap.TEST], text=True).strip(),
                 'Dataset differs from the publisher revision')
    out.mkdir(exist_ok=True)
    prepared = out / 'reference-input'
    prepared.mkdir(exist_ok=True)
    compared = prepared / 'compared-images.csv'
    prepare_manifest(compared, manifest, images)
    original_audit = overlap.read(audit_path)
    overlap.seal(prepared / 'overlap-audit.json', original_audit)
    calibration = detail.calibration(artifacts)
    lock = out / 'locked.json'
    if args.stage != 'lock':
        source.check(lock.is_file(), 'Lock this sensitivity analysis before screening')
    overlap.seal(lock, {
        **original, 'sensitivity_runner_sha256': source.digest(Path(__file__)), 'posthoc_sensitivity': True,
        'original_certification_sha256': source.digest(initial / 'cohort-verification.json'),
        'b0_overlap_audit_sha256': source.digest(audit_path), 'reference_image_list_sha256': source.digest(compared),
        'detail_runner_sha256': source.digest(Path(detail.__file__)), 'calibration': calibration,
        'exclusions': 'prior ranker detail exclusions and B0 exact or pHash<=8, ORB>=12, calibrated details',
    })
    screen_path = out / 'detail-screen.json'
    if args.stage == 'lock':
        print('Locked challenge B0 detail sensitivity', flush=True)
    elif args.stage == 'audit':
        if not screen_path.exists():
            evidence = detail.audit(dataset, prepared, learned, calibration['threshold'])
            counts = evidence['counts']
            source.check(all(counts.get(f'{split}_{new}', 0) == original_audit['pairs'].get(f'{split}_{old}', 0)
                             for split in ('dev', 'test') for new, old in
                             (('candidates', 'candidates'), ('exact', 'exact'),
                              ('alignment_hits', 'alignment_exclusions'))),
                         'Prior ORB candidate counts were not reproduced')
            overlap.seal(screen_path, evidence)
        found = overlap.read(screen_path)
        print(f'B0 detail screen: {len(found["excluded_patients"])} flagged patients', flush=True)
    else:
        found = overlap.read(screen_path)
        rank_excluded = set(overlap.read(prior_rank_audit)['excluded_patients'])
        excluded = rank_excluded | set(found['excluded_patients'])
        features = overlap.read(learned / 'challenge-features.json')
        hashes = {name: item['sha256'] for name, item in features.items()}
        source.check(found['image_sha256_by_id'] == hashes and found['threshold'] == calibration['threshold'],
                     'Detail screen differs from locked challenge images')
        rows = overlap.image_rows(dataset, overlap.TEST, hashes)
        expected = sorted(row['image'] for row in rows if row['patient'] not in excluded)
        cohort = out / 'cohort-lock.json'
        overlap.seal(cohort, {'locked_sha256': source.digest(lock), 'screen_sha256': source.digest(screen_path),
                             'excluded_patients': sorted(excluded), 'image_ids': expected})
        archive = out / 'probabilities.npz'
        if archive.exists():
            with np.load(archive, allow_pickle=False) as record:
                source.check(record['images'].tolist() == expected and record['lock'].item() == source.digest(cohort),
                             'Frozen scores differ from the detailed cohort')
        challenge.evaluate(dataset, out, rows, overlap.read(learned / 'model.json'), features, excluded,
                           source.digest(cohort), checkpoint, overlap.read(base / 'locked.json')['cv_protocol'])
        replay = compare_shared_archive(archive, initial / 'probabilities.npz')
        overlap.seal(out / 'shared-archive-check.json', {**replay, 'original_eyes': prior_result['eyes'],
                                                         'cohort_lock_sha256': source.digest(cohort)})
        print(f'Compared shared frozen probabilities: {replay}', flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('stage', choices=('lock', 'audit', 'evaluate'))
    for option in ('artifacts', 'dataset', 'original-images'):
        parser.add_argument(f'--{option}', type=Path, required=True)
    main(parser.parse_args())
