"""Обучает компактный индекс словоформ по двум опорным словам в диалоге.

Источники и разбиение диалогов совпадают с train_spoken_options. Учитывает
расстояние до опорного слова и отдельно слова предыдущего собеседника.
"""
import argparse
import gzip
import json
import re
from collections import Counter, defaultdict
from pathlib import Path

from train_spoken_context import turns
from train_spoken_options import conversational_kazakh

WORDS = re.compile(r"[^\W\d_]+(?:['-][^\W\d_]+)*")
BREAK = re.compile(r"[.,;:!?…\n]")


def anchors(tokens, previous):
    """Выдаёт ключи ближайшего контекста и последней реплики собеседника."""
    last = tokens[-1]
    if len(tokens) >= 3:
        yield "=" + " ".join(tokens[-3:])
    for distance in range(2, min(6, len(tokens))):
        anchor = tokens[-distance-1]
        if len(anchor) >= 3:
            yield f"{distance}/{anchor}/{last}"
    for anchor in previous:
        yield f"?/{anchor}/{last}"


def learn(language, utterances, directory):
    """Сохраняет только устойчивое большинство из нескольких разных фраз."""
    seen = set()
    records = []
    for prior, text in utterances:
        previous = tuple(dict.fromkeys(w for w in WORDS.findall(prior.lower())[-10:] if len(w) >= 4))[-3:]
        for part in BREAK.split(text.lower().replace("’", "'")):
            words = tuple(WORDS.findall(part))
            if not 3 <= len(words) <= 35 or words in seen:
                continue
            seen.add(words)
            records.append((previous, words))
    totals = Counter()
    for previous, words in records:
        for i in range(1, len(words)):
            totals.update(anchors(words[max(0, i-6):i], previous))
    frequent = {key: count for key, count in totals.items() if count >= 4}
    del totals, seen
    following = defaultdict(Counter)
    for previous, words in records:
        for i in range(1, len(words)):
            for key in anchors(words[max(0, i-6):i], previous):
                if key in frequent:
                    following[key][words[i]] += 1
    result = {}
    for key, counts in following.items():
        word, hits = counts.most_common(1)[0]
        total = frequent[key]
        second = counts.most_common(2)
        if hits >= 4 and hits / total >= .45 and (len(second) == 1 or hits >= 2 * second[1][1]):
            result[key] = f"{word} {hits} {total}"
    (directory / f"{language}-dialogue-anchors.json").write_text(
        json.dumps(result, ensure_ascii=False, separators=(",", ":")), "utf8")


def train(cache, data, output):
    """Разделяет языки до подсчёта, ограничивая пиковый расход памяти."""
    dialogue = defaultdict(list)
    for lang, _, test, prior, line in turns(cache, data):
        if not test:
            dialogue[lang].append((prior, line))
    for lang in ("kk", "ru", "en"):
        lines = dialogue.pop(lang)
        if lang == "kk":
            lines.extend(("", line) for _, _, _, _, line in conversational_kazakh(data))
        else:
            with gzip.open(data / f"{lang}-writing.jsonl.gz", "rt", encoding="utf8") as stream:
                lines.extend(("", row["text"]) for row in map(json.loads, stream) if row["source"] == "tatoeba")
        learn(lang, lines, output)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for argument in ("cache", "data", "output"):
        parser.add_argument(argument, type=Path)
    train(**vars(parser.parse_args()))
