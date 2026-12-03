"""Check the frozen DeepDRiD clarity ranker on independent HRF repeat captures."""
import argparse
from collections import Counter
import hashlib
from pathlib import Path
import re
from zipfile import ZipFile

import numpy as np

import audit_deepdrid_cohort as source
import audit_deepdrid_ranker_overlap as storage
import train_deepdrid_clarity_ranker as ranker
from run_b0_holdout import exclusive_run


SOURCE_URL = 'https://www5.informatik.uni-erlangen.de/fileadmin/research/datasets/fundus-images/allQuality.zip'
SOURCE_SHA256 = 'e0818e5e5c938025e76a3f3474afa785f7b734616da1daf721cbd7fe6d86ca78'


def score(values, model):
    return ((values - model['mean']) / model['scale']) @ model['weight'] + model['bias']


def agreeing_orders(good_minus_poor, poor_minus_good):
    # The existing frozen rule picks view 2 for a strictly positive score.
    return np.stack([good_minus_poor > 0, poor_minus_good <= 0], axis=1)


def summarize(pixels, learned, seed=42):
    source.check(pixels.shape == learned.shape and pixels.ndim == 2 and pixels.shape[1] == 2,
                 'Each pair needs both presentations')
    rng = np.random.default_rng(seed)
    resamples = rng.integers(0, len(pixels), size=(2000, len(pixels)))
    stats = {}
    for name, table in (('pixels', pixels), ('learned', learned)):
        successes = table.sum(axis=1)
        point = float(table.mean())
        stats[name] = {'order_balanced_agreement': point,
                       'both_orders_correct': int((successes == 2).sum()),
                       'one_order_correct': int((successes == 1).sum()),
                       'neither_order_correct': int((successes == 0).sum()),
                       'patient_95ci': np.quantile(table[resamples].mean(axis=(1, 2)), [.025, .975]).tolist()}
    delta = learned.mean(axis=1) - pixels.mean(axis=1)
    return {'pairs': len(pixels), 'order_balanced_agreement': stats,
            'learned_minus_pixels': {'delta': float(delta.mean()),
                                     'patient_paired_95ci': np.quantile(delta[resamples].mean(axis=1),
                                                                        [.025, .975]).tolist()}}


def independent_pairs(checksums):
    frequencies = Counter(checksums.values())
    return sorted(index for index in range(1, 19)
                  if all(frequencies[checksums[index, quality]] == 1 for quality in ('good', 'bad')))


def measure(archive, known):
    with ZipFile(archive) as packed:
        files = packed.namelist()
        parsed = [re.fullmatch(r'([0-9]+)_(good|bad)[.]jpg', name, re.IGNORECASE) for name in files]
        source.check(len(files) == 36 and len(set(files)) == 36 and all(parsed), 'Unexpected HRF archive layout')
        indices = {(int(match[1]), match[2].lower()): name for match, name in zip(parsed, files, strict=True)}
        source.check(set(indices) == {(index, quality) for index in range(1, 19)
                                     for quality in ('good', 'bad')}, 'Unexpected HRF reference pairing')
        checksums = {key: hashlib.sha256(packed.read(name)).hexdigest() for key, name in indices.items()}
        source.check(not set(checksums.values()) & known, 'HRF content repeats in archived DeepDRiD images')
        remaining = independent_pairs(checksums)
        source.check(bool(remaining), 'No non-repeating HRF pairs remain')
        measurements = {f'{index}_{quality}': {
            'sha256': checksums[index, quality],
            'features': ranker.image_features(packed.read(indices[index, quality])).tolist(),
        } for index in remaining for quality in ('good', 'bad')}
    return measurements, remaining


def verify_distributions(archive):
    expected = {'goodQuality.zip': '9b8263463ad517700c60362af9dfd5fdb3cf9c4f27c376431f60f3a057508368',
                'badQuality.zip': 'cdb4bf0678fec42527027ed7a60a946401933182a76dce30a76be2e47ae7385e'}
    with ZipFile(archive) as combined:
        original = {name.lower(): hashlib.sha256(combined.read(name)).hexdigest()
                    for name in combined.namelist()}
    split = {}
    for name, digest in expected.items():
        path = archive.with_name(name)
        source.check(source.digest(path) == digest, 'Split publisher archive changed')
        with ZipFile(path) as part:
            split.update({name.lower(): hashlib.sha256(part.read(name)).hexdigest() for name in part.namelist()})
    source.check(split == original, 'Split archives and combined archive contain different images')
    return expected


def main(args):
    artifacts = args.artifacts.resolve()
    runs = artifacts / 'runs'
    rank = runs / 'deepdrid-learned-clarity-v2'
    seen = runs / 'deepdrid-dr-validation' / 'overlap-audit.json'
    archive = runs / 'hrf-quality-source' / 'allQuality.zip'
    out = runs / 'hrf-clarity-replication-v3'
    model, prior, training, challenge = (storage.read(rank / name) for name in
        ('model.json', 'result.json', 'train-features.json', 'challenge-features.json'))
    files = {name: source.digest(rank / name) for name in
             ('model.json', 'result.json', 'train-features.json', 'challenge-features.json', 'locked.json')}
    source.check(files['model.json'] == prior['model_sha256'] and
                 files['train-features.json'] == model['features_sha256'] and
                 files['challenge-features.json'] == prior['challenge_features_sha256'] and
                 files['locked.json'] == prior['locked_sha256'] == model['locked_sha256'] and
                 source.digest(archive) == SOURCE_SHA256, 'Frozen model or HRF source differs')
    corroborating = verify_distributions(archive)
    out.mkdir(exist_ok=True)
    with exclusive_run(out / '.run.lock'):
        lock = out / 'locked.json'
        if args.stage == 'evaluate':
            source.check(lock.is_file(), 'Lock the external replication first')
        storage.seal(lock, {'source_url': SOURCE_URL, 'source_sha256': SOURCE_SHA256, 'ranker_hashes': files,
                            'split_archives_sha256': corroborating,
                            'exclusions': 'drop every pair containing any repeated raw SHA from the publisher archive',
                            'seen_screen_sha256': source.digest(seen),
                            'ranker_helper_sha256': source.digest(Path(ranker.__file__)),
                            'pixel_helper_sha256': source.digest(Path(ranker.fixed.__file__)),
                            'runner_sha256': source.digest(Path(__file__)),
                            'first_view_baseline': 0.5,
                            'rule': 'two input orders per same-eye repeat; use frozen score, ties pick first',
                            'bootstrap': {'unit': 'patient pair', 'draws': 2000, 'seed': 42}})
        print('Locked the independent HRF paired replication', flush=True)
        if args.stage == 'lock':
            return
        score_path, result_path = (out / name for name in ('features.json', 'result.json'))
        if result_path.exists():
            saved = storage.read(result_path)
            source.check(saved['locked_sha256'] == source.digest(lock) and
                         saved['features_sha256'] == source.digest(score_path), 'Sealed HRF result differs')
            print('Archived HRF result verified', flush=True)
            return
        known = {entry['sha256'] for item in (training, challenge) for entry in item.values()}
        known.update(storage.read(seen)['image_sha256_by_id'].values())
        observations, pairs = measure(archive, known)
        storage.seal(score_path, observations)
        differences = np.array([np.array(observations[f'{i}_good']['features']) -
                                observations[f'{i}_bad']['features'] for i in pairs])
        pixels = agreeing_orders(differences[:, 0], -differences[:, 0])
        learned = agreeing_orders(score(differences, model), score(-differences, model))
        result = summarize(pixels, learned)
        storage.seal(result_path, {**result, 'locked_sha256': source.digest(lock),
                                   'features_sha256': source.digest(score_path),
                                   'excluded_pair_ids': sorted(set(range(1, 19)) - set(pairs))})
        print(f'Independent HRF replication completed on {len(pairs)} pairs', flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('stage', choices=('lock', 'evaluate'))
    parser.add_argument('--artifacts', type=Path, required=True)
    main(parser.parse_args())
