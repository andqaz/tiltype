"""Обучает словоформы продолжений на бытовой речи и предложениях Tatoeba.
Сохраняет частоты соседних слов и сочетаний с пропуском для настольного Worker.
"""
import argparse
import gzip
import hashlib
import json
import re
from array import array
from pathlib import Path

import numpy as np

from train_next_words import BITS, MASK, transitions

CLAUSE = re.compile(r"[^\W\d_]+(?:['’\-][^\W\d_]+)*(?:[ \t]+[^\W\d_]+(?:['’\-][^\W\d_]+)*)*")
SOURCES = {"tatoeba", "ksc2-utterance", "taskmaster-dialogue"}
MAX_GAP_KEYS = 45000


def collect(corpus, lang, excluded):
    """Кодирует уникальные фразы, сохраняя границы и исходные окончания слов."""
    files = [corpus / f"{lang}.jsonl.gz"]
    if lang == "kk":
        files.append(corpus / "kk-subtitles-train.jsonl.gz")
    ids, seen, stream = {}, set(), array("I")
    for file in files:
        with gzip.open(file, "rt", encoding="utf8") as source:
            for line in source:
                row = json.loads(line)
                if file == files[0] and row["source"] not in SOURCES:
                    continue
                for match in CLAUSE.finditer(row["text"].lower().replace("’", "'")):
                    terms = match[0].split()
                    if len(terms) < 3:
                        continue
                    clause = " ".join(terms)
                    signature = hashlib.blake2b(clause.encode(), digest_size=12).digest()
                    if signature in seen:
                        continue
                    seen.add(signature)
                    if any(" ".join(terms[i:i+n]) in phrases for n, phrases in excluded.items()
                           for i in range(len(terms)-n+1)):
                        continue
                    stream.extend(ids.setdefault(w, len(ids)+1) for w in terms)
                    stream.append(0)
    if len(ids) >= MASK:
        raise ValueError("Vocabulary too large")
    return np.frombuffer(stream, dtype=np.uint32), ["", *ids]


def gap_counts(stream, names, trailing=False):
    """Оценивает переход от двух опорных слов с пропущенным словом внутри фразы."""
    far, middle, last, target = stream[:-3], stream[1:-2], stream[2:-1], stream[3:]
    gap, last = (last, middle) if trailing else (middle, last)
    valid = (far != 0) & (gap != 0) & (last != 0) & (target != 0)
    keys = (((far[valid].astype(np.uint64) << BITS) | last[valid]) << BITS) | target[valid]
    keys, counts = np.unique(keys, return_counts=True)
    groups = keys >> BITS
    starts = np.r_[0, 1+np.flatnonzero(groups[1:] != groups[:-1])]
    totals, peaks = np.add.reduceat(counts,starts), np.maximum.reduceat(counts,starts)
    eligible = np.flatnonzero((peaks >= 4) & (peaks >= .22 * totals))
    order = eligible[np.argsort(-(peaks[eligible] ** 2 / totals[eligible]),kind="stable")[:MAX_GAP_KEYS]]
    result = {}
    for group in order:
        start = starts[group]
        end = starts[group+1] if group+1 < len(starts) else len(keys)
        winner = start + np.argmax(counts[start:end])
        pair = int(groups[start])
        first, second = names[pair >> BITS], names[pair & MASK]
        key = f"{first} {second} *" if trailing else f"{first} * {second}"
        result[key] = f"{totals[group]} {names[int(keys[winner]) & MASK]} {counts[winner]}"
    return result


def train(corpus, lang, destination, exclusions):
    """Записывает индекс, исключая заданные контрольные контексты до подсчёта частот."""
    excluded = {}
    if exclusions:
        for row in json.loads(exclusions.read_text("utf-8-sig")):
            if row["lang"] == lang:
                chunks = CLAUSE.findall(row["before"].lower().replace("’", "'"))
                if chunks:
                    suffix = chunks[-1].split()
                    if len(suffix) >= 2:
                        excluded.setdefault(len(suffix),set()).add(" ".join(suffix))
    stream, names = collect(corpus, lang, excluded)
    result = gap_counts(stream, names)
    result.update(gap_counts(stream, names, trailing=True))
    for size in (1,2,3):
        result.update(transitions(stream, size, names, names))
    destination.write_text(json.dumps(result,ensure_ascii=False,separators=(",",":")), "utf8")
    print(lang, len(stream), len(result), flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("corpus", type=Path)
    parser.add_argument("lang", choices=("ru","kk","en"))
    parser.add_argument("destination", type=Path)
    parser.add_argument("--exclude", type=Path)
    args = parser.parse_args()
    train(args.corpus, args.lang, args.destination, args.exclude)
