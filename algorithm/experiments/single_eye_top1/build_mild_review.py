"""Create a blinded review packet from the archived development OOF predictions."""
import argparse
import csv
import hashlib
import json
from pathlib import Path
import re
import shutil


SEED = 42
MILD = 'mild nonproliferative retinopathy'
MODERATE = 'moderate non proliferative retinopathy'
FIELDS = ('patient_id', 'eye', 'image_path', 'label', 'split', 'source_keywords')


def digest(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def rows(path):
    with path.open(encoding='utf-8', newline='') as stream:
        return list(csv.DictReader(stream))


def write_csv(path, fields, records):
    with path.open('w', encoding='utf-8', newline='') as stream:
        writer = csv.DictWriter(stream, fieldnames=fields)
        writer.writeheader()
        writer.writerows(records)


def rank(row, purpose):
    return hashlib.sha256(f"{SEED}|{purpose}|{row['image_path']}".encode()).digest()


def terms(row):
    return {term.strip().casefold() for term in re.split(r'[,;\uff0c\uff1b]', row['source_keywords'])
            if term.strip()}


def select_control(development, pool, used):
    selected = []
    for row in sorted(development, key=lambda row: rank(row, pool)):
        patient = row['patient_id']
        if patient not in used:
            selected.append((row, pool))
            used.add(patient)
            if len(selected) == 10:
                return selected
    raise ValueError(f'Only {len(selected)} distinct patients available for {pool}')


def main(args):
    artifacts, images, out = (path.resolve() for path in (args.artifacts, args.images, args.out))
    manifest_path = artifacts / 'manifest_reviewed.csv'
    root_448 = artifacts / 'runs/b0-448'
    protocol = json.loads((root_448 / 'protocol.json').read_text(encoding='utf-8'))
    comparison = json.loads((root_448 / 'comparison.json').read_text(encoding='utf-8'))
    manifest_hash = digest(manifest_path)
    if manifest_hash != protocol['manifest_sha256']:
        raise ValueError('Development manifest differs from the 448 protocol')
    dev = [row for row in rows(manifest_path) if row['split'] == 'dev']
    reference = {row['image_path']: tuple(row[field] for field in FIELDS) for row in dev}
    if len(dev) != 3685 or len(reference) != len(dev):
        raise ValueError('Unexpected development rows')
    sources = {'224': artifacts / 'runs/first-comparison/cv-b0.csv', '448': root_448 / 'cv-b0.csv'}
    predictions = {}
    for size, path in sources.items():
        data = rows(path)
        indexed = {row['image_path']: tuple(row[field] for field in FIELDS) for row in data}
        if digest(path) != comparison['prediction_sha256'][size] or len(data) != len(reference) or indexed != reference:
            raise ValueError(f'{size} OOF predictions differ from the archived development rows')
        predictions[size] = {row['image_path']: row['prediction'] for row in data}

    mild = [row for row in dev if row['label'] == 'diabetes' and terms(row) == {MILD}]
    moderate = [row for row in dev if row['label'] == 'diabetes' and terms(row) == {MODERATE}]
    normal = [row for row in dev if row['label'] == 'normal']
    if len(mild) != 102 or len(moderate) != 215:
        raise ValueError('Development keyword strata differ from the archived supports')
    used = {row['patient_id'] for row in mild}
    selected = [(row, 'mild_all') for row in mild]
    for pool, cohort, predicate in (
        ('moderate_normal_prediction', moderate, lambda pair: 'normal' in pair),
        ('moderate_diabetes_prediction', moderate, lambda pair: 'normal' not in pair and 'diabetes' in pair),
        ('normal_diabetes_prediction', normal, lambda pair: 'diabetes' in pair),
        ('normal_both_normal', normal, lambda pair: pair == ('normal', 'normal')),
    ):
        selected.extend(select_control(
            [row for row in cohort if predicate(tuple(predictions[size][row['image_path']]
                                                       for size in ('224', '448')))],
            pool, used))

    paths = {row['image_path']: (images / row['image_path']).resolve() for row, _ in selected}
    if len(paths) != len(selected) or any(not path.is_relative_to(images) or not path.is_file()
                                          for path in paths.values()):
        raise ValueError('Invalid source images in the review selection')
    blind = out / 'review'
    images_out = blind / 'images'
    provenance = out / 'internal'
    out.mkdir(parents=True)
    images_out.mkdir(parents=True)
    provenance.mkdir()
    forms, mapping = [], []
    for number, (row, pool) in enumerate(sorted(selected, key=lambda item: rank(item[0], 'review_order')), 1):
        review_id = f'R{number:03d}'
        image = paths[row['image_path']]
        review_path = images_out / (review_id + image.suffix.lower())
        shutil.copyfile(image, review_path)
        forms.append(dict(review_id=review_id, image_path=review_path.relative_to(blind).as_posix(),
                          review_label='', image_quality='', notes=''))
        mapping.append({**row, 'review_id': review_id, 'cohort': pool,
                        'prediction_224': predictions['224'][row['image_path']],
                        'prediction_448': predictions['448'][row['image_path']],
                        'image_sha256': digest(review_path)})
    form_path, mapping_path = blind / 'review.csv', provenance / 'mapping.csv'
    write_csv(form_path, tuple(forms[0]), forms)
    write_csv(mapping_path, tuple(mapping[0]), mapping)
    receipt = {
        'split': 'dev', 'seed': SEED, 'development_images': len(dev),
        'manifest_sha256': manifest_hash, 'prediction_sha256': comparison['prediction_sha256'],
        'review_images': len(forms), 'mild_images': len(mild), 'mild_patients': len({r['patient_id'] for r in mild}),
        'form_sha256': digest(form_path), 'mapping_sha256': digest(mapping_path),
    }
    (provenance / 'receipt.json').write_text(json.dumps(receipt, indent=2) + '\n', encoding='utf-8')
    print(f'Created a blinded packet of {len(forms)} development images')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    for option in ('artifacts', 'images', 'out'):
        parser.add_argument(f'--{option}', type=Path, required=True)
    main(parser.parse_args())
