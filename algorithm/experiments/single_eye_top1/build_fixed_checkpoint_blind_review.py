"""Build a reviewer-only package for fixed-checkpoint development disagreements."""

import argparse
import csv
import hashlib
from io import BytesIO, StringIO
import json
from pathlib import Path
import secrets
from zipfile import ZipFile

from PIL import Image

from build_mild_review import FIELDS, digest, rows, write_csv


FORM_FIELDS = ('review_id', 'image_path', 'review_label', 'image_quality', 'notes')
INSTRUCTIONS = """眼底原图逐眼复核

请按 review.csv 的 review_id 逐一打开 images/ 下对应的原图。需要时可放大查看。
仅依据当前这只眼的图像记录所见。每张图填一行。

review_label（主要所见，选一项）
正常眼底、年龄相关性黄斑变性、白内障、糖尿病视网膜病变、青光眼、
高血压性视网膜病变、病理性近视、其他、无法判定。

image_quality（选一项）
可判读、受限但可判读、不可判读。

notes（备注）
可记录支持结论的可见征象及位置、并存所见或图像质量问题。
遇到「其他」「无法判定」或判读受限，请简要说明原因。

请保留 review_id 和 image_path 两列。填写完毕后回传填好的 review.csv（UTF-8）。
多人评阅时请分别提交各自的表格。
"""


def select_cases(artifacts):
    run = artifacts / 'runs' / 'b0-fixed-checkpoint-crop-oof'
    receipt = json.loads((run / 'result.json').read_text(encoding='utf-8'))
    manifest = artifacts / 'manifest_reviewed.csv'
    predictions = run / 'predictions.csv'
    crop_audit = artifacts / 'runs' / 'b0-448-retina-crop' / 'crop-audit.json'
    sources = {
        manifest: receipt['evidence']['manifest_sha256'],
        predictions: receipt['outputs']['predictions.csv'],
        crop_audit: receipt['evidence']['crop_audit_sha256'],
    }
    if receipt['split'] != 'dev' or any(digest(path) != sha for path, sha in sources.items()):
        raise ValueError('Development input differs from the fixed-checkpoint receipt')

    development = [row for row in rows(manifest) if row['split'] == 'dev']
    predicted = rows(predictions)
    if (len(development) != 3685 or len({row['image_path'] for row in development}) != 3685
            or len(predicted) != len(development)
            or any(any(row[key] != source[key] for key in FIELDS)
                   for row, source in zip(predicted, development, strict=True))):
        raise ValueError('Archived predictions do not match the frozen development rows')

    selected = [row for row in predicted if row['label'] == 'diabetes'
                and ((row['whole_top1'] == 'normal') != (row['crop_top1'] == 'normal'))]
    added = sum(row['crop_top1'] == 'normal' for row in selected)
    removed = len(selected) - added
    counts = receipt['paired_errors']['diabetes_to_normal']
    if (added, removed) != (28, 20) or (added, removed) != (counts['crop_only'], counts['whole_only']):
        raise ValueError('Unexpected number of development disagreements')
    return selected, added, removed, {p.relative_to(artifacts).as_posix(): h for p, h in sources.items()}


def read_original(path):
    original = path.read_bytes()
    with Image.open(BytesIO(original)) as image:
        if (image.format != 'JPEG' or image.getexif() or not original.endswith(bytes((255, 217)))
                or any(name != 'APP0' or not value.startswith(b'JFIF\0') for name, value in image.applist)
                or set(image.info) - {'jfif', 'jfif_version', 'jfif_unit', 'jfif_density'}):
            raise ValueError(f'Unexpected image metadata: {path}')
        image.load()
        return original, image.size


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ('artifacts', 'images'):
        parser.add_argument(f'--{name}', required=True, type=Path)
    args = parser.parse_args()
    artifacts, images = args.artifacts.resolve(), args.images.resolve()
    selected, added, removed, source_hashes = select_cases(artifacts)
    secrets.SystemRandom().shuffle(selected)
    mapping, originals = [], []
    form = StringIO(newline='')
    writer = csv.DictWriter(form, fieldnames=FORM_FIELDS)
    writer.writeheader()
    for number, row in enumerate(selected, 1):
        original_path = (images / row['image_path']).resolve()
        if not original_path.is_relative_to(images):
            raise ValueError('Source image escapes the dataset')
        original, (width, height) = read_original(original_path)
        review_id = f'ER-{number:03d}'
        filename = f'images/{review_id}.jpg'
        writer.writerow({'review_id': review_id, 'image_path': filename})
        originals.append((filename, original))
        mapping.append({'review_id': review_id, 'source_image_path': row['image_path'],
                        'sha256': hashlib.sha256(original).hexdigest(), 'width': width, 'height': height})

    out = artifacts / 'runs' / 'b0-fixed-checkpoint-crop-oof' / 'blind-review'
    out.mkdir()
    internal = out / 'internal'
    internal.mkdir()
    mapping_path = internal / 'mapping.csv'
    write_csv(mapping_path, tuple(mapping[0]), mapping)
    archive = out / 'eye-review-48.zip'
    with ZipFile(archive, mode='x') as package:
        package.writestr('README.txt', INSTRUCTIONS.encode('utf-8-sig'))
        package.writestr('review.csv', form.getvalue().encode('utf-8-sig'))
        for filename, original in originals:
            package.writestr(filename, original)

    receipt = {
        'status': 'AWAITING_ANNOTATIONS', 'split': 'dev', 'images': len(mapping),
        'patients': len({row['patient_id'] for row in selected}), 'crop_only_normal': added,
        'whole_only_normal': removed, 'sources_sha256': source_hashes,
        'zip_sha256': digest(archive), 'mapping_sha256': digest(mapping_path),
    }
    (internal / 'receipt.json').write_text(json.dumps(receipt, indent=2) + '\n', encoding='utf-8')
    print(f'Prepared {len(mapping)} original images for blind review: {archive}')


if __name__ == '__main__':
    main()
