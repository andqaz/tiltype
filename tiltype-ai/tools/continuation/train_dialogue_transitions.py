"""Считает разговорные переходы для казахских слов и продуктивных окончаний.

Слова из реплик получают больший вес, чем частотность в прочитанной речи KSC2.
Окончание действует как самостоятельный признак только при достаточно частом
употреблении; фильтры контрольных фраз общие с обучением адаптера.
"""
from collections import Counter, defaultdict
import argparse
import json
from pathlib import Path
import re

from train_dialogue_adapter import records, samples, WORD

CLAUSE = re.compile(r"[а-яёәіңғүұқөһ]+(?:[ \t]+[а-яёәіңғүұқөһ]+)*")


def keys(terms):
    """Возвращает словесные и суффиксные контексты перед следующим словом."""
    near = terms[-1]
    for n in range(1, min(3, len(terms)) + 1):
        yield " ".join(terms[-n:])
    for n in (2, 3, 4):
        if len(near) <= n + 1:
            continue
        suffix = "~" + near[-n:]
        yield suffix
        if len(terms) >= 2:
            yield terms[-2] + " " + suffix


def train(corpus, movies, panels, output):
    """Экспортирует частые продолжения. В знаменателе учтены все наблюдения."""
    held = {tuple(WORD.findall((r["before"]+r["want"]).lower())[-6:])
            for p in panels for r in json.loads(p.read_text("utf8"))}
    data, _ = samples(corpus, set(json.loads(movies.read_text("utf8"))), held)
    totals, natural = Counter(), Counter()
    pairs = defaultdict(Counter)
    seen = set()

    def observe(text, weight):
        normalized = tuple(WORD.findall(text.lower()))
        if normalized in seen:
            return
        seen.add(normalized)
        if weight == 1 and any(normalized[i:i+n] in held for n in (2,3,4,5,6)
                               for i in range(len(normalized)-n+1)):
            return
        for clause in CLAUSE.finditer(text.lower()):
            words = clause[0].split()
            for pos in range(1, len(words)):
                target = words[pos]
                for key in keys(words[max(0, pos-3):pos]):
                    totals[key] += weight
                    natural[key] += 1
                    pairs[key][target] += weight

    for text, source in data:
        observe(text, 4)
    for row in records(corpus / "kk.jsonl.gz"):
        if row["source"] == "ksc2-utterance":
            observe(row["text"], 1)
    table = {}
    for key,count in totals.items():
        if natural[key] < 4:
            continue
        options = pairs[key].most_common(3)
        best = options[0][1]
        if best < 4 or best/(count+6) < .12:
            continue
        table[key] = " ".join([str(count),*(f"{w} {n}" for w,n in options if n>=3)])
    output.write_text(json.dumps(table, ensure_ascii=False, separators=(",",":")), "utf8")
    print(len(data), len(seen), len(table), flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    for name in ("corpus","movies","output"):
        parser.add_argument(name, type=Path)
    parser.add_argument("panels", nargs="+", type=Path)
    a = parser.parse_args()
    train(a.corpus,a.movies,a.panels,a.output)
