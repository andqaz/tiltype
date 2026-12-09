"""Обучает ранжирование для переписки и документных формулировок.

Отбирает предложения по лексике регистра, удаляет дубликаты и считает полные
словоформы после одного, двух и трёх слов в пределах одной клаузы. Публикует
только повторно засвидетельствованные переходы для настольного Worker.
"""
import argparse
from collections import Counter, defaultdict
import gzip
import json
from pathlib import Path
import re

from business_paradigms import extend_paradigms
from business_terms import term_contexts, governed_terms
from contract_phrases import contract_phrases
from formula_contexts import formula_contexts
from official_contexts import official_contexts
from office_contexts import build_office_contexts


WORD = re.compile(r"[^\W\d_]+(?:['’-][^\W\d_]+)*")
BREAK = re.compile(r"[.!?…,;:\n()\[\]/\d]+")
MIN_HITS = 3


def train(data: Path, official: Path, output: Path, lang: str):
    """Записывает тематические признаки и усечённые распределения словоформ."""
    seed = json.loads(Path(__file__).with_name("business-register.json").read_bytes())[lang]
    stems = {word[:5] for word in seed.split()}
    table = defaultdict(Counter)
    seen = set()
    with gzip.open(data / f"{lang}.jsonl.gz", "rt", encoding="utf8") as stream:
        for line in stream:
            row = json.loads(line)
            for clause in BREAK.split(row["text"].lower().replace("’", "'")):
                if lang == "kk":
                    clause = re.sub(r"(?<=[а-яёәғқңөұүһі])i|i(?=[а-яёәғқңөұүһі])", "і", clause)
                words = WORD.findall(clause)
                if not 3 <= len(words) <= 75:
                    continue
                marks = [i for i, word in enumerate(words) if word[:5] in stems]
                if not marks:
                    continue
                key = " ".join(words)
                if key in seen:
                    continue
                seen.add(key)
                positions = {i for mark in marks for i in range(max(1, mark-5), min(len(words), mark+7))}
                for i in positions:
                    for size in range(1, min(i,3)+1):
                        table[" ".join(words[i-size:i])][words[i]] += 1
    records = {}
    for key, forms in table.items():
        total = forms.total()
        options = forms.most_common(4)
        if options[0][1] < MIN_HITS or options[0][1]/(total+3) < .11:
            continue
        records[key] = " ".join([str(total), *(f"{word} {count}" for word, count in options if count >= 2)])
    grammar = json.loads((output.parent / "ru-grammar.json").read_bytes()) if lang == "ru" else {}
    terms = term_contexts(lang,grammar)
    phrases = json.loads(Path(__file__).with_name("business-terms.json").read_bytes())[lang]
    inflected = governed_terms(phrases,grammar) if grammar else {}
    if grammar:
        extend_paradigms(phrases, terms, inflected)
    office = build_office_contexts(official,lang,records,grammar)
    official_records = official_contexts(official,lang)
    output.write_text(json.dumps({"signals": sorted(stems), "terms": terms, "office": office, "inflected": inflected, "contexts": records, "official": official_records, "formulas": formula_contexts(official_records,grammar), "longPhrases": contract_phrases(official,lang)},
                                 ensure_ascii=False, separators=(",", ":")), "utf8")
    print(lang, len(seen), len(records))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("data", type=Path)
    parser.add_argument("official", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("lang", choices=["ru","kk","en"])
    train(**vars(parser.parse_args()))
