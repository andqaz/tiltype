"""Оценивает принадлежность казахских словоформ к диалоговому регистру.

Сравнивает обучающие киносубтитры с общим корпусом. Worker использует таблицу
для выбора между уже предложенными словами, сохраняя отдельный этап согласования.
"""
import argparse
import gzip
import json
import math
import re
from collections import Counter
from pathlib import Path

WORD = re.compile(r"[^\W\d_]+(?:-[^\W\d_]+)*")


def frequencies(path: Path, stride: int) -> Counter:
    """Считает словоформы на равномерной подвыборке записей заданного файла."""
    counts = Counter()
    with gzip.open(path, "rt", encoding="utf8") as rows:
        for index, line in enumerate(rows):
            if index % stride == 0:
                counts.update(WORD.findall(json.loads(line)["text"].lower()))
    return counts


def train(data: Path, destination: Path):
    """Сохраняет сглаженное логарифмическое отношение частот в двух регистрах."""
    dialogue = frequencies(data / "kk-subtitles-train.jsonl.gz", 1)
    background = frequencies(data / "kk.jsonl.gz", 11)
    ratio = dialogue.total() / background.total()
    scores = {}
    for word in dialogue.keys() | background.keys():
        count = dialogue[word]
        expected = background[word] * ratio
        if max(count, expected) < 5:
            continue
        value = math.log((count + 4) / (expected + 4))
        if abs(value) >= .5:
            scores[word] = round(10 * max(-4, min(4, value)))
    destination.write_text(json.dumps(scores, ensure_ascii=False, sort_keys=True,
                                      separators=(",", ":")), "utf8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("data", type=Path)
    parser.add_argument("destination", type=Path)
    train(**vars(parser.parse_args()))
