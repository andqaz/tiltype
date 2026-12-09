"""Обучает распределения следующих слов для расширения тройки настольного Worker.

Использует разбиение по диалогам из train_spoken_context, удаляет повторы реплик
и сохраняет несколько полных словоформ для каждого частого контекста.
"""
import argparse
import json
import gzip
import re
from itertools import chain
from collections import Counter, defaultdict
from pathlib import Path

from train_spoken_context import TOKEN, turns


def conversational_kazakh(data: Path):
    """Выбирает короткие фразы с признаками обращения из обучающей части KSC2."""
    cues = re.compile(r"\b(?:мен|сен|сіз|сендер|біз|маған|саған|сізге|менің|сенің|сіздің|рахмет|рақмет|кешіріңіз|өтінемін|жарайды|сәлем)\b|(?:сың|сің|айық|ейік|йық|йік|шыңыз|ші)\b", re.I)
    with gzip.open(data / "kk.jsonl.gz", "rt", encoding="utf8") as stream:
        for row in map(json.loads, stream):
            text = row["text"]
            if row["source"] == "tatoeba" or (row["source"] == "ksc2-utterance"
                    and len(text) <= 220 and cues.search(text)):
                yield "kk", "", False, "", text


def train(cache: Path, data: Path, output: Path) -> None:
    """Записывает таблицы частот по языкам, не используя контрольные разговоры."""
    counts = defaultdict(lambda: defaultdict(Counter))
    seen = set()
    for lang, _, test, _, utterance in chain(turns(cache, data), conversational_kazakh(data)):
        if test:
            continue
        for line in utterance.splitlines():
            tokens = tuple(TOKEN.findall(line.lower().replace("’", "'")))
            if (lang, tokens) in seen:
                continue
            seen.add((lang, tokens))
            for i, word in enumerate(tokens):
                if not word[0].isalpha():
                    continue
                for n in range(1, min(i, 3) + 1):
                    context = tokens[i-n:i]
                    if any(t in ".?!…" for t in context):
                        break
                    if any(t[0].isalpha() for t in context):
                        counts[lang][" ".join(context)][word] += 1
                if lang == "kk" and i and tokens[i-1].isalpha():
                    last = tokens[i-1]
                    if i >= 3 and tokens[i-3].isalpha() and tokens[i-2].isalpha():
                        counts[lang][tokens[i-3] + " * " + last][word] += 1
                    for size in range(3, min(5, len(last)-2)+1):
                        counts[lang]["~" + last[-size:]][word] += 1
    for lang, contexts in counts.items():
        records = {}
        for context, forms in contexts.items():
            total = forms.total()
            options = [(word,count) for word,count in forms.most_common(5)
                       if count >= (4 if context.startswith("~") else 2) and count/(total+4) >= .025]
            if options:
                records[context] = " ".join([str(total), *(f"{w} {n}" for w,n in options)])
        (output / f"{lang}-spoken-options.json").write_text(
            json.dumps(records, ensure_ascii=False, separators=(",", ":")), "utf8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("cache", "data", "output"):
        parser.add_argument(name, type=Path)
    train(**vars(parser.parse_args()))
