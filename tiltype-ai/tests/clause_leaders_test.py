"""Проверяет обучение частот продолжения для пакета настольного Worker.

Проверки используют короткие последовательности идентификаторов и подтверждают,
что граница фразы исключает ложный переход между соседними предложениями.
"""
import sys
import unittest
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools" / "continuation"))
from train_clause_leaders import transitions


class ClauseLeaderTests(unittest.TestCase):
    """Проверяет отбор словоформ по количеству реальных наблюдений."""

    def test_complete_bigram(self):
        seq = np.array([1, 2, 3, 0] * 5, dtype=np.uint32)
        result = transitions(seq, ["", "келесі", "аялдама", "қайда"], 2)
        self.assertEqual(result, {"келесі аялдама": "қайда 5 5 0"})

    def test_no_observed_transition(self):
        for seq in ([], [1], [1, 0, 2, 0, 3] * 8):
            self.assertEqual(transitions(np.array(seq, dtype=np.uint32), ["", "a", "b", "c"], 2), {})
