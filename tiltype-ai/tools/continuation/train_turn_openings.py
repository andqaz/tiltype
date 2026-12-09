"""Обучает распределение первых слов реплики для настольного прогнозирования.
Учитывает только начало высказывания и сохраняет число независимых примеров.
"""
import argparse
import gzip
import hashlib
import json
import re
from collections import Counter, defaultdict
from pathlib import Path

SOURCES = {"tatoeba", "ksc2-utterance", "taskmaster-dialogue", "oasst-training-threads"}
WORD = r"[^\W\d_]+(?:['-][^\W\d_]+)*"
OPENING = re.compile(rf"{WORD}(?:[ \t]+{WORD}){{1,3}}")


def train(corpus, language, output):
    """Записывает компактный индекс первых трёх позиций с частотами продолжений."""
    paths = [corpus / f"{language}.jsonl.gz"]
    if language == "kk":
        paths.append(corpus / "kk-subtitles-train.jsonl.gz")
    counts = defaultdict(Counter)
    seen = set()
    short_counts = Counter()
    for path in paths:
        with gzip.open(path, "rt", encoding="utf8") as source:
            for line in source:
                row = json.loads(line)
                if path == paths[0] and row["source"] not in SOURCES:
                    continue
                for turn in row["text"].splitlines():
                    turn = turn.lower().strip(" \t—–-«»\".!?").replace("’", "'")
                    match = OPENING.match(turn)
                    if not match:
                        continue
                    signature = hashlib.blake2b(turn.encode(), digest_size=12).digest()
                    # Короткие самостоятельные ответы часто повторяются дословно.
                    # Ограничиваем вклад одной формулировки, сохраняя её признак завершённости.
                    if match.end() == len(turn) and short_counts[signature] < 3:
                        short_counts[signature] += 1
                        terms = match[0].split()
                        counts["!" + " ".join(terms[:-1])][terms[-1]] += 1
                    if signature in seen:
                        continue
                    seen.add(signature)
                    terms = match[0].split()
                    for i in range(1, len(terms)):
                        counts[" ".join(terms[:i])][terms[i]] += 1
    index = {}
    for key, options in counts.items():
        total = sum(options.values())
        leading = options.most_common(2)
        word, count = leading[0]
        if len(word) >= 2 and count >= 3 and count >= .2 * total:
            runner = leading[1][1] if len(leading) > 1 else 0
            index[key] = f"{total} {word} {count} {runner}"
    output.write_text(json.dumps(index, ensure_ascii=False, separators=(",", ":")), "utf8")
    print(language, len(seen), len(index), flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("corpus", type=Path)
    parser.add_argument("language", choices=("ru","kk","en"))
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    train(args.corpus, args.language, args.output)
