"""Оценивает признаки разговорного регистра для переключения казахского адаптера.

Сопоставляет слова и окончания реплик со случайными окнами справочных статей.
Экспортированные отношения частот используются только для оценки контекста слева.
"""
import argparse
import json
import math
import random
from collections import Counter

from train_dialogue_adapter import records, samples, WORD, SEED
from pathlib import Path


def profile(corpus, movies, panels):
    """Возвращает веса признаков, подсчитанные по равному числу окон двух стилей."""
    rng = random.Random(SEED)
    held = {tuple(WORD.findall((r["before"] + r["want"]).lower())[-6:])
            for p in panels for r in json.loads(p.read_text("utf8"))}
    training, _ = samples(corpus, set(json.loads(movies.read_text("utf8"))), held)
    chat, reference = Counter(), Counter()

    def features(terms):
        return set(terms) | {"~" + term[-3:] for term in terms if len(term) >= 4}

    spans = []
    for line, _ in training:
        words = WORD.findall(line.lower())
        end = rng.randrange(1, len(words))
        terms = words[max(0, end - 8):end]
        spans.append(len(terms))
        chat.update(features(terms))
    rng.shuffle(spans)
    for row in records(corpus / "wikipedia-20231101/kk-train.jsonl.gz"):
        words = WORD.findall(row["text"].lower())
        if not spans:
            break
        if len(words) > spans[-1]:
            width = spans.pop()
            start = rng.randrange(len(words) - width)
            reference.update(features(words[start:start+width]))
    return {key:round(max(-3, min(3, math.log((chat[key]+2)/(reference[key]+2)))), 3)
            for key in sorted(chat.keys() | reference.keys())
            if chat[key]+reference[key] >= 6 and abs(chat[key]-reference[key]) >= 3}


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    for name in ("corpus", "movies", "output"):
        parser.add_argument(name, type=Path)
    parser.add_argument("panels", nargs="+", type=Path)
    a = parser.parse_args()
    a.output.write_text(json.dumps(profile(a.corpus, a.movies, a.panels),
                                  separators=(",", ":"), ensure_ascii=False), "utf8")
