"""Cover development misses that persist across all four archived input conditions."""

import argparse
import csv
import hashlib
from io import StringIO
import json
from pathlib import Path
import secrets
from zipfile import ZipFile

from build_fixed_checkpoint_blind_review import FORM_FIELDS, INSTRUCTIONS, read_original
from build_mild_review import FIELDS, digest, rows, write_csv


PREDICTIONS = ('whole_whole_top1', 'whole_crop_top1', 'crop_whole_top1', 'crop_crop_top1')


def read_json(path):
    return json.loads(path.read_text(encoding='utf-8'))


def cases(artifacts):
    runs = artifacts / 'runs'
    audit = runs / 'b0-crop-checkpoint-whole-oof' / 'persistent-miss-audit'
    stats = read_json(audit / 'result.json')
    reverse = read_json(audit.parent / 'result.json')
    source = audit / 'development-dr-images.csv'
    manifest = artifacts / 'manifest_reviewed.csv'
    hashes = {source: stats['per_image_sha256'], manifest: reverse['evidence']['manifest_sha256']}
    if stats['split'] != 'dev' or reverse['split'] != 'dev' or any(digest(p) != h for p, h in hashes.items()):
        raise ValueError('Development analysis differs from its receipt')
    reference = {r['image_path']: r for r in rows(manifest) if r['split'] == 'dev' and r['label'] == 'diabetes'}
    with source.open(encoding='utf-8-sig', newline='') as stream:
        data = list(csv.DictReader(stream))
    if (len(data) != len(reference) or {r['image_path'] for r in data} != reference.keys()
            or any(any(r[k] != reference[r['image_path']][k] for k in FIELDS) for r in data)):
        raise ValueError('Analysis rows differ from the frozen diabetes candidate set')
    target = {r['image_path']: r for r in data if all(r[k] == 'normal' for k in PREDICTIONS)}
    if len(target) != stats['persistent_both_normal_across_four'] or len(target) != 97:
        raise ValueError('Unexpected persistent case count')
    return target, hashes


def existing_ids(runs, target, hashes):
    prior = runs / 'mild-keyword-review'
    map_path = prior / 'internal' / 'mapping.csv'
    receipt = read_json(prior / 'internal' / 'receipt.json')
    hashes[map_path] = receipt['mapping_sha256']
    mismatch = runs / 'b0-fixed-checkpoint-crop-oof' / 'blind-review' / 'internal'
    hashes[mismatch / 'mapping.csv'] = read_json(mismatch / 'receipt.json')['mapping_sha256']
    if any(digest(path) != hashes[path] for path in (map_path, mismatch / 'mapping.csv')):
        raise ValueError('Existing blind review mapping differs from its receipt')
    if target.keys() & {r['source_image_path'] for r in rows(mismatch / 'mapping.csv')}:
        raise ValueError('Persistent and disagreement case sets overlap')

    mapping = [r for r in rows(map_path) if r['image_path'] in target]
    prior_form = {r['review_id']: r for r in rows(prior / 'review' / 'review.csv')}
    if len(mapping) != 59 or len({r['review_id'] for r in mapping}) != len(mapping):
        raise ValueError('Unexpected existing review coverage')
    for r in mapping:
        review_id = r['review_id']
        image = prior / 'review' / 'images' / f'{review_id}.jpg'
        if (any(r[k] != target[r['image_path']][k] for k in FIELDS)
                or prior_form[review_id]['image_path'] != f'images/{image.name}'
                or digest(image) != r['image_sha256']):
            raise ValueError('Existing review image or identifier changed')
    return [{'packet': 'mild-keyword-review', 'review_id': r['review_id'],
             'source_image_path': r['image_path'], 'image_sha256': r['image_sha256']} for r in mapping]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--artifacts', type=Path, required=True)
    parser.add_argument('--images', type=Path, required=True)
    args = parser.parse_args()
    artifacts, images = args.artifacts.resolve(), args.images.resolve()
    target, hashes = cases(artifacts)
    mapping = existing_ids(artifacts / 'runs', target, hashes)
    reused = len(mapping)
    remaining = sorted(target.keys() - {r['source_image_path'] for r in mapping})
    secrets.SystemRandom().shuffle(remaining)
    form = StringIO(newline='')
    writer = csv.DictWriter(form, fieldnames=FORM_FIELDS)
    writer.writeheader()
    payload = []
    for number, key in enumerate(remaining, 1):
        path = (images / key).resolve()
        if not path.is_relative_to(images):
            raise ValueError('Source image escapes the dataset')
        original, _ = read_original(path)
        review_id = f'ES-{number:03d}'
        filename = f'images/{review_id}.jpg'
        writer.writerow({'review_id': review_id, 'image_path': filename})
        payload.append((filename, original))
        mapping.append({'packet': 'eye-review-supplement', 'review_id': review_id,
                        'source_image_path': key, 'image_sha256': hashlib.sha256(original).hexdigest()})

    out = artifacts / 'runs' / 'b0-crop-checkpoint-whole-oof' / 'persistent-miss-audit' / 'blind-review'
    out.mkdir()
    internal = out / 'internal'
    internal.mkdir()
    route_path = internal / 'routing.csv'
    write_csv(route_path, tuple(mapping[0]), mapping)
    archive = out / 'eye-review-supplement.zip'
    with ZipFile(archive, 'x') as package:
        package.writestr('README.txt', INSTRUCTIONS.encode('utf-8-sig'))
        package.writestr('review.csv', form.getvalue().encode('utf-8-sig'))
        for filename, original in payload:
            package.writestr(filename, original)
    receipt = {'status': 'AWAITING_ANNOTATIONS', 'split': 'dev', 'target_images': len(target),
               'existing_ids': reused, 'new_images': len(remaining), 'routing_sha256': digest(route_path),
               'zip_sha256': digest(archive),
               'source_sha256': {p.relative_to(artifacts).as_posix(): h for p, h in hashes.items()}}
    (internal / 'receipt.json').write_text(json.dumps(receipt, indent=2) + '\n', encoding='utf-8')
    print(f'Prepared {len(remaining)} supplemental images and retained {reused} existing review IDs')


if __name__ == '__main__':
    main()
