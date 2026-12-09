"""Обучает частотные продолжения в бытовых темах на исходных предложениях.

Список тематических признаков общий для обучения и Worker. В записи хранятся
полные словоформы после одного или двух слов, а также размер выборки.
"""
import argparse
import gzip
import json
import re
from collections import Counter, defaultdict
from pathlib import Path

WORDS = re.compile(r"[^\W\d_]+(?:[-'’][^\W\d_]+)*|[^\w\s]")
MIN_COUNT = 3


def domain_terms(groups):
    """Отображает начало слова в тему, исключая неоднозначные признаки."""
    labels = defaultdict(set)
    for topic, group in enumerate(groups):
        for word in group.split():
            labels[word[:5]].add(topic)
    return {key: next(iter(topics)) for key, topics in labels.items() if len(topics) == 1}


def train(data: Path, output: Path, lang: str):
    """Собирает тематические условные частоты и записывает компактный индекс."""
    groups = json.loads(Path(__file__).with_name("household-domains.json").read_bytes())[lang]
    labels = domain_terms(groups)
    tables = [defaultdict(Counter) for _ in groups]
    files = [data / f"{lang}.jsonl.gz"]
    if lang == "kk":
        files.append(data / "kk-subtitles-train.jsonl.gz")
    for path in files:
        with gzip.open(path, "rt", encoding="utf8") as rows:
            for line in rows:
                row = json.loads(line)
                if row.get("source") not in {None, "tatoeba", "ksc2-utterance", "matreshka-dialogue", "ordered-turn-training"}:
                    continue
                for sentence in row["text"].lower().splitlines():
                    words = WORDS.findall(sentence.replace("’", "'"))
                    topics = {labels[word[:5]] for word in words if word[:5] in labels}
                    for topic in topics:
                        records = tables[topic]
                        for i in range(1,len(words)):
                            if not words[i][0].isalpha() or not words[i-1][0].isalpha():
                                continue
                            records[words[i-1]][words[i]] += 1
                            if i >= 2 and words[i-2][0].isalpha():
                                records[" ".join(words[i-2:i])][words[i]] += 1
    encoded = []
    for table in tables:
        result = {}
        for context, forms in table.items():
            total = forms.total()
            best = forms.most_common(5)
            if best[0][1] < MIN_COUNT or best[0][1] / (total + 3) < .12:
                continue
            result[context] = " ".join([str(total), *(f"{word} {count}" for word, count in best if count >= 2)])
        encoded.append(result)
    output.write_text(json.dumps({"labels": labels, "contexts": encoded}, ensure_ascii=False,
                                 separators=(",", ":")), "utf8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("data", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("lang", choices=["kk","ru","en"])
    train(**vars(parser.parse_args()))
