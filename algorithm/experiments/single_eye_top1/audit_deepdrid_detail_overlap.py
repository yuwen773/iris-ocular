"""Recheck ORB screen hits using a detail threshold calibrated on prior reviewed images."""
import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
import csv
from pathlib import Path
import subprocess

import numpy as np

import audit_deepdrid_cohort as source
import audit_deepdrid_ranker_overlap as overlap


def calibration(artifacts):
    review_path = artifacts / 'duplicate_review.json'
    index_path = artifacts / 'duplicate_review_index.json'
    detail_path = artifacts / 'duplicate_detail.json'
    reviewed, selected, full = map(overlap.read, (review_path, index_path, detail_path))

    def key(row):
        return tuple(sorted((row['first'], row['second'])))

    originals = {key(row): row for row in full}
    confirmed = {key(row) for row in reviewed['confirmed']}
    source.check(reviewed['status'] == 'PASS' and source.digest(detail_path) == reviewed['detail_sha256'] and
                 len(selected) == reviewed['reviewed_pairs'] and confirmed <= {key(row) for row in selected} and
                 all(originals[key(row)] == row for row in selected), 'Historical review references changed')
    positives = [row['detail_correlation'] for row in selected if key(row) in confirmed]
    others = [row['detail_correlation'] for row in selected if key(row) not in confirmed]
    source.check(positives and others and max(others) < min(positives), 'No historical separation for calibration')
    return {'threshold': (max(others) + min(positives)) / 2, 'confirmed_count': len(positives),
            'other_reviewed_count': len(others), 'minimum_confirmed': min(positives), 'maximum_other': max(others),
            'input_sha256': {path.name: source.digest(path) for path in (review_path, index_path, detail_path)}}


def audit(dataset, prior, ranker, threshold):
    import cv2
    from audit_duplicates import aligned_detail_correlation, alignment, fingerprints

    with (prior / 'compared-images.csv').open(encoding='utf-8', newline='') as stream:
        reference = list(csv.DictReader(stream))
    check_hashes = overlap.read(prior / 'overlap-audit.json')['image_sha256_by_id']
    challenge_archive = overlap.read(ranker / 'challenge-features.json')
    challenge = overlap.image_rows(dataset, overlap.TEST, {name: row['sha256']
                                                           for name, row in challenge_archive.items()})
    prior_images = [dataset / row['image_path'] for row in reference]
    current_images = [dataset / row['path'] for row in challenge]
    cv2.setNumThreads(1)
    lookup = np.array([value.bit_count() for value in range(256)], dtype=np.uint8)
    with ThreadPoolExecutor(max_workers=4) as pool:
        known = list(pool.map(fingerprints, prior_images))
        current = list(pool.map(fingerprints, current_images))
        old_sha = np.asarray([digest for digest, _ in known])
        signatures = np.asarray([values for _, values in known], dtype=np.uint64)
        source.check({row['image']: digest for row, (digest, _) in zip(challenge, current, strict=True)}
                     == check_hashes, 'Challenge content no longer matches screened images')

        def examine(args):
            row, path, (digest, values) = args
            distance = np.bitwise_xor(signatures[:, :, None], np.asarray(values, dtype=np.uint64))
            distance = lookup[distance.view(np.uint8).reshape(len(known), 4, 4, 8)].sum(-1).min((1, 2))
            exact = old_sha == digest
            counts, hits = Counter(), []
            for i in np.flatnonzero(exact | (distance <= 8)):
                split = reference[i]['split']
                counts[f'{split}_candidates'] += 1
                if exact[i]:
                    counts[f'{split}_exact'] += 1
                    hits.append({'patient': row['patient'], 'exact': True, 'reference_split': split})
                    continue
                inliers = alignment(prior_images[i], path)[0]
                if inliers < 12:
                    continue
                counts[f'{split}_alignment_hits'] += 1
                detail = aligned_detail_correlation(prior_images[i], path)
                if detail >= threshold:
                    counts[f'{split}_detail_hits'] += 1
                    hits.append({'patient': row['patient'], 'image': row['image'],
                                 'reference_image': Path(reference[i]['image_path']).stem,
                                 'inliers': inliers, 'correlation': detail, 'reference_split': split})
            return counts, hits

        counts, hits = Counter(), []
        for contribution, collisions in pool.map(examine, zip(challenge, current_images, current, strict=True)):
            counts.update(contribution)
            hits.extend(collisions)
    return {'opencv_version': cv2.__version__, 'counts': dict(counts), 'flagged_pairs': hits,
            'excluded_patients': sorted({hit['patient'] for hit in hits}),
            'image_sha256_by_id': check_hashes, 'threshold': threshold}


def main(args):
    data, artifacts = args.dataset.resolve(), args.artifacts.resolve()
    runs = artifacts / 'runs'
    prior = runs / 'deepdrid-clarity-near-duplicate'
    ranker = runs / 'deepdrid-learned-clarity-v2'
    out = runs / 'deepdrid-clarity-detail-sensitivity'
    revision = subprocess.check_output(['git', '-C', str(data), 'rev-parse', 'HEAD'], text=True).strip()
    changed = subprocess.check_output(['git', '-C', str(data), 'status', '--porcelain', '--',
                                       overlap.TRAIN, overlap.TEST, source.STUDY_DIR], text=True).strip()
    source.check(revision == source.PUBLISHER_COMMIT and not changed, 'Publisher revision changed')
    baseline = overlap.read(prior / 'locked.json')
    preceding = overlap.read(prior / 'result.json')
    prior_screen, manifest = (prior / name for name in ('overlap-audit.json', 'compared-images.csv'))
    source.check(preceding['locked_sha256'] == source.digest(prior / 'locked.json') and
                 preceding['screen_sha256'] == source.digest(prior_screen) and
                 overlap.read(prior_screen)['manifest_sha256'] == source.digest(manifest) and
                 all(source.digest(ranker / name) == digest for name, digest in baseline['source_hashes'].items()) and
                 source.digest(data / overlap.TEST / 'Challenge2_labels.xlsx') ==
                 overlap.read(ranker / 'locked.json')['source_label_sha256']['challenge'],
                 'Existing screen, labels, or model bytes changed')
    inputs = calibration(artifacts)
    out.mkdir(exist_ok=True)
    lock_path = out / 'locked.json'
    if args.stage != 'lock':
        source.check(lock_path.is_file(), 'Lock the follow-up before running it')
    overlap.seal(lock_path, {
        'publisher_commit': revision, 'calibration': inputs, 'sensitivity_only': True,
        'runner_sha256': source.digest(Path(__file__)),
        'prior_lock_sha256': source.digest(prior / 'locked.json'), 'prior_screen_sha256': source.digest(prior_screen),
        'reference_manifest_sha256': source.digest(manifest),
        'ranker_result_sha256': source.digest(ranker / 'result.json'),
        'detail_helper_sha256': source.digest(Path(__file__).with_name('audit_duplicates.py')),
        'replay_helper_sha256': source.digest(Path(overlap.__file__)),
        'rule': 'exact SHA or Hamming<=8, ORB>=12, and aligned detail correlation at historical midpoint',
    })
    audit_path = out / 'overlap-audit.json'
    if args.stage == 'audit':
        if not audit_path.exists():
            overlap.seal(audit_path, audit(data, prior, ranker, inputs['threshold']))
        screened = overlap.read(audit_path)
        print(f"Detail screen: {screened['counts']}; excluded patients={len(screened['excluded_patients'])}", flush=True)
    elif args.stage == 'replay':
        screened = overlap.read(audit_path)
        source.check(screened['threshold'] == inputs['threshold'] and
                     screened['image_sha256_by_id'] == overlap.read(prior_screen)['image_sha256_by_id'],
                     'Screen cannot be replayed with this calibration')
        overlap.replay(data, out, ranker, screened, source.digest(lock_path))
    else:
        print(f"Locked historical detail threshold {inputs['threshold']:.6f}", flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('stage', choices=('lock', 'audit', 'replay'))
    for option in ('artifacts', 'dataset'):
        parser.add_argument(f'--{option}', type=Path, required=True)
    main(parser.parse_args())
