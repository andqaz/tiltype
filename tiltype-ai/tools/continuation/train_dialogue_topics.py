"""Оценивает тематическую связь слов в пределах одной обучающей фразы.

Строит небольшой список надёжных соседей для каждой группы словоформ. Индекс
используется только при выборе из грамматически готовых слов-кандидатов.
"""
import argparse
from array import array
import json
from pathlib import Path

import numpy as np

from train_clause_leaders import sentences, TOKEN, ID_BITS


def train(data: Path, output: Path, lang: str):
    """Сохраняет близкие слова с поправкой на случайные совпадения и частоту."""
    families = {}
    ids = array("I")
    for sentence in sentences(data, lang):
        for word in TOKEN.findall(sentence.lower()):
            if not word[0].isalpha():
                ids.append(0)
                continue
            key = word[:5]
            ids.append(families.setdefault(key, len(families)+1))
        ids.append(0)
    tokens = np.asarray(ids, dtype=np.uint32)
    forms = ["", *families]
    if len(forms) >= 1 << ID_BITS:
        raise ValueError("Too many word families")
    freq = np.bincount(tokens, minlength=len(forms))
    eligible = (freq >= 4) & (freq <= .025 * len(tokens))
    eligible[0] = False
    pairs, values = [], []
    # Обе стороны пары нужны одинаково; храним её один раз, затем разворачиваем.
    ok = tokens != 0
    for offset in range(1, 6):
        left, right = tokens[:-offset], tokens[offset:]
        ok = ok[:-1] & (right != 0)
        mask = ok & eligible[left] & eligible[right] & (left != right)
        a, b = left[mask], right[mask]
        keys = (np.minimum(a,b).astype(np.uint64) << ID_BITS) | np.maximum(a,b)
        key, count = np.unique(keys, return_counts=True)
        pairs.append(key)
        values.append(count)
    keys = np.concatenate(pairs)
    counts = np.concatenate(values)
    order = np.argsort(keys)
    keys = keys[order]
    start = np.flatnonzero(np.r_[True, keys[1:] != keys[:-1]])
    counts = np.add.reduceat(counts[order], start)
    keys = keys[start]
    keep = counts >= 4
    n = counts[keep]
    a = (keys[keep] >> ID_BITS).astype(np.int64)
    b = (keys[keep] & ((1<<ID_BITS)-1)).astype(np.int64)
    expected = 10.0 * freq[a] * freq[b] / len(tokens)
    scores = np.log2((n+1)/(expected+1)) * n/(n+10)
    mask = scores >= 1.75
    left, right = np.r_[a[mask], b[mask]], np.r_[b[mask], a[mask]]
    scores = np.r_[scores[mask], scores[mask]]
    order = np.lexsort((-scores, left))
    result = {}
    for i in order:
        neighbours = result.setdefault(forms[left[i]], [])
        if len(neighbours) < 40:
            neighbours.append(f"{forms[right[i]]} {round(float(scores[i])*10)}")
    (output/f"{lang}-dialogue-topics.json").write_text(json.dumps(
        {k:" ".join(v) for k,v in result.items()}, ensure_ascii=False, separators=(",", ":")), "utf8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("data", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("lang", choices=("kk","ru","en"))
    train(**vars(parser.parse_args()))
