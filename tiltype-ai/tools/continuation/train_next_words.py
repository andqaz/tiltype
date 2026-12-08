"""Обучает компактный прогноз следующего слова для Worker на последовательностях из корпуса.

Индекс хранит частоту и долю самых вероятных слов после одного, двух или трёх слов.
При обучении сохраняются короткие служебные слова и границы фраз.
"""
import argparse
import gzip
import json
import re
from array import array
from collections import Counter
from pathlib import Path

import numpy as np

BITS = 21
MASK = (1 << BITS) - 1
CONTEXT_LIMIT = 140_000
SPOKEN_WORDS = 2_000_000
CLAUSE = re.compile(r"[^\W\d_]+(?:[ \t]+[^\W\d_]+)*")


def collect(corpus, language):
    """Возвращает поток идентификаторов с нулевыми разделителями и словарь написаний."""
    tokens = array("I")
    ids = {}
    capitals = Counter()
    lowercase = Counter()
    inputs = [(corpus / "wikipedia-20231101" / f"{language}-train.jsonl.gz", False),
              (corpus / f"{language}.jsonl.gz", True)]
    for path, spoken in inputs:
        added = 0
        with gzip.open(path, "rt", encoding="utf8") as stream:
            for line in stream:
                row = json.loads(line)
                if spoken and not any(tag in row["source"] for tag in ("utterance", "tatoeba", "dialog", "turn", "oasst")):
                    continue
                for clause in CLAUSE.finditer(row["text"]):
                    words = clause[0].split()
                    for i, word in enumerate(words):
                        key = word.lower()
                        token = ids.setdefault(key, len(ids) + 1)
                        tokens.append(token)
                        if i:
                            if word.istitle():
                                capitals[token] += 1
                            elif word.islower():
                                lowercase[token] += 1
                    tokens.append(0)
                    added += len(words)
                if spoken and added >= SPOKEN_WORDS:
                    break
    if len(ids) > MASK:
        raise ValueError("Vocabulary exceeds packed ID space")
    names = ["", *ids]
    display = [w.title() if capitals[i] >= 5 and capitals[i] > 4 * lowercase[i] else w
               for i, w in enumerate(names)]
    return np.frombuffer(tokens, dtype=np.uint32), names, display


def transitions(stream, size, names, display):
    """Отбирает устойчивые переходы с учётом всех исходов, включая однократные."""
    target = stream[size:]
    near = stream[size - 1:-1]
    valid = (target != 0) & (near != 0)
    if size == 3:
        far, middle = stream[:-3], stream[1:-2]
        valid &= (far != 0) & (middle != 0)
        triples = (far[valid].astype(np.uint64) << (2 * BITS)) | (middle[valid].astype(np.uint64) << BITS) | near[valid]
        prefixes, inverse = np.unique(triples, return_inverse=True)
        contexts = inverse.astype(np.uint64)
        del triples, inverse
    elif size == 2:
        far = stream[:-2]
        valid &= far != 0
        contexts = (far[valid].astype(np.uint64) << BITS) | near[valid]
    else:
        contexts = near[valid].astype(np.uint64)
    keys, counts = np.unique((contexts << BITS) | target[valid], return_counts=True)
    del contexts
    context = keys >> BITS
    starts = np.r_[0, np.flatnonzero(context[1:] != context[:-1]) + 1]
    totals = np.add.reduceat(counts, starts)
    peaks = np.maximum.reduceat(counts, starts)
    viable = np.flatnonzero((peaks >= 4) & (peaks >= .09 * totals))
    # Индекс ограничен по числу контекстов; повторяемость важнее единичного совпадения.
    priority = peaks[viable] ** 2 / totals[viable]
    chosen = viable[np.argsort(-priority, kind="stable")[:CONTEXT_LIMIT]]
    table = {}
    for group in chosen:
        i = starts[group]
        end = starts[group + 1] if group + 1 < len(starts) else len(keys)
        counts_group = counts[i:end]
        top = np.argsort(-counts_group, kind="stable")[:3]
        prefix = int(context[i])
        if size == 3:
            prefix = int(prefixes[prefix])
        words = " ".join(names[(prefix >> (BITS * shift)) & MASK] for shift in reversed(range(size)))
        entries = [str(totals[group])]
        for index in top:
            n = counts_group[index]
            if n >= 3:
                entries.extend([display[int(keys[i + index]) & MASK], str(n)])
        table[words] = " ".join(entries)
    return table


def train(corpus, language, destination):
    """Записывает воспроизводимый индекс для одного языка в JSON."""
    stream, names, display = collect(corpus, language)
    model = transitions(stream, 1, names, display)
    for size in (2, 3):
        model.update(transitions(stream, size, names, display))
    destination.write_text(json.dumps(model, ensure_ascii=False, separators=(",", ":")), "utf8")
    print(language, len(model), destination.stat().st_size, flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("corpus", type=Path)
    parser.add_argument("language", choices=("ru", "kk", "en"))
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()
    train(args.corpus, args.language, args.destination)
