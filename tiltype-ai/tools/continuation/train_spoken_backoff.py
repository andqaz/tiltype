"""Обучает запасные казахские продолжения на репликах обучающих фильмов.

Worker ищет наблюдавшиеся полные словоформы по началу или окончанию
предыдущего слова, когда точное сочетание редко встречается в словарях.
"""
import argparse
import gzip
import json
import re
from collections import Counter, defaultdict
from pathlib import Path


def train(source: Path, destination: Path):
    """Сохраняет частые продолжения, подтверждённые несколькими фильмами."""
    counts = defaultdict(Counter)
    documents = defaultdict(set)
    with gzip.open(source, "rt", encoding="utf8") as rows:
        for row in map(json.loads, rows):
            for line in row["text"].lower().splitlines():
                tokens = re.findall(r"[^\W\d_]+|[^\w\s]", line)
                for previous, word in zip(tokens, tokens[1:]):
                    if len(previous) < 3 or not previous.isalpha() or not word.isalpha():
                        continue
                    keys = ["=" + previous]
                    if len(previous) >= 5:
                        keys.extend(["^" + previous[:4], "~" + previous[-3:]])
                    for key in keys:
                        counts[key][word] += 1
                        documents[key, word].add(row["movie"])
    result = {}
    for key, forms in counts.items():
        total = sum(forms.values())
        options = [f"{word} {n}" for word, n in forms.most_common(5)
                   if n >= 3 and len(documents[key, word]) >= 2 and n / (total + 4) >= .035]
        if options:
            result[key] = " ".join([str(total), *options])
    destination.write_text(json.dumps(result, ensure_ascii=False, separators=(",", ":")), "utf8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("destination", type=Path)
    train(**vars(parser.parse_args()))
