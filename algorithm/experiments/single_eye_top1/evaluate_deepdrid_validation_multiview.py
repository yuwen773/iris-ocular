"""Replay the frozen multi-view policies on the previously analysed author validation split."""
import argparse
import hashlib
from pathlib import Path

import numpy as np

import audit_deepdrid_cohort as source
import audit_deepdrid_ranker_overlap as storage
import evaluate_deepdrid_view_fusion as fusion
import train_deepdrid_clarity_ranker as ranker
from run_b0_holdout import exclusive_run


def main(args):
    artifacts, dataset = (path.resolve() for path in (args.artifacts, args.dataset))
    runs = artifacts / 'runs'
    prior, rank = runs / 'deepdrid-dr-validation', runs / 'deepdrid-learned-clarity-v2'
    out = runs / 'deepdrid-validation-multiview-v2'
    rows, label_file = source.publisher_rows(dataset)
    paths = {name: prior / name for name in ('locked.json', 'overlap-audit.json', 'probabilities.npz', 'result.json')}
    hashes = {name: source.digest(path) for name, path in paths.items()}
    old, audit, report = (storage.read(paths[name]) for name in ('locked.json', 'overlap-audit.json', 'result.json'))
    rank_model, rank_data = (rank / name for name in ('model.json', 'train-features.json'))
    model, training = map(storage.read, (rank_model, rank_data))
    rank_result = storage.read(rank / 'result.json')
    challenge_run = runs / 'deepdrid-challenge-b0-view-fusion'
    challenge_lock = storage.read(challenge_run / 'locked.json')
    challenge_hash = source.digest(challenge_run / 'locked.json')
    original_fusion = storage.read(challenge_run / 'result.json')
    challenge_source = runs / 'deepdrid-challenge-b0-detail-sensitivity' / 'locked.json'
    challenge_b0 = storage.read(challenge_source)
    source.check(source.digest(challenge_source) == challenge_lock['input_sha256']['locked.json'] and
                 old['checkpoint_sha256'] == challenge_b0['checkpoint_sha256'] and
                 old['model_runner_sha256'] == challenge_b0['predict_helper_sha256']['run.py'] and
                 old['preprocessing_runner_sha256'] ==
                 challenge_b0['predict_helper_sha256']['run_b0_resolution.py'],
                 'Validation and challenge prediction provenance differ')
    source.check(old['source_reference_sha256'] == source.digest(label_file) and
                 old['overlap_audit_sha256'] == hashes['overlap-audit.json'] and
                 report['locked_sha256'] == hashes['locked.json'] and
                 report['probabilities_sha256'] == hashes['probabilities.npz'] and
                 rank_result['model_sha256'] == source.digest(rank_model) == challenge_lock['ranker_model_sha256'] and
                 model['features_sha256'] == source.digest(rank_data) and
                 original_fusion['locked_sha256'] == challenge_hash, 'Archived labels, model or probabilities differ')
    excluded = set(audit['excluded_patients'])
    included = [row for row in rows if row['patient'] not in excluded and row['grade'] >= 0]
    seen_patients = {row['patient'] for row in included}
    training_patients = set(model['patients'])
    training_hashes = {value['sha256'] for value in training.values()}
    source.check(not seen_patients & training_patients and
                 not {audit['image_sha256_by_id'][row['image']] for row in included} & training_hashes,
                 'Validation overlaps the ranker training split by ID or exact image')
    out.mkdir(exist_ok=True)
    with exclusive_run(out / '.run.lock'):
        lock = out / 'locked.json'
        if args.stage == 'evaluate':
            source.check(lock.is_file(), 'Lock the validation replay first')
        storage.seal(lock, {
            'input_sha256': hashes, 'challenge_fusion_lock_sha256': challenge_hash,
            'challenge_fusion_result_sha256': source.digest(challenge_run / 'result.json'),
            'checkpoint_sha256': old['checkpoint_sha256'],
            'ranker_model_sha256': source.digest(rank_model), 'ranker_training_sha256': source.digest(rank_data),
            'label_sha256': source.digest(label_file), 'runner_sha256': source.digest(Path(__file__)),
            'feature_helper_sha256': source.digest(Path(ranker.__file__)),
            'fusion_helpers_sha256': source.digest(Path(fusion.__file__)),
            'metric_helper_sha256': source.digest(Path(fusion.challenge.__file__)),
            'rule': 'same fixed single-view and equal probability policies as the challenge experiment',
            'inference': 'archived original-image probabilities only',
            'bootstrap': {'unit': 'patient', 'draws': 2000, 'seed': 42},
            'exploratory': 'separate publisher split examined for previous analyses',
        })
        if args.stage == 'lock':
            print('Locked same-policy replay for author validation', flush=True)
            return
        measurements_file, result_file = (out / name for name in ('features.json', 'result.json'))
        with np.load(paths['probabilities.npz'], allow_pickle=False) as record:
            values = record['original']
            names = record['image_ids'].tolist()
            source.check(record['lock'].item() == hashes['locked.json'] and names == [r['image'] for r in included]
                         and values.shape == (len(names), 8) and np.isfinite(values).all() and
                         np.all((values >= 0) & (values <= 1)) and np.allclose(values.sum(1), 1, atol=1e-5),
                         'Frozen predictions do not align with the scored validation images')
        rows_by_name = {row['image']: row for row in included}
        archive_index = {name: index for index, name in enumerate(names)}
        sorted_names = sorted(names)
        pairs = list(zip(sorted_names[::2], sorted_names[1::2], strict=True))
        source.check(all(a.endswith('1') and b == a[:-1] + '2' and
                         rows_by_name[a]['grade'] == rows_by_name[b]['grade'] for a, b in pairs),
                     'Validation eye pairing or grades differ')
        measurements = {}
        for row in included:
            content = (dataset / row['path']).read_bytes()
            source.check(hashlib.sha256(content).hexdigest() == audit['image_sha256_by_id'][row['image']],
                         'Original validation bytes differ')
            measurements[row['image']] = ranker.image_features(content).tolist()
        storage.seal(measurements_file, measurements)
        delta = np.array([np.array(measurements[b]) - measurements[a] for a, b in pairs])
        score = ((delta - model['mean']) / model['scale']) @ model['weight'] + model['bias']
        left = values[[archive_index[a] for a, _ in pairs]]
        right = values[[archive_index[b] for _, b in pairs]]
        first, second = left.argmax(1), right.argmax(1)
        methods = {'first': first, 'second': second, 'pixels': np.where(delta[:, 0] > 0, second, first),
                   'learned': np.where(score > 0, second, first),
                   'fusion': (left.astype(np.float64) + right).argmax(1)}
        result = fusion.compare([rows_by_name[a] for a, _ in pairs], methods)
        storage.seal(result_file, {**result, 'locked_sha256': source.digest(lock),
                                   'features_sha256': source.digest(measurements_file)})
        print(f'Author validation multiview result reproduced: {result["eyes"]} eyes', flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('stage', choices=('lock', 'evaluate'))
    for option in ('artifacts', 'dataset'):
        parser.add_argument(f'--{option}', type=Path, required=True)
    main(parser.parse_args())
