"""Seal or verify the actual cohort and overlap receipts of the frozen B0 result."""
import argparse
from pathlib import Path

import numpy as np

import audit_deepdrid_cohort as source
import audit_deepdrid_ranker_overlap as overlap


def require_probability_ids(expected, actual):
    source.check(expected == actual, 'Probability image IDs differ from the audited cohort')


def verify(artifacts):
    runs = artifacts / 'runs'
    out = runs / 'deepdrid-challenge-b0-selection'
    rank = runs / 'deepdrid-learned-clarity-v2'
    prior_audit = runs / 'deepdrid-clarity-detail-sensitivity' / 'overlap-audit.json'
    current_audit = out / 'b0-overlap-audit.json'
    probability = out / 'probabilities.npz'
    paths = (out / 'locked.json', out / 'result.json', current_audit, prior_audit,
             probability, rank / 'challenge-features.json')
    locked, result, audit, prior, features = (overlap.read(path) for path in (*paths[:4], paths[-1]))
    lock_sha, result_sha, audit_sha, prior_sha, probability_sha, feature_sha = map(source.digest, paths)
    source.check(result['locked_sha256'] == lock_sha and result['probabilities_sha256'] == probability_sha and
                 locked['prior_screen_sha256'] == prior_sha and locked['features_sha256'] == feature_sha and
                 locked['source_manifest_sha256'] == audit['manifest_sha256'] and
                 locked['source_manifest_sha256'] == source.digest(artifacts / 'manifest_reviewed.csv'),
                 'Result, probability, audit, or manifest hash differs')
    expected_hashes = {name: item['sha256'] for name, item in features.items()}
    source.check(expected_hashes == audit['image_sha256_by_id'] == prior['image_sha256_by_id'],
                 'Audit image hashes differ from the frozen feature source')
    excluded = set(audit['excluded_patients']) | set(prior['excluded_patients'])
    expected = sorted(name for name in features if name.split('_', 1)[0] not in excluded)
    source.check(len(excluded) == result['excluded_patients'] and len(expected) == result['eyes'] * 2 and
                 len({name.split('_', 1)[0] for name in expected}) == result['patients'],
                 'Audited exclusion counts differ from the original result')
    with np.load(probability, allow_pickle=False) as record:
        source.check(record['lock'].item() == lock_sha and record['scores'].shape == (len(expected), 8),
                     'Probability lock or dimensions differ from the original result')
        require_probability_ids(expected, record['images'].tolist())
    payload = {'result_sha256': result_sha, 'locked_sha256': lock_sha,
               'probabilities_sha256': probability_sha, 'b0_overlap_audit_sha256': audit_sha,
               'ranker_overlap_audit_sha256': prior_sha, 'features_sha256': feature_sha,
               'verifier_sha256': source.digest(Path(__file__)),
               'actual_patients': result['patients'], 'actual_eyes': result['eyes'], 'images': len(expected)}
    overlap.seal(out / 'cohort-verification.json', payload)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--artifacts', type=Path, required=True)
    verify(parser.parse_args().artifacts.resolve())
    print('Frozen challenge cohort and both overlap receipts verified', flush=True)
