"""Обучает частоты словоформ и продолжений на разговорной части корпуса TilType.

Хранит частоты для всех слов словаря и устойчивые переходы после одного
или двух слов. Пунктуация и границы реплик прерывают контекст.
"""

import argparse
import gzip
import json
import re
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
SEPARATOR = 1 << 21


def train(language: str) -> None:
    """Считает частоты по обучающим записям и атомарно сохраняет индекс языка."""
    directory = ROOT / "plugin/dictionaries"
    forms = (directory / f"{language}.txt").read_text("utf8").splitlines()
    ids = {word: index for index, word in enumerate(forms, 1)}
    vocabulary_size = len(forms)
    frequencies = Counter()
    sequences = Counter()
    corpus = ROOT / f"training-data/continuation/{language}.jsonl.gz"
    with gzip.open(corpus, "rt", encoding="utf8") as stream:
        for line in stream:
            row = json.loads(line)
            if row["source"] != "tatoeba" and not any(
                tag in row["source"] for tag in ("dialog", "turn", "oasst", "transcript", "utterance")
            ):
                continue
            for clause in re.finditer(r"[^\W\d_]+(?:[ \t]+[^\W\d_]+)*", row["text"].lower()):
                far = near = 0
                for word in clause[0].split():
                    token = ids.setdefault(word, len(ids) + 1)
                    if token <= vocabulary_size:
                        frequencies[token] += 1
                        if near:
                            sequences[near * SEPARATOR + token] += 1
                        if far:
                            sequences[(far * SEPARATOR + near) * SEPARATOR + token] += 1
                    far, near = near, token
    if len(ids) >= SEPARATOR:
        raise ValueError("Vocabulary exceeds index capacity")
    words = ["", *ids]
    groups = defaultdict(list)
    for sequence, count in sequences.items():
        if count >= 3:
            context, token = divmod(sequence, SEPARATOR)
            groups[context].append((count, words[token]))
    contexts = {}
    for context, entries in groups.items():
        far, near = divmod(context, SEPARATOR)
        key = (words[far] + " " if far else "") + words[near]
        contexts[key] = " ".join(f"{word}:{n}" for n, word in sorted(entries, reverse=True)[:64])
    output = directory / f"{language}-prefix-frequencies.json"
    temporary = output.with_suffix(".tmp")
    temporary.write_text(json.dumps({"frequency": {words[i]: n for i, n in frequencies.items()},
                                     "contexts": contexts}, ensure_ascii=False, separators=(",", ":")), "utf8")
    temporary.replace(output)
    print(language, len(frequencies), len(contexts))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("language", choices=("ru", "kk", "en"))
    train(parser.parse_args().language)
