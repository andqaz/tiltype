"""Дообучает остаточный выходной слой казахской модели на коротких репликах.

Основной Transformer заморожен. Экспортируются только две матрицы для
WASM-декодера. Фильтр контрольных контекстов используется для удаления
совпадений, оценочные позиции не служат обучающими примерами.
"""
import argparse
import gzip
import json
import random
import re
from collections import Counter
from pathlib import Path

import torch
from torch.nn import functional as F
from tokenizers import Tokenizer

from model import Writer

RANK = 32
LIMIT = 72
SEED = 41209
WORD = re.compile(r"[^\W\d_]+", re.UNICODE)


def records(path):
    """Читает по одной записи из сжатого JSONL."""
    with gzip.open(path, "rt", encoding="utf8") as stream:
        yield from map(json.loads, stream)


def samples(corpus, excluded_movies, protected):
    """Отбирает короткие реплики, исключая контрольные фильмы и повторы."""
    seen = set()
    result = []
    counts = Counter()

    def add(text, source):
        text = text.strip().lstrip("—–- ")
        words = tuple(WORD.findall(text.lower()))
        if not 2 <= len(words) <= 32 or words in seen or not re.search("[а-яәіңғүұқөһ]", text.lower()):
            return
        if any(words[i:i + n] in protected for n in (2, 3, 4, 5, 6)
               for i in range(len(words) - n + 1)):
            return
        seen.add(words)
        result.append((text, source))
        counts[source] += 1

    for row in records(corpus / "kk-subtitles-train.jsonl.gz"):
        if row["movie"] not in excluded_movies:
            for line in row["text"].splitlines():
                add(line, "subtitles")
    for row in records(corpus / "kk.jsonl.gz"):
        if row["source"] == "tatoeba":
            add(row["text"], "tatoeba")
    for line in (corpus / "kk-authored-conversations.txt").read_text("utf8").splitlines():
        add(line, "authored")
    return result, counts


def train(parent, corpus, movies, panels, output):
    """Обучает адаптер на признаках фиксированного чекпойнта и сохраняет веса по эпохам."""
    torch.manual_seed(SEED)
    torch.set_float32_matmul_precision("high")
    device = "cuda" if torch.cuda.is_available() else "cpu"
    snap = torch.load(parent / "weights.pt", weights_only=True, map_location="cpu")
    model = Writer(snap["vocab"], shared=True, window=snap["window"], architecture=snap["architecture"])
    model.load_state_dict(snap["weights"])
    model.requires_grad_(False)
    model.attach_adapter(4, RANK)
    model.to(device)
    tok = Tokenizer.from_file(str(parent / "tokenizer.json"))
    protected = {tuple(WORD.findall((r["before"] + r["want"]).lower())[-6:])
                 for panel in panels for r in json.loads(panel.read_text("utf8"))}
    rows, counts = samples(corpus, set(json.loads(movies.read_text("utf8"))), protected)
    random.Random(SEED).shuffle(rows)
    output.mkdir(parents=True, exist_ok=True)
    with torch.no_grad():
        states, targets = [], []
        for start in range(0, len(rows), 96):
            texts = [s for s, _ in rows[start:start + 96]]
            batch = [[4, 1, *enc.ids[:LIMIT-3], 2] for enc in tok.encode_batch(texts)]
            length = max(map(len, batch))
            ids = torch.tensor([s + [0] * (length-len(s)) for s in batch], device=device)
            left, right = ids[:, :-1], ids[:, 1:]
            x = model.words(left) + model.positions(torch.arange(length - 1, device=device))
            x = model.norm(model.blocks(x))
            keep = right >= 2
            states.append(x[keep].half())
            targets.append(right[keep])
        features, gold = torch.cat(states), torch.cat(targets)
    opt = torch.optim.AdamW(model.adapter.parameters(), lr=.0015, weight_decay=.01)
    print(device, dict(counts), len(gold), flush=True)
    for epoch in range(1, 7):
        loss_sum = 0
        for ix in torch.randperm(len(gold), device=device).split(512):
            x = features[ix].float()
            residual = model.adapter(x)
            logits = F.linear(x + residual, model.words.weight)
            loss = F.cross_entropy(logits, gold[ix]) + .04 * residual.square().mean()
            opt.zero_grad(set_to_none=True)
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.adapter.parameters(), 1)
            opt.step()
            loss_sum += float(loss.detach()) * len(ix)
        weights = [round(float(v), 7) for layer in (model.adapter[0], model.adapter[2])
                   for v in layer.weight.detach().cpu().flatten().tolist()]
        (output / f"epoch-{epoch}.json").write_text(json.dumps(weights, separators=(",", ":")), "utf8")
        print(epoch, round(loss_sum / len(gold), 4), flush=True)
    (output / "training.json").write_text(json.dumps(dict(seed=SEED, rank=RANK, rows=counts,
        tokens=len(gold), excludedMovies=len(json.loads(movies.read_text("utf8")))), indent=2), "utf8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    for name in ("parent","corpus","movies","output"):
        parser.add_argument(name, type=Path)
    parser.add_argument("panels", nargs="+", type=Path)
    args = parser.parse_args()
    train(args.parent, args.corpus, args.movies, args.panels, args.output)
