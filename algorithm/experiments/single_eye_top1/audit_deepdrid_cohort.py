"""Validate DeepDRiD metadata and screen its images against the original dataset."""
import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
import csv
import hashlib
import json
from pathlib import Path
import re
import subprocess

import numpy as np


PUBLISHER_COMMIT = '56d8af71319803150d0e7b90533e0918c7bf85ee'
STUDY_DIR = 'regular_fundus_images/regular-fundus-validation'


def check(condition, message):
    if not condition:
        raise ValueError(message)


def digest(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def publisher_rows(dataset):
    selected = dataset / STUDY_DIR
    labels = selected / 'regular-fundus-validation.csv'
    pinned = subprocess.check_output(['git', '-C', str(dataset), 'rev-parse', 'HEAD'], text=True).strip()
    status = subprocess.check_output(['git', '-C', str(dataset), 'status', '--porcelain', '--', STUDY_DIR],
                                     text=True).strip()
    check(pinned == PUBLISHER_COMMIT and not status and labels.is_file(),
                     'Dataset is not the unchanged publisher commit')
    with labels.open(encoding='utf-8-sig', newline='') as stream:
        data = list(csv.DictReader(stream))
    paths = list((selected / 'Images').rglob('*.jpg'))
    indexed = {path.stem: path for path in paths}
    check(len(data) == len(paths) == len(indexed) == 400 and
                     set(indexed) == {r['image_id'] for r in data}, 'Publisher image list mismatch')
    rows = []
    for entry in data:
        identity = entry['image_id']
        match = re.fullmatch(r'(\d+)_([lr])([12])', identity)
        check(match is not None and match[1] == entry['patient_id'], 'Invalid eye ID')
        eye = {'l': 'left', 'r': 'right'}[match[2]]
        other_eye = 'right' if eye == 'left' else 'left'
        check(not entry[f'{other_eye}_eye_DR_Level'], 'Unexpected reference for the other eye')
        grade = int(entry[f'{eye}_eye_DR_Level'])
        quality = int(entry['Overall quality'])
        check(grade in range(-1, 5) and quality in (0, 1) and (grade >= 0 or quality == 0),
                         'Invalid grade or quality')
        rows.append({'image': identity, 'path': indexed[identity].relative_to(dataset).as_posix(),
                     'patient': entry['patient_id'], 'eye': eye, 'grade': grade, 'quality': quality})
    check(len({r['patient'] for r in rows}) == 100, 'Unexpected publisher patient count')
    return rows, labels


def audit_inputs(rows, data, original, manifest):
    import cv2
    from audit_duplicates import alignment, fingerprints

    with manifest.open(encoding='utf-8', newline='') as stream:
        internal = list(csv.DictReader(stream))
    internal_paths = [(original / row['image_path']).resolve() for row in internal]
    publisher_paths = [(data / row['path']).resolve() for row in rows]
    check(all(path.is_relative_to(original) and path.is_file() for path in internal_paths) and
                     all(path.is_relative_to(data) and path.is_file() for path in publisher_paths),
                     'Images must be within their respective roots')
    cv2.setNumThreads(1)
    with ThreadPoolExecutor(max_workers=4) as pool:
        originals = list(pool.map(fingerprints, internal_paths))
        new = list(pool.map(fingerprints, publisher_paths))
    old_sha = np.asarray([digest for digest, _ in originals])
    old_signatures = np.asarray([values for _, values in originals], dtype=np.uint64)
    lookup = np.array([value.bit_count() for value in range(256)], dtype=np.uint8)
    candidates, exclusions = Counter(), set()
    for row, path, (image_digest, signatures) in zip(rows, publisher_paths, new, strict=True):
        delta = np.bitwise_xor(old_signatures[:, :, None], np.asarray(signatures, dtype=np.uint64))
        distance = lookup[delta.view(np.uint8).reshape(len(old_sha), 4, 4, 8)].sum(-1).min((1, 2))
        exact = old_sha == image_digest
        for index in np.flatnonzero(exact | (distance <= 8)):
            split = internal[index]['split']
            candidates[f'{split}_candidates'] += 1
            if exact[index]:
                candidates[f'{split}_exact'] += 1
                exclusions.add(row['patient'])
            elif alignment(internal_paths[index], path)[0] >= 12:
                candidates[f'{split}_alignment_exclusions'] += 1
                exclusions.add(row['patient'])
    return {'manifest_sha256': digest(manifest), 'internal_images': len(internal),
            'audit_runner_sha256': digest(Path(__file__)),
            'fingerprint_helper_sha256': digest(Path(fingerprints.__code__.co_filename)),
            'opencv_version': cv2.__version__,
            'near_duplicate_hamming_limit': 8, 'minimum_alignment_inliers': 12,
            'pairs': dict(candidates), 'excluded_patients': sorted(exclusions),
            'image_sha256_by_id': {row['image']: image_digest for row, (image_digest, _) in zip(rows, new, strict=True)}}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    for option in ('dataset', 'original-images', 'manifest', 'out'):
        parser.add_argument(f'--{option}', type=Path, required=True)
    args = parser.parse_args()
    dataset, original, manifest, out = (p.resolve() for p in
                                         (args.dataset, args.original_images, args.manifest, args.out))
    check(not out.exists(), 'Overlap audit already exists')
    rows, _ = publisher_rows(dataset)
    result = audit_inputs(rows, dataset, original, manifest)
    out.parent.mkdir(parents=True, exist_ok=True)
    partial = out.with_suffix('.partial')
    partial.write_text(json.dumps(result, indent=2) + '\n', encoding='utf-8')
    partial.replace(out)
    print(f"Overlap audit complete: {result['pairs']}; excluded patients: {len(result['excluded_patients'])}",
          flush=True)
