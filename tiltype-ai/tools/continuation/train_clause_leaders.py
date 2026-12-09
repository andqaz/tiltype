"""Обучает короткие последовательности словоформ для настольного ранжирования.

Считает частоты в исходных обучающих предложениях Tatoeba и KSC2 и в обучающих
казахских фильмах. Граница предложения запрещает переход в следующую реплику.
"""
import argparse
from array import array
import gzip
import json
import re
from pathlib import Path

import numpy as np

TOKEN = re.compile(r"[^\W\d_]+(?:['’-][^\W\d_]+)*|[^\w\s]", re.U)
ID_BITS = 20
ID_MASK = (1 << ID_BITS) - 1


def sentences(data, lang):
    """Возвращает только источники, допущенные к обучению этого языка."""
    with gzip.open(data / f"{lang}.jsonl.gz", "rt", encoding="utf8") as stream:
        for row in map(json.loads, stream):
            if row["source"] in {"ksc2-utterance", "tatoeba"}:
                yield row["text"]
    if lang == "kk":
        with gzip.open(data / "kk-subtitles-train.jsonl.gz", "rt", encoding="utf8") as stream:
            for row in map(json.loads, stream):
                yield from row["text"].splitlines()


def transitions(tokens, forms, length):
    """Собирает лидера и альтернативу для одного или двух предыдущих слов."""
    if len(tokens) <= length:
        return {}
    keys = tokens[:len(tokens)-length].astype(np.uint64)
    mask = keys != 0
    for offset in range(1, length + 1):
        tail = tokens[offset:len(tokens)-length+offset]
        mask &= tail != 0
        keys = (keys << ID_BITS) | tail
    keys, counts = np.unique(keys[mask], return_counts=True)
    if not len(keys):
        return {}
    contexts = keys >> ID_BITS
    starts = np.flatnonzero(np.r_[True, contexts[1:] != contexts[:-1]])
    totals = np.add.reduceat(counts, starts)
    # Сортировка внутри одного контекста по частоте даёт два разных окончания.
    order = np.lexsort((-counts, contexts))
    stops = np.r_[starts[1:], len(keys)]
    results = {}
    for group in np.flatnonzero(counts[order[starts]] >= 3):
        start = starts[group]
        top = order[start]
        n, total = int(counts[top]), int(totals[group])
        runner = int(counts[order[start+1]]) if start+1 < stops[group] else 0
        if n/(total+3) < (.15 if length == 1 else .2) or n < 1.35 * runner:
            continue
        context = int(contexts[top])
        last = forms[context & ID_MASK]
        key = last if length == 1 else forms[context >> ID_BITS] + " " + last
        results[key] = f"{forms[int(keys[top]) & ID_MASK]} {n} {total} {runner}"
    return results


def train(data: Path, output: Path, lang: str):
    """Кодирует обучающие тексты и сохраняет компактные подтверждённые переходы."""
    words = {}
    sequence = array("I")
    for text in sentences(data, lang):
        for word in TOKEN.findall(text.lower().replace("’", "'")):
            sequence.append(words.setdefault(word, len(words)+1) if word[0].isalpha() else 0)
        sequence.append(0)
    if len(words) > ID_MASK:
        raise ValueError("Vocabulary exceeds packed ID range")
    forms = ["", *words]
    tokens = np.asarray(sequence, dtype=np.uint32)
    records = transitions(tokens, forms, 1)
    records.update(transitions(tokens, forms, 2))
    (output / f"{lang}-clause-leaders.json").write_text(
        json.dumps(records, ensure_ascii=False, separators=(",", ":")), "utf8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("data", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("lang", choices=("kk", "en", "ru"))
    train(**vars(parser.parse_args()))
