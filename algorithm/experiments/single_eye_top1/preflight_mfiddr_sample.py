"""Check the author-published MFIDDR example images and CSV eye pairing."""
import argparse
from collections import Counter
import csv
import hashlib
from io import BytesIO, TextIOWrapper
from pathlib import Path, PurePosixPath
import re
from zipfile import ZipFile

from PIL import Image

from audit_deepdrid_cohort import check, digest
from audit_deepdrid_ranker_overlap import seal
from run_b0_holdout import exclusive_run


REVISION = '801aba2db3daf084345833886a2d036207d5ce6f'
COLUMNS = ('id', 'level', 'id1', 'id2', 'id3', 'id4')


def read_labels(archive, name):
    with archive.open(name) as raw, TextIOWrapper(raw, encoding='utf-8-sig', newline='') as text:
        csv_rows = csv.DictReader(text)
        check(set(COLUMNS) <= set(csv_rows.fieldnames or ()), 'MFIDDR metadata columns differ')
        rows = []
        for row in csv_rows:
            match = re.fullmatch(r'(\d+)_(\d+)_(left|right)', row['id'])
            check(match is not None and row['level'] in ('0', '1', '2', '3', '4'),
                  'Invalid MFIDDR eye or reference grade')
            views = tuple(row[column] for column in COLUMNS[2:])
            starts = (1,) if match[3] == 'right' else (1, 5)
            check(any(views == tuple(f'{row["id"]}_{n:02}' for n in range(start, start + 4))
                      for start in starts), 'MFIDDR view columns do not identify four fields of the same eye')
            rows.append((row['id'], (match[1], match[2]), match[3], int(row['level']), views))
    check(bool(rows) and len({row[0] for row in rows}) == len(rows), 'Missing or duplicate MFIDDR eye rows')
    return rows


def summarize_split(archive, root, split, rows):
    prefix = f'{root}/{split}-examples/'
    names = [name for name in archive.namelist() if name.startswith(prefix) and name.lower().endswith('.jpg')]
    paths = {PurePosixPath(name).stem: name for name in names}
    check(bool(paths) and len(paths) == len(names), 'Missing or duplicate MFIDDR sample images')
    available = set(paths)
    linked = []
    for row in rows:
        count = sum(name in available for name in row[-1])
        check(count in (0, 4), 'An MFIDDR public example has an incomplete eye')
        if count:
            linked.append(row)
    check(set(paths) == {name for row in linked for name in row[-1]}, 'Sample image has no matching label row')

    hashes, dimensions = set(), Counter()
    for name in paths.values():
        content = archive.read(name)
        hashes.add(hashlib.sha256(content).hexdigest())
        with Image.open(BytesIO(content)) as image:
            check(image.format == 'JPEG', 'MFIDDR example is not a JPEG')
            dimensions[f'{image.width}x{image.height}'] += 1
            image.load()
    check(len(hashes) == len(names), 'Identical MFIDDR sample image bytes occur more than once in one split')
    return {
        'label_rows': len(rows), 'label_patients': len({row[1][0] for row in rows}),
        'sample_patients': len({row[1][0] for row in linked}), 'sample_eyes': len(linked),
        'sample_images': len(names), 'sample_grades': dict(Counter(str(row[3]) for row in linked)),
        'image_dimensions': dict(dimensions),
        'left_eyes_numbered_01_to_04': sum(row[2] == 'left' and row[-1][0].endswith('_01') for row in rows),
    }, hashes


def main(args):
    output, root = args.output.resolve(), f'MFIDDR-{REVISION}/sample'
    with ZipFile(args.archive) as archive:
        label_paths = {split: f'{root}/{split}_fourpic_label.csv' for split in ('train', 'test')}
        rows = {split: read_labels(archive, name) for split, name in label_paths.items()}
        for key in (0, 1):
            check(not {row[1][key] for row in rows['train']} & {row[1][key] for row in rows['test']},
                  'MFIDDR training and test labels share patient identifiers')
        split_data = {split: summarize_split(archive, root, split, split_rows) for split, split_rows in rows.items()}
        check(not split_data['train'][1] & split_data['test'][1],
              'Public MFIDDR samples share exact image bytes across the author splits')
        result = {
            'author_revision': REVISION, 'archive_sha256': digest(args.archive),
            'runner_sha256': digest(Path(__file__)),
            'labels_sha256': {split: hashlib.sha256(archive.read(name)).hexdigest()
                              for split, name in label_paths.items()},
            'scope': 'PUBLIC_SAMPLE_ONLY', 'complete_dataset_evaluation': 'NOT_RUN',
            'splits': {split: value[0] for split, value in split_data.items()},
        }
    output.parent.mkdir(parents=True, exist_ok=True)
    with exclusive_run(output.with_suffix('.lock')):
        seal(output, result)
    print('Author example data and label pairing reproduced; full evaluation NOT_RUN', flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--archive', required=True, type=Path)
    parser.add_argument('--output', required=True, type=Path)
    main(parser.parse_args())
