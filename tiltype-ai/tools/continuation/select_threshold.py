"""Выбирает общий порог длины подсказки для трёх языков по отложенной разработческой панели.

Читает отчёты evaluate.py. Приоритет имеют совпадения трёх слов и целых
окончаний; при равенстве учитываются экономия набора и преждевременные точки.
"""

import argparse
import json
from pathlib import Path


def select_threshold(folder: Path, experiment: str) -> float:
    """Возвращает порог по равным по размеру панелям русского, казахского и английского."""
    dev = json.loads((folder / "development-inputs.json").read_text("utf8"))
    test = json.loads((folder / "test-inputs.json").read_text("utf8"))
    test_docs = {(r["lang"], r["source"], r["doc"]) for r in test}
    blocked = {r["id"] for r in test}
    blocked.update(
        r["id"] for r in dev if (r["lang"], r["source"], r["doc"]) in test_docs
    )
    from collections import Counter

    from evaluate import score

    scores = {}
    for threshold in (0.12, 0.20, 0.30):
        totals = []
        for lang in ("ru", "kk", "en"):
            path = folder / f"development-{lang}-{experiment}-auto-{threshold:.2f}.json"
            t = Counter()
            for row in json.loads(path.read_text("utf8"))["rows"]:
                if row["id"] not in blocked:
                    t.update(score(row["model"], row["gold"]))
            totals.append(t)
        scores[threshold] = (
            sum(t["three"] + t["sentence"] for t in totals),
            sum(t["keys"] for t in totals),
            -sum(t["early_stop"] for t in totals),
        )
    return max(scores, key=scores.__getitem__)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("folder", type=Path)
    parser.add_argument("experiment")
    args = parser.parse_args()
    print(select_threshold(args.folder, args.experiment))
