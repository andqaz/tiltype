"""Небольшой причинный Transformer для локального продолжения текста.

У каждого языка свои обучаемые веса и BPE. Предсказание выполняется только
по левым позициям последовательности, последний слой разделяет веса с эмбеддингом.
"""

import torch
import torch.nn.functional as F
from torch import nn

WIDTH = 192
HEADS = 6
LAYERS = 4
WINDOW = 128


class Block(nn.Module):
    """Один блок причинного внимания и нелинейного преобразования."""

    def __init__(self, width=WIDTH, heads=HEADS):
        super().__init__()
        self.heads = heads
        self.norm1 = nn.LayerNorm(width)
        self.norm2 = nn.LayerNorm(width)
        self.qkv = nn.Linear(width, 3 * width, bias=False)
        self.out = nn.Linear(width, width, bias=False)
        self.ff = nn.Sequential(
            nn.Linear(width, 3 * width),
            nn.GELU(approximate="tanh"),
            nn.Linear(3 * width, width),
        )

    def forward(self, x):
        """Считает признаки позиций без доступа к будущим токенам."""
        b, t, width = x.shape
        q, k, v = (
            self.qkv(self.norm1(x))
            .reshape(b, t, 3, self.heads, width // self.heads)
            .permute(2, 0, 3, 1, 4)
            .unbind()
        )
        attention = F.scaled_dot_product_attention(q, k, v, is_causal=True)
        x = x + self.out(attention.transpose(1, 2).reshape(b, t, width))
        return x + self.ff(self.norm2(x))


class Writer(nn.Module):
    """Возвращает оценки следующего подслова для каждого левого контекста."""

    def __init__(self, vocab, shared=False, window=WINDOW, architecture=None):
        super().__init__()
        width, heads, layers = architecture or (
            (256, 8, 6) if shared else (WIDTH, HEADS, LAYERS)
        )
        self.words = nn.Embedding(vocab, width)
        if shared:
            self.language_head = nn.Sequential(
                nn.Linear(width, 64), nn.GELU(), nn.Linear(64, 3)
            )
        self.positions = nn.Embedding(window, width)
        self.blocks = nn.Sequential(*(Block(width, heads) for _ in range(layers)))
        self.norm = nn.LayerNorm(width)
        for p in self.parameters():
            if p.ndim > 1:
                nn.init.normal_(p, std=0.02)

    def attach_adapter(self, tag, rank):
        """Добавляет остаточную поправку для строк с выбранной языковой меткой."""
        width = self.words.embedding_dim
        self.adapter_tag = tag
        self.adapter = nn.Sequential(
            nn.Linear(width, rank, bias=False),
            nn.GELU(),
            nn.Linear(rank, width, bias=False),
        )
        nn.init.zeros_(self.adapter[-1].weight)

    def forward(self, ids, last_positions=None):
        """Принимает B×T индексов, где T не превышает WINDOW."""
        x = self.words(ids) + self.positions(
            torch.arange(ids.shape[1], device=ids.device)
        )
        x = self.blocks(x)
        if last_positions is not None:
            x = x[torch.arange(len(ids), device=ids.device), last_positions]
        x = self.norm(x)
        if hasattr(self, "adapter"):
            active = ids[:, 0] == self.adapter_tag
            if active.any():
                x = x.clone()
                x[active] = x[active] + self.adapter(x[active]).to(x.dtype)
        return F.linear(x, self.words.weight)

    def language_logits(self, ids):
        """Оценивает язык по недавним подсловам через общие эмбеддинги без языковой подсказки."""
        mask = ids >= 6
        relative = mask.cumsum(1) - mask.sum(1, keepdim=True)
        weight = (0.78 ** relative.neg()).masked_fill(~mask, 0)
        pooled = (self.words(ids) * weight.unsqueeze(-1)).sum(1) / weight.sum(
            1, keepdim=True
        ).clamp_min(1)
        return self.language_head(pooled)
