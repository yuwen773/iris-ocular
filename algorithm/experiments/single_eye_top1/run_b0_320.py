"""Run the 320-pixel B0 development-only experiment with frozen comparator receipts."""
import argparse
from pathlib import Path

import evaluate_b0_oof as evaluation
import run as baseline
import run_b0_resolution as resolution
from run_b0_holdout import exclusive_run, write_once


def main(args):
    args.artifacts = args.artifacts.resolve()
    args.images = args.images.resolve()
    runs = args.artifacts / 'runs'
    args.out = runs / 'b0-320'
    args.size, args.batch_size = 320, None
    dev, folds, inputs = evaluation.development(args.artifacts)
    comparator_receipts = {}
    for size in ('224', '448'):
        root = runs / evaluation.SOURCES[size]
        comparator_receipts[size] = {
            name: baseline.digest(root / name)
            for name in ('protocol.json', 'cv.json', 'cv-b0.csv')
        }
    lock = {
        **inputs, 'split': 'dev', 'input_size': args.size, 'seed': baseline.SEED,
        'classes': list(baseline.CLASSES), 'development_images': len(dev),
        'training_config': list(baseline.CONFIG['b0']), 'comparator_sha256': comparator_receipts,
        'launcher_sha256': baseline.digest(Path(__file__)),
        'training_runner_sha256': baseline.digest(Path(baseline.__file__)),
        'resolution_runner_sha256': baseline.digest(Path(resolution.__file__)),
        'evaluation_runner_sha256': baseline.digest(Path(evaluation.__file__)),
        'initialization_sha256': baseline.digest(args.artifacts / 'pretrained' / baseline.B0_WEIGHT_FILE),
        'image_root': str(args.images),
    }
    args.out.mkdir(exist_ok=True)
    with exclusive_run(args.out / '.run.lock'):
        write_once(args.out / 'locked.json', lock)
        reference = evaluation.cv.read_json(runs / evaluation.SOURCES['224'] / 'protocol.json')
        if not (args.out / 'cv.json').exists():
            for stage in ('smoke', 'cv'):
                args.stage = stage
                resolution.main(args)
                print(f'320 {stage} finished', flush=True)
        _, receipt = evaluation.read_oof(args.out, dev, folds, '320', inputs, reference)
        write_once(args.out / 'verified.json', {
            'locked_sha256': baseline.digest(args.out / 'locked.json'), **receipt,
        })
        print('320 development CV artifacts verified', flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    for option in ('artifacts', 'images'):
        parser.add_argument(f'--{option}', type=Path, required=True)
    main(parser.parse_args())
