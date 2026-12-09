"""Извлекает деловые продолжения по теме и разнесённым словам документа.

Учитывает терминологию подразделений и контекст до курсора. Полные словоформы
цели хранятся отдельно от нормализованного контекста. В повторяющихся пунктах
одинаковая последовательность учитывается один раз в официальном корпусе.
"""
import json
import re
from collections import Counter, defaultdict
from pathlib import Path

TOKENS = re.compile(r"[^\W\d_]+(?:['’-][^\W\d_]+)*")
SPLIT = re.compile(r"[.!?…,;:\n()\[\]/\d]+")


def build_office_contexts(directory, lang, general, grammar):
    """Возвращает тематические и разреженные контексты с оценками частот."""
    groups = json.loads(Path(__file__).with_name("business-topics.json").read_bytes())[lang]
    labels = defaultdict(set)
    for group, seeds in enumerate(groups):
        for seed in seeds.split():
            labels[seed[:4]].add(group)
    labels = {k:next(iter(ids)) for k,ids in labels.items() if len(ids)==1}
    table = defaultdict(Counter)

    def family(word):
        form = grammar.get(word)
        return form[0][:6] if form else word[:6]

    def observe(words, target, count, topics):
        for size in (1,2):
            if len(words) < size:
                continue
            for topic in topics:
                table[f"{topic}/" + " ".join(words[-size:])][target] += count
        if len(words) >= 2:
            table["~" + family(words[-2]) + "/" + words[-1]][target] += count
        if len(words) >= 3:
            for anchor in {family(word) for word in words[-7:-2] if len(word)>=4}:
                table["*" + anchor + "/" + words[-1]][target] += count

    # Общие частоты уже посчитаны на больших корпусах. Берём только триграммные
    # контексты, иначе один и тот же переход учитывался бы до трёх раз.
    for key, record in general.items():
        words = key.split()
        if len(words) != 3:
            continue
        parts = record.split()
        for target, count in zip(parts[1::2],parts[2::2]):
            topics = {labels[w[:4]] for w in [*words,target] if w[:4] in labels}
            observe(words,target,int(count),topics)
    seen = set()
    for path in sorted(directory.glob(lang+"-*.txt")):
        for clause in SPLIT.split(path.read_text("utf8").lower()):
            if lang=="kk":
                clause = re.sub(r"(?<=[а-яёәғқңөұүһі])i|i(?=[а-яёәғқңөұүһі])","і",clause)
            words = tuple(TOKENS.findall(clause))
            if len(words)<3 or words in seen:
                continue
            seen.add(words)
            for i in range(1,len(words)):
                topics={labels[w[:4]] for w in words[max(0,i-7):i+4] if w[:4] in labels}
                observe(words[max(0,i-7):i],words[i],1,topics)
    records = {}
    for key, values in table.items():
        best = values.most_common(3)
        total=values.total()
        if best[0][1]>=3 and best[0][1]/(total+4)>=.22:
            records[key]=" ".join([str(total),*(f"{w} {n}" for w,n in best if n>=2)])
    return {"labels":labels,"records":records}
