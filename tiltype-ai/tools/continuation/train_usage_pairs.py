"""Строит индекс устойчивых русских сочетаний по отдельным предложениям Tatoeba.
Сборщик словаря подключает его для проверки прогнозов, обученных на диалогах.
"""
import argparse
import gzip
import json
import re
from collections import Counter, defaultdict
from pathlib import Path


def train(corpus, destination):
    """Сохраняет частые пары контекста и продолжения с учётом разнообразия предложений."""
    words = re.compile(r"[а-яё]+")
    # Одинаковые фрагменты диалогов с разным регистром дают только одно наблюдение.
    seen = set()
    counts = defaultdict(Counter)
    dialogue = defaultdict(Counter)
    with gzip.open(corpus, "rt", encoding="utf8") as source:
        for line in source:
            row = json.loads(line)
            if row["source"] not in {"tatoeba", "ordered-turn-training"}:
                continue
            sentence = row["text"].lower().strip()
            reference = row["source"] == "tatoeba"
            if reference and sentence in seen:
                continue
            if reference:
                seen.add(sentence)
            table = counts if reference else dialogue
            for clause in re.split(r"[^а-яё \t]+", sentence):
                terms = words.findall(clause)
                for i in range(2, len(terms)):
                    table[" ".join(terms[i-2:i])][terms[i]] += 1
                    if reference and i >= 3:
                        table[" ".join(terms[i-3:i])][terms[i]] += 1
    result = {}
    for context, options in counts.items():
        total = sum(options.values())
        best = options.most_common(3)
        if context.count(" ") == 2:
            if best[0][1] >= 4 and best[0][1] / total >= 0.85:
                result[context] = {"first": best[0][0], "strong": True, "outliers": []}
            continue
        if total >= 12 and best[0][1] >= 5:
            outliers = [w for w, n in dialogue.get(context, {}).items()
                        if total >= 100 and n >= 8 and not options[w]]
            if outliers or (best[0][1] >= 10 and best[0][1] / total >= 0.6):
                result[context] = {"first": best[0][0], "strong": best[0][1] / total >= 0.6,
                                   "outliers": sorted(outliers)}
    destination.write_text(json.dumps(result, ensure_ascii=False, separators=(",", ":")), encoding="utf8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("corpus", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    train(args.corpus, args.output)
