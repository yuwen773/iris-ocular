"""Measure matched inference latency on development images with their OOF checkpoints."""
import argparse
from collections import defaultdict
import hashlib
from io import BytesIO
from pathlib import Path
import platform
import statistics
from time import perf_counter_ns

import numpy as np
import torch

import evaluate_b0_oof as evaluation
import run as baseline
import run_b0_resolution as resolution
from run_b0_holdout import exclusive_run, write_once


SIZES = ('224', '320', '448')


def sample_key(row):
    return hashlib.sha256(f"{baseline.SEED}|benchmark|{row['image_path']}".encode()).digest()


def load_model(directory, fold, device):
    path = directory / f'cv-b0-fold{fold}.pt'
    model = baseline.make_model('b0')
    model.load_state_dict(torch.load(path, map_location='cpu', weights_only=True))
    return model.to(device).eval()


@torch.inference_mode()
def elapsed(model, image_bytes, size, device):
    start = perf_counter_ns()
    x = resolution.decode(BytesIO(image_bytes), int(size)).unsqueeze(0).to(device)
    baseline.logits_for(model, 'b0', x).argmax(1).item()
    return (perf_counter_ns() - start) / 1_000_000


def benchmark(samples, directories, device):
    times = defaultdict(list)
    for fold, images in samples.items():
        models = {size: load_model(directories[size], fold, device) for size in SIZES}
        for size in SIZES:
            for _ in range(4):
                elapsed(models[size], images[0], size, device)
        for repeat in range(2):
            for index, image in enumerate(images):
                offset = (index + repeat) % len(SIZES)
                order = SIZES[offset:] + SIZES[:offset]
                for size in order:
                    times[size].append(elapsed(models[size], image, size, device))
    return {size: {'measurements': len(values), 'p50_ms': statistics.median(values),
                   'p95_ms': float(np.quantile(values, .95))}
            for size, values in times.items()}


def main(args):
    artifacts, source = args.artifacts.resolve(), args.images.resolve()
    out = artifacts / 'runs/b0-320-oof'
    runs = {size: artifacts / 'runs' / evaluation.SOURCES[size] for size in SIZES}
    dev, folds, frozen = evaluation.development(artifacts)
    reference = evaluation.cv.read_json(runs['224'] / 'protocol.json')
    report = evaluation.cv.read_json(out / 'result.json')
    training_lock = evaluation.cv.read_json(runs['320'] / 'locked.json')
    if training_lock['image_root'] != str(source):
        raise ValueError('Benchmark image root differs from the 320 training lock')
    for size, directory in runs.items():
        _, evidence = evaluation.read_oof(directory, dev, folds, size, frozen, reference)
        if evidence != report['inputs'][size]:
            raise ValueError(f'Benchmark input {size} differs from the evaluated run')
    selected = sorted(range(len(dev)), key=lambda index: sample_key(dev[index]))[:96]
    samples = defaultdict(list)
    image_hashes = []
    for index in selected:
        path = (source / dev[index]['image_path']).resolve()
        if not path.is_relative_to(source) or not path.is_file():
            raise ValueError('Invalid benchmark image')
        content = path.read_bytes()
        samples[int(folds[index])].append(content)
        image_hashes.append(hashlib.sha256(content).hexdigest())
    if set(samples) != set(range(5)):
        raise ValueError('Missing benchmark fold')
    torch.set_num_threads(reference['cpu_threads'])
    with exclusive_run(out / '.run.lock'):
        receipt = out / 'latency.json'
        provenance = {'result_sha256': baseline.digest(out / 'result.json'),
                      'benchmark_sha256': baseline.digest(Path(__file__)),
                      'runner_sha256': baseline.digest(Path(baseline.__file__)),
                      'resolution_runner_sha256': baseline.digest(Path(resolution.__file__)),
                      'sample_paths': [dev[index]['image_path'] for index in selected],
                      'sample_fold_counts': {str(fold): len(images) for fold, images in samples.items()},
                      'sample_sha256': image_hashes, 'sample_seed': baseline.SEED,
                      'cpu_threads': torch.get_num_threads(),
                      'torch': str(torch.__version__), 'cuda': torch.version.cuda,
                      'cpu': platform.processor(), 'gpu': torch.cuda.get_device_name()}
        if receipt.exists():
            saved = evaluation.cv.read_json(receipt)
            if any(saved[key] != value for key, value in provenance.items()):
                raise ValueError('Benchmark receipt differs from the current inputs')
            print('Archived inference latency verified', flush=True)
            return
        measurements = {}
        for device in ('cpu', 'cuda'):
            measurements[device] = benchmark(samples, runs, device)
            print(f'{device} B0 latency benchmark complete', flush=True)
        write_once(receipt, {**provenance, 'measurements': measurements})


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    for option in ('artifacts', 'images'):
        parser.add_argument(f'--{option}', type=Path, required=True)
    main(parser.parse_args())
