"""Собирает длинные документные обороты из проверяемого корпуса делового регистра.

Хранит полные словоформы для устойчивых окончаний фраз. Повтор одной и той
же клаузы в шаблонах не считается независимым наблюдением.
"""
from collections import Counter, defaultdict
from office_contexts import SPLIT, TOKENS


def contract_phrases(directory, language):
    """Возвращает однозначные продолжения контекстов от четырёх до шести слов."""
    counts = defaultdict(Counter)
    seen = set()
    for file in sorted(directory.glob(language + "-*.txt")):
        for clause in SPLIT.split(file.read_text("utf8").lower()):
            words = tuple(TOKENS.findall(clause))
            if len(words) < 5 or words in seen:
                continue
            seen.add(words)
            for i in range(4, len(words)):
                for size in range(4, min(i, 6) + 1):
                    counts[" ".join(words[i-size:i])][words[i]] += 1
    result = {}
    for key, options in counts.items():
        word, frequency = options.most_common(1)[0]
        if frequency >= 2 and frequency / options.total() >= .8:
            result[key] = word
    return result
