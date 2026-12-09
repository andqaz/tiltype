"""Извлекает устойчивые пары слов по нормализованным контекстам официального корпуса.

Агрегирует уже проверенные частоты исходных словосочетаний. Сохраняет
окончание последнего слова и полную форму продолжения для настольного Worker.
"""
from collections import Counter, defaultdict


def formula_contexts(records, grammar):
    """Возвращает доминирующие продолжения, общие для вариантов одного контекста."""
    counts = defaultdict(Counter)
    variants = defaultdict(set)
    for context, record in records.items():
        words = context.split()
        if len(words) < 2:
            continue
        key = " ".join([*(grammar.get(word, [word])[0][:5] for word in words[:-1]), words[-1]])
        variants[key].add(context)
        total, *pairs = record.split()
        counts[key][""] += int(total)
        for word, count in zip(pairs[::2], pairs[1::2]):
            counts[key][word] += int(count)
    result = {}
    for key, forms in counts.items():
        total = forms.pop("")
        word, count = forms.most_common(1)[0]
        if len(variants[key]) >= 2 and count >= 4 and count / total >= .65:
            result[key] = word
    return result
