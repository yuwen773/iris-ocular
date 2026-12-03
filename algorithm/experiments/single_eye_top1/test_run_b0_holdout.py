"""Recovery checks for the offline, one-time B0 holdout."""
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import numpy as np

import run_b0_holdout as holdout


class HoldoutRecoveryTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory(dir=Path(__file__).resolve().parent)
        self.addCleanup(directory.cleanup)
        self.out = Path(directory.name)
        self.lock = {'epochs': 6}
        checkpoint = self.out / 'final-b0.pt'
        checkpoint.write_bytes(b'checkpoint')
        holdout.baseline.write_json(self.out / 'locked.json', self.lock)
        self.train_receipt = {
            'best_epoch': 6, 'reloaded': True,
            'lock_sha256': self.digest('locked.json'),
            'checkpoint_sha256': self.digest('final-b0.pt'),
        }
        holdout.baseline.write_json(self.out / 'train.json', self.train_receipt)
        self.record = self.out / 'holdout-probabilities.npz'
        self.csv = self.out / 'holdout-b0.csv'
        self.csv.write_bytes(b'archived prediction CSV')
        self.completed = self.out / 'holdout.json'

    def digest(self, name):
        return holdout.baseline.digest(self.out / name)

    def seal(self):
        self.record.write_bytes(b'archived probabilities')
        holdout.baseline.write_json(self.completed, {
            **self.train_receipt,
            'probabilities_sha256': self.digest(self.record.name),
            'prediction_sha256': self.digest(self.csv.name),
        })

    def evaluate(self, rows=()):
        with patch.object(holdout, 'restore', side_effect=AssertionError('Unexpected inference')):
            holdout.evaluate(self.out, None, rows, (), (), self.lock, None)

    def test_completed_run_keeps_archives_unchanged(self):
        self.seal()
        timestamp = self.csv.stat().st_mtime_ns
        self.evaluate()
        self.assertEqual(timestamp, self.csv.stat().st_mtime_ns)

    def test_completed_run_refuses_missing_or_changed_archives(self):
        self.seal()
        archive = self.record.read_bytes()
        for problem in ('changed probabilities', 'missing probabilities', 'changed CSV'):
            with self.subTest(problem=problem):
                self.record.write_bytes(archive)
                self.csv.write_bytes(b'archived prediction CSV')
                if problem == 'changed probabilities':
                    self.record.write_bytes(b'changed')
                elif problem == 'missing probabilities':
                    self.record.unlink()
                else:
                    self.csv.write_bytes(b'changed')
                expected_csv = self.csv.read_bytes()
                with self.assertRaisesRegex(ValueError, 'Completed holdout artifacts'):
                    self.evaluate()
                self.assertEqual(expected_csv, self.csv.read_bytes())

    def test_incomplete_run_refuses_conflicting_csv(self):
        np.savez(self.record, probabilities=np.eye(8)[:1],
                 provenance=(self.train_receipt['lock_sha256'], self.train_receipt['checkpoint_sha256']))
        expected_csv = self.csv.read_bytes()
        with self.assertRaisesRegex(ValueError, 'Existing prediction CSV differs'):
            self.evaluate([{'image_path': 'sample.jpg', 'label': 'normal'}])
        self.assertEqual(expected_csv, self.csv.read_bytes())
        self.assertFalse(self.completed.exists())

    def test_training_with_orphaned_evaluation_is_rejected(self):
        (self.out / 'train.json').unlink()
        with patch.object(holdout, 'train', side_effect=AssertionError('Unexpected training')):
            with self.assertRaisesRegex(ValueError, 'Holdout artifacts already exist'):
                holdout.train_or_verify(self.out, None, None, [], None, self.lock, None)
        self.assertEqual(b'checkpoint', (self.out / 'final-b0.pt').read_bytes())

    def test_run_lock_excludes_another_handle_and_releases(self):
        lock = self.out / '.run.lock'
        with holdout.exclusive_run(lock):
            with self.assertRaisesRegex(RuntimeError, 'directory is in use'):
                with holdout.exclusive_run(lock):
                    self.fail('A second handle acquired the run lock')
        with holdout.exclusive_run(lock):
            self.assertTrue(lock.is_file())


if __name__ == '__main__':
    unittest.main()
