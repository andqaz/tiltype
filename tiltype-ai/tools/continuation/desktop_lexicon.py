"""Собирает словарь настольного движка из частотных списков и таблиц TilType.

Оставляет только буквенные словоформы и компактные контекстные записи.
Выход загружается рабочим потоком при инициализации подсказок.
"""

import json
import re
from pathlib import Path

ALPHABETS = {"ru": "а-яё", "kk": "а-яёәғқңөұүһі", "en": "a-z"}
MAX_FORMS = 150_000


def build_lexicon(directory: Path, language: str, weight_hash: str = "") -> str:
    """Возвращает JSON для языка из ресурсов plugin/dictionaries."""
    word = re.compile(f"[{ALPHABETS[language]}]+").fullmatch
    forms = list(dict.fromkeys(
        value for value in (directory / f"{language}.txt").read_text("utf-8").splitlines()
        if word(value)
    ))[:MAX_FORMS]
    source = json.loads((directory / f"predict-{language}.json").read_text("utf-8"))
    phrases = {
        context: value.lower()
        for context, value in source.items()
        if 2 <= len(context.split()) <= 3
        and all(word(term) for term in context.split())
        and word(value.lower())
        and len(value) >= 4
    }
    counts_path = directory / f"{language}-word-context.json"
    pairs = {}
    if language != "en":
        for key, counts in json.loads(counts_path.read_text("utf-8")).items():
            left, _, prefix = key.partition("/")
            if not word(left) or len(prefix) != 3:
                continue
            options = [
                [value, count] for value, count in sorted(counts.items(), key=lambda item: -item[1])
                if count >= 3 and word(value) and value.startswith(prefix)
            ][:8]
            if options:
                pairs[key] = options
    usage = json.loads((directory / f"{language}-prefix-frequencies.json").read_text("utf-8"))
    usage["business"] = json.loads((directory / f"{language}-business.json").read_text("utf8"))
    usage["household"] = json.loads((directory / f"{language}-household.json").read_text("utf8"))
    usage["turnOpenings"] = json.loads((directory / f"{language}-turn-openings.json").read_text("utf8"))
    usage["everydayWords"] = json.loads((directory / f"{language}-everyday.json").read_text("utf8"))
    usage["dialogueTopics"] = json.loads((directory / f"{language}-dialogue-topics.json").read_text("utf8"))
    usage["clauseLeaders"] = json.loads((directory / f"{language}-clause-leaders.json").read_text("utf8"))
    usage["dialogueAnchors"] = json.loads((directory / f"{language}-dialogue-anchors.json").read_text("utf8"))
    usage["spokenOptions"] = json.loads((directory / f"{language}-spoken-options.json").read_text("utf8"))
    usage["spokenContext"] = json.loads((directory / f"{language}-spoken-context.json").read_text("utf8"))
    usage["nextWords"] = json.loads((directory / f"{language}-next-words.json").read_text("utf-8-sig"))
    if language == "kk":
        usage["spokenRegister"] = json.loads((directory / "kk-spoken-register.json").read_text("utf8"))
        usage["spokenBackoff"] = json.loads((directory / "kk-spoken-backoff.json").read_text("utf8"))
    if language == "kk" and weight_hash:
        dialogue = json.loads((directory / "kk-dialogue-adapter.json").read_text("utf8"))
        if dialogue["baseSha256"] == weight_hash:
            usage["dialogue"] = dialogue
    if language == "ru":
        usage["usagePairs"] = json.loads((directory / "ru-usage-pairs.json").read_text("utf8"))
        usage["nounFrames"] = json.loads((directory / "ru-noun-frames.json").read_text("utf8"))
        usage["grammar"] = json.loads((directory / "ru-grammar.json").read_text("utf-8"))
    return json.dumps(
        {"words": "\n".join(forms), "phrases": phrases, "pairs": pairs, **usage},
        ensure_ascii=False,
        separators=(",", ":"),
    )
