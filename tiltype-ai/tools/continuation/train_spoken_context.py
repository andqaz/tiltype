"""Обучает таблицы продолжений на диалогах с разбиением по разговорам.

Читает OpenAssistant, Taskmaster и отдельные обучающие субтитры. Сохраняет
словоформы, подтверждённые в нескольких разговорах, для настольного Worker.
"""

import argparse
import gzip
import hashlib
import json
import re
import zipfile
from collections import Counter, defaultdict
from pathlib import Path

TOKEN = re.compile(r"[^\W\d_]+(?:['’-][^\W\d_]+)*|[^\w\s]", re.U)


def heldout(key):
    """Выделяет стабильную десятую часть разговоров до извлечения примеров."""
    return int.from_bytes(hashlib.sha256(key.encode()).digest()[:4], "big") % 10 == 0


def turns(cache, data):
    """Выдаёт язык, разговор, признак контроля, предыдущую и текущую реплики."""
    with gzip.open(cache / "oasst1-ready.jsonl.gz", "rt", encoding="utf8") as stream:
        messages = {r["message_id"]: r for r in map(json.loads, stream)
                    if r["lang"] == "ru" and not r["deleted"] and not r["synthetic"]
                    and r["review_result"] and not r.get("labels", {}).get("pii", {}).get("value", 0)}
    for row in messages.values():
        prior = messages.get(row.get("parent_id"))
        if prior:
            key = row["message_tree_id"]
            yield "ru", key, heldout(key), prior["text"], row["text"]
    with zipfile.ZipFile(cache / "taskmaster.zip") as archive:
        name = next(n for n in archive.namelist() if n.endswith("/woz-dialogs.json"))
        for doc in json.loads(archive.read(name)):
            key = doc["conversation_id"]
            for prev, cur in zip(doc["utterances"], doc["utterances"][1:]):
                if prev["speaker"] != cur["speaker"]:
                    yield "en", key, heldout(key), prev["text"], cur["text"]
    for split in ("train", "holdout"):
        with gzip.open(data / f"kk-subtitles-{split}.jsonl.gz", "rt", encoding="utf8") as stream:
            for doc in map(json.loads, stream):
                lines = doc["text"].splitlines()
                for prev, cur in zip(lines, lines[1:]):
                    yield "kk", doc["movie"], split == "holdout", prev, cur


def train(cache, data, output):
    """Записывает частые продолжения с учётом пунктуации и границ слов."""
    counts = defaultdict(lambda: defaultdict(Counter))
    documents = defaultdict(set)
    stems = defaultdict(set)
    for lang, doc, test, _, utterance in turns(cache, data):
        if test:
            continue
        tokens = TOKEN.findall(utterance.lower().replace("’", "'"))
        for i, word in enumerate(tokens):
            if not word[0].isalpha():
                continue
            if lang == "kk" and i and tokens[i-1].isalpha():
                previous = tokens[i-1]
                for size in range(2, min(5, len(previous)-2)+1):
                    key = "~" + previous[-size:]
                    counts[lang][key][word] += 1
                    docs = documents[lang, key, word]
                    if len(docs) < 3:
                        docs.add(doc)
                    roots = stems[key, word]
                    if len(roots) < 3:
                        roots.add(previous)
            for size in (1, 2, 3):
                if i < size:
                    continue
                context = tokens[i-size:i]
                if not any(t[0].isalpha() for t in context) or any(t in ".?!…" for t in context):
                    continue
                key = " ".join(context)
                counts[lang][key][word] += 1
                docs = documents[lang, key, word]
                if len(docs) < 3:
                    docs.add(doc)
    for lang, contexts in counts.items():
        records = {}
        for key, forms in contexts.items():
            word, count = forms.most_common(1)[0]
            total = forms.total()
            runner = next(iter(forms.most_common(2)[1:]), ("", 0))[1]
            if key.startswith("~") and (len(stems[key, word]) < 3 or
                    word not in {"ба", "бе", "па", "пе", "ма", "ме", "керек", "келеді"}):
                continue
            if (len(documents[lang, key, word]) >= 3 and count >= 4
                    and count >= 2 * runner and count / total >= .4):
                records[key] = [word, count, total]
        (output / f"{lang}-spoken-context.json").write_text(
            json.dumps(records, ensure_ascii=False, separators=(",", ":")), "utf8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for arg in ("cache", "data", "output"):
        parser.add_argument(arg, type=Path)
    train(**vars(parser.parse_args()))

