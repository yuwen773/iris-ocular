"""Exercise frozen B0 and the five dual-view policies on the MFIDDR public examples."""
import argparse
import hashlib
from io import BytesIO
from pathlib import Path, PurePosixPath
from zipfile import ZipFile

import numpy as np
import torch
import torchvision

import audit_deepdrid_cohort as source
import audit_deepdrid_ranker_overlap as storage
import evaluate_deepdrid_view_fusion as fusion
import preflight_mfiddr_sample as sample
import run as baseline
import run_b0_holdout as holdout
import run_b0_resolution as resolution
import train_deepdrid_clarity_ranker as ranker


def smoke_split(archive, root, split, expected, model, device, selection):
    prefix = f'{root}/{split}-examples/'
    paths = {PurePosixPath(name).stem: name for name in archive.namelist()
             if name.startswith(prefix) and name.lower().endswith('.jpg')}
    rows = sample.read_labels(archive, f'{root}/{split}_fourpic_label.csv')
    paired = [row for row in rows if all(view in paths for view in row[-1])]
    kept = [{'patient': row[1][0], 'grade': row[3]} for row in paired]
    source.check(len(paired) == expected['sample_eyes'] and
                 len({row['patient'] for row in kept}) == expected['sample_patients'],
                 'Scored eye pairs do not match the author sample preflight')
    content = [archive.read(paths[view]) for row in paired for view in row[-1][:2]]
    batches = []
    for start in range(0, len(content), 32):
        images = torch.stack([resolution.decode(BytesIO(blob), 448) for blob in content[start:start + 32]])
        batches.append(baseline.predict(model, 'b0', images, torch.arange(len(images)), device))
    scores = np.concatenate(batches)
    source.check(scores.shape == (2 * len(kept), len(baseline.CLASSES)) and np.isfinite(scores).all() and
                 np.all((scores >= 0) & (scores <= 1)) and np.allclose(scores.sum(1), 1, atol=1e-5),
                 'Expected one valid eight-class probability vector per input')
    measurements = np.array([ranker.image_features(blob) for blob in content])
    source.check(np.isfinite(measurements).all(), 'Invalid image-quality measures')
    delta = measurements[1::2] - measurements[::2]
    score = ((delta - selection['mean']) / selection['scale']) @ selection['weight'] + selection['bias']
    left, right = scores[::2], scores[1::2]
    first, second = left.argmax(1), right.argmax(1)
    methods = {'first': first, 'second': second, 'pixels': np.where(delta[:, 0] > 0, second, first),
               'learned': np.where(score > 0, second, first),
               'fusion': (left.astype(np.float64) + right).argmax(1)}
    checked = fusion.compare(kept, methods)
    source.check(all(np.sum(matrix) == len(kept) for matrix in checked['matrices'].values()) and
                 all(np.isfinite(metric['patient_paired_95ci']).all()
                         for contrast in checked['paired'].values() for metric in contrast.values()),
                 'At least one comparison did not cover all eyes or has an invalid interval')
    return {'eyes': checked['eyes'], 'patients': checked['patients'], 'scored_images': len(scores),
            'classes_per_image': scores.shape[1], 'policies': list(checked['matrices']),
            'paired_intervals': sum(map(len, checked['paired'].values())),
            'scores_sha256': hashlib.sha256(scores.tobytes()).hexdigest()}


def main(args):
    runs = args.artifacts.resolve() / 'runs'
    input_path = runs / 'independent-validation-preflight' / 'mfiddr-public-sample.json'
    preflight = storage.read(input_path)
    archive_sha = source.digest(args.archive)
    source.check(preflight['author_revision'] == sample.REVISION and preflight['archive_sha256'] == archive_sha and
                 preflight['runner_sha256'] == source.digest(Path(sample.__file__)) and
                 preflight['scope'] == 'PUBLIC_SAMPLE_ONLY', 'MFIDDR sample does not match its preflight')
    trained = runs / 'b0-448-holdout'
    checkpoint = trained / 'final-b0.pt'
    rank_path = runs / 'deepdrid-learned-clarity-v2' / 'model.json'
    prior_path = runs / 'deepdrid-challenge-b0-detail-sensitivity' / 'locked.json'
    prior = storage.read(prior_path)
    helpers = {Path(module.__file__).name: source.digest(Path(module.__file__))
               for module in (baseline, resolution, holdout)}
    checkpoint_sha, ranker_sha = source.digest(checkpoint), source.digest(rank_path)
    train = storage.read(trained / 'train.json')
    source.check(checkpoint_sha == train['checkpoint_sha256'] == prior['checkpoint_sha256'] and
                 train['lock_sha256'] == source.digest(trained / 'locked.json') ==
                 prior['b0_training_lock_sha256'] and helpers == prior['predict_helper_sha256'] and
                 ranker_sha == prior['ranker_model_sha256'], 'B0 inference or ranker provenance differs')

    out = runs / 'mfiddr-public-b0-smoke'
    out.mkdir(exist_ok=True)
    with holdout.exclusive_run(out / '.run.lock'):
        lock = out / 'locked.json'
        if args.stage == 'evaluate':
            source.check(lock.is_file(), 'Lock the smoke run before evaluation')
        storage.seal(lock, {
            'scope': 'PUBLIC_SAMPLE_SMOKE_ONLY', 'complete_dataset_evaluation': 'NOT_RUN',
            'author_revision': sample.REVISION, 'archive_sha256': archive_sha,
            'sample_preflight_sha256': source.digest(input_path), 'prior_b0_lock_sha256': source.digest(prior_path),
            'checkpoint_sha256': checkpoint_sha, 'ranker_model_sha256': ranker_sha,
            'predict_helper_sha256': helpers, 'runner_sha256': source.digest(Path(__file__)),
            'quality_helper_sha256': source.digest(Path(ranker.__file__)),
            'sharpness_helper_sha256': source.digest(Path(ranker.fixed.__file__)),
            'comparison_helper_sha256': source.digest(Path(fusion.__file__)),
            'comparison_metrics_sha256': source.digest(Path(fusion.challenge.__file__)),
            'views': ['id1', 'id2'], 'resize': [448, 448],
        })
        if args.stage == 'lock':
            print('MFIDDR public sample smoke run locked', flush=True)
            return
        source.check(torch.cuda.is_available(), 'CUDA is required for the frozen B0 smoke run')
        device = torch.device('cuda')
        model, selection = holdout.restore(checkpoint, device), storage.read(rank_path)
        with ZipFile(args.archive) as archive:
            root = f'MFIDDR-{sample.REVISION}/sample'
            splits = {split: smoke_split(archive, root, split, preflight['splits'][split], model, device, selection)
                      for split in ('train', 'test')}
        source.check(source.digest(checkpoint) == checkpoint_sha and source.digest(args.archive) == archive_sha,
                     'Input changed during inference')
        storage.seal(out / 'result.json', {
            'locked_sha256': source.digest(lock), 'scope': 'PUBLIC_SAMPLE_SMOKE_ONLY',
            'complete_dataset_evaluation': 'NOT_RUN',
            'runtime': {'torch': str(torch.__version__), 'torchvision': str(torchvision.__version__),
                        'cuda': torch.version.cuda, 'gpu': torch.cuda.get_device_name()},
            'splits': splits,
        })
        print('Public example inference and comparison completed; full evaluation NOT_RUN', flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('stage', choices=('lock', 'evaluate'))
    for option in ('artifacts', 'archive'):
        parser.add_argument(f'--{option}', type=Path, required=True)
    main(parser.parse_args())
