"""Check the directed error-cost objective without a GPU or image dataset."""
import unittest

import torch
import torch.nn.functional as F

from evaluate_b0_oof import cv
from run_b0_pair_cost import loss


class PairCostLossTest(unittest.TestCase):
    def setUp(self):
        self.labels = torch.tensor([cv.NORMAL, cv.DIABETES, 1])
        self.weights = torch.arange(1, 9, dtype=torch.float32)
        self.logits = torch.tensor([[1., 0, 0, 3, 0, 0, 0, 0],
                                    [2., 0, 0, 1, 0, 0, 0, 0],
                                    [4., 0, 0, 3, 0, 0, 0, 0]], requires_grad=True)

    def test_zero_cost_is_weighted_cross_entropy(self):
        self.assertTrue(torch.equal(loss(self.logits, self.labels, self.weights, 0),
                                    F.cross_entropy(self.logits, self.labels, weight=self.weights)))

    def test_penalty_only_targets_the_two_wrong_classes(self):
        normal, diabetes = cv.NORMAL, cv.DIABETES
        probabilities = self.logits.softmax(1)
        penalty = (probabilities[0, diabetes] * self.weights[normal] +
                   probabilities[1, normal] * self.weights[diabetes]) / self.weights[self.labels].sum()
        cross_entropy = loss(self.logits, self.labels, self.weights, 0)
        candidate = loss(self.logits, self.labels, self.weights, 0.5)
        torch.testing.assert_close(candidate - cross_entropy, 0.5 * penalty)
        gradient = torch.autograd.grad(candidate - cross_entropy, self.logits, retain_graph=True)[0]
        self.assertGreater(gradient[0, diabetes].item(), 0)
        self.assertGreater(gradient[1, normal].item(), 0)
        torch.testing.assert_close(gradient[2], torch.zeros(8))
        candidate.backward()
        self.assertTrue(torch.isfinite(self.logits.grad).all())


if __name__ == '__main__':
    unittest.main()
