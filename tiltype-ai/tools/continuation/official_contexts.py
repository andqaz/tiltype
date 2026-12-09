"""Собирает словосочетания из официальных текстов для настольного ранжирования.

Проверяет контрольные суммы извлечённых текстов по манифесту источников.
Выход используется вместе с обученным общим деловым словарём.
"""
from collections import Counter, defaultdict
import hashlib
import json
from pathlib import Path
import re


def official_contexts(directory: Path, lang: str):
    """Возвращает распределения продолжений после одного, двух и трёх слов."""
    sources = json.loads(Path(__file__).with_name("business-sources.json").read_bytes())
    counts = defaultdict(Counter)
    seen = set()
    for source in sources:
        if source["lang"] != lang:
            continue
        raw = (directory / source["file"]).read_bytes()
        if hashlib.sha256(raw).hexdigest() != source["sha256"]:
            raise ValueError("Source checksum mismatch: " + source["file"])
        for clause in re.split(r"[.!?…,;:\n()\[\]/\d]+", raw.decode("utf8").lower()):
            if lang == "kk":
                # В старых электронных актах латинская i встречается внутри
                # кириллического слова. Английские обозначения оставляем отдельно.
                clause = re.sub(r"(?<=[а-яёәғқңөұүһі])i|i(?=[а-яёәғқңөұүһі])", "і", clause)
            words = tuple(re.findall(r"[^\W\d_]+(?:['’-][^\W\d_]+)*",clause))
            if len(words) < 3 or words in seen:
                continue
            seen.add(words)
            for i in range(1,len(words)):
                for size in range(1,min(i,3)+1):
                    counts[" ".join(words[i-size:i])][words[i]] += 1
    records = {}
    for key, forms in counts.items():
        options = forms.most_common(4)
        if options[0][1] < 2:
            continue
        records[key] = " ".join([str(forms.total()), *(f"{w} {n}" for w,n in options if n >= 2)])
    return records
