"""Replay whole and cropped inputs on the archived crop-trained B0 development folds."""

import argparse
from pathlib import Path

import numpy as np
import torch
import torchvision

import evaluate_b0_fixed_checkpoint_crop as fixed
import evaluate_b0_oof as evaluation
import run as baseline
from run_b0_holdout import exclusive_run, restore


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--artifacts', required=True, type=Path)
    args = parser.parse_args()
    read_json = evaluation.cv.read_json
    check = evaluation.check
    rows, folds, inputs = evaluation.development(args.artifacts)
    runs = args.artifacts / 'runs'
    control, crop = runs / 'b0-448', runs / 'b0-448-retina-crop'
    prior = runs / 'b0-fixed-checkpoint-crop-oof'
    prior_result = read_json(prior / 'result.json')
    prior_evidence = prior_result['evidence']
    check(prior_result['split'] == 'dev' and all(prior_evidence[k] == v for k, v in inputs.items()),
          'Whole-trained result differs from frozen development data')
    prior_probs_path = prior / 'probabilities.npz'
    check(baseline.digest(prior_probs_path) == prior_result['outputs']['probabilities.npz'],
          'Whole-trained probabilities differ from their receipt')

    check(torch.cuda.is_available(), 'CUDA is required for the archived-runtime replay')
    protocol_path = crop / 'protocol.json'
    protocol = read_json(protocol_path)
    expected = {
        **inputs, 'runner_sha256': baseline.digest(Path(baseline.__file__)),
        'input_size': 448, 'classes': list(baseline.CLASSES), 'batch_size': 32,
        'gpu': torch.cuda.get_device_name(), 'cuda': torch.version.cuda,
        'torch': str(torch.__version__), 'torchvision': str(torchvision.__version__),
    }
    check(all(protocol[key] == value for key, value in expected.items())
          and baseline.digest(protocol_path) == prior_evidence['crop_protocol_sha256']
          and baseline.digest(control / 'protocol.json') == protocol['control_protocol_sha256'],
          'Runtime or protocol differs from the archived development pair')
    torch.set_num_threads(protocol['cpu_threads'])
    pred, receipt, prediction_sha = evaluation.cv.read_run(crop, rows, folds, 'crop')
    check(prediction_sha == read_json(crop / 'comparison.json')['prediction_sha256']['candidate_crop'],
          'Crop-trained prediction CSV differs from the archived comparison')
    audit_path = crop / 'crop-audit.json'
    audit_sha = baseline.digest(audit_path)
    records = read_json(audit_path)['records']
    check(audit_sha == prior_evidence['crop_audit_sha256']
          and [r['image_path'] for r in records] == [r['image_path'] for r in rows],
          'Development crop audit differs from the previous pair')
    changed = np.array([r['status'] == 'cropped' for r in records])
    shape = (len(rows), 3, 448, 448)
    whole_input, whole_sha = fixed.cached_inputs(control, shape)
    crop_input, crop_sha = fixed.cached_inputs(crop, shape)
    check(whole_sha == prior_evidence['whole_cache_sha256'] and crop_sha == prior_evidence['crop_cache_sha256'],
          'Decoded inputs differ from the previous pair')

    out = runs / 'b0-crop-checkpoint-whole-oof'
    out.mkdir(exist_ok=True)
    with exclusive_run(out / '.run.lock'):
        device = torch.device('cuda')
        whole, cropped = (np.full((len(rows), len(baseline.CLASSES)), np.nan, dtype=np.float32)
                          for _ in range(2))
        checks = {}
        for item in receipt['folds']:
            fold = item['fold']
            stem = crop / f'cv-b0-fold{fold}'
            check(baseline.digest(stem.with_suffix('.pt')) == item['checkpoint_sha256']
                  and baseline.digest(stem.with_suffix('.npy')) == item['prediction_sha256'],
                  f'Crop-trained fold {fold} artifacts changed')
            indices = np.flatnonzero(folds == fold)
            model = restore(stem.with_suffix('.pt'), device)
            batch_indices = torch.from_numpy(indices)
            cropped[indices] = baseline.predict(model, 'b0', crop_input, batch_indices, device)
            expected_crop = np.load(stem.with_suffix('.npy'), allow_pickle=False)
            replay = fixed.verify_replay(expected_crop, cropped[indices], f'Crop-trained fold {fold} crop input')
            whole[indices] = baseline.predict(model, 'b0', whole_input, batch_indices, device)
            del model
            fixed.verify_probabilities(whole[indices], len(indices))
            checks[str(fold)] = {'images': len(indices), 'checkpoint_sha256': item['checkpoint_sha256'],
                                 'archived_probabilities_sha256': item['prediction_sha256'], **replay}
            print(f"Crop-trained fold {fold}: {len(indices)} pairs, crop baseline max error "
                  f"{replay['max_abs_error']:.3g}", flush=True)
        for values in (whole, cropped):
            fixed.verify_probabilities(values, len(rows))
        check(np.array_equal(cropped.argmax(axis=1), pred), 'Crop-trained replay class mismatch')
        unchanged = fixed.verify_replay(whole[~changed], cropped[~changed], 'Unchanged crop-trained inputs')
        evidence = {
            **inputs, 'checkpoint_training_input': 'crop', 'checkpoints': checks,
            'whole_cache_sha256': whole_sha, 'crop_cache_sha256': crop_sha,
            'crop_predictions_sha256': prediction_sha, 'crop_audit_sha256': audit_sha,
            'crop_protocol_sha256': baseline.digest(protocol_path),
            'whole_trained_probabilities_sha256': baseline.digest(prior_probs_path),
            'analysis_script_sha256': baseline.digest(Path(__file__)),
            'summary_helper_sha256': baseline.digest(Path(fixed.__file__)),
            'unchanged_input': {'images': int((~changed).sum()), **unchanged}, 'runtime': expected,
        }
        fixed.save(out, rows, folds, whole, cropped, records, changed, evidence)
    print(f'Completed crop-trained comparison for {len(rows)} development images', flush=True)


if __name__ == '__main__':
    main()
