"""Извлекает русские предложные группы из обучающих предложений.

Объединяет склонения одного определения и наблюдавшиеся места хранения,
направления и источники. Worker восстанавливает окончание по грамматике.
"""
import argparse
import gzip
import json
import re
from collections import Counter, defaultdict
from pathlib import Path

# Лица и виды глагола объединяются по началу основы до окончания.
ACTIONS = ("достан вытащ вытаск вынул вынес вынесл вынесен забер забра взял возьм "
           "убер убра полож положи клад клал кладу постав ставил ставлю засун "
           "хран лежит лежал лежат лежал спря пряч наход нашёл нашла найди "
           "ищу ищет ищем ищут поищ ищи поиск посмот заглян остав повес висит").split()
PREPOSITIONS = {"из", "в", "на", "с", "со", "под", "над", "за", "перед", "около", "возле", "к"}
WORD = re.compile(r"[а-яё]+|[^\w\s]")


def train(data: Path, dictionaries: Path):
    """Записывает частоты лемм существительных в засвидетельствованных конструкциях."""
    forms = json.loads((dictionaries / "ru-grammar.json").read_bytes())
    counts = defaultdict(Counter)
    with gzip.open(data / "ru.jsonl.gz", "rt", encoding="utf8") as stream:
        for line in stream:
            row = json.loads(line)
            if row["source"] not in {"tatoeba", "ordered-turn-training", "matreshka-dialogue"}:
                continue
            for clause in re.split(r"[.!?,;:\n]", row["text"].lower()):
                words = WORD.findall(clause)
                for i in range(2, len(words)):
                    prep = words[i-2]
                    if prep not in PREPOSITIONS:
                        continue
                    adj, noun = forms.get(words[i-1]), forms.get(words[i])
                    if not adj or adj[1] != 1 or not noun or noun[1] != 0:
                        continue
                    lemma = noun[0]
                    counts[prep + "/" + adj[0]][lemma] += 1
                    if any(word.startswith(tuple(ACTIONS)) for word in words[max(0,i-10):i-2]):
                        counts["@" + adj[0]][lemma] += 1
                        counts["@" + prep + "/" + adj[0]][lemma] += 1
    contexts = {}
    for key, options in counts.items():
        pairs = options.most_common(6)
        if pairs[0][1] >= 2:
            contexts[key] = " ".join([str(options.total()), *(f"{w} {n}" for w,n in pairs if n >= 2)])
    (dictionaries / "ru-noun-frames.json").write_text(json.dumps(
        {"actions": ACTIONS, "contexts": contexts}, ensure_ascii=False, separators=(",", ":")), "utf8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("data", type=Path)
    parser.add_argument("dictionaries", type=Path)
    train(**vars(parser.parse_args()))
