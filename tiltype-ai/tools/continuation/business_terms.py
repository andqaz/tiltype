"""Строит индекс деловых терминов и согласованных русских словосочетаний.

Связывает формы определения со словарными формами существительного. Омонимы
разного рода и неоднозначные окончания не превращаются в уверенную замену.
"""
from collections import defaultdict
import json
from pathlib import Path


def term_contexts(lang, grammar):
    """Возвращает короткие префиксы терминов и возможные следующие словоформы."""
    phrases = json.loads(Path(__file__).with_name("business-terms.json").read_bytes())[lang]
    index = defaultdict(set)
    paradigms = defaultdict(list)
    if grammar:
        for form, (lemma, kind, codes) in grammar.items():
            paradigms[lemma, kind].append((form,codes))
    for phrase in phrases:
        words = phrase.split()
        for i in range(1,len(words)):
            context = " ".join(words[max(0,i-3):i])
            index[context].add(words[i])
        if lang != "ru" or len(words) != 2:
            continue
        adjective, noun = (grammar.get(word) for word in words)
        if not adjective or adjective[1] != 1 or not noun or noun[1] != 0:
            continue
        nominal = grammar.get(noun[0])
        genders = {code[1] for code in nominal[2] if code.startswith("0")} if nominal else set()
        for form, adj_codes in paradigms[adjective[0], 1]:
            surfaces = defaultdict(set)
            for target, codes in paradigms[noun[0], 0]:
                if any(code in adj_codes and (code[1] == "p" or code[1] in genders) for code in codes):
                    surfaces[target.replace("ё","е")].add(target)
            if len(surfaces) == 1:
                index[form].add(max(next(iter(surfaces.values())),key=lambda s:("ё" in s,s)))
    return {k: sorted(v) for k,v in index.items()}


def governed_terms(phrases, grammar):
    """Индексирует согласованные формы терминов по падежу управляющего слова."""
    paradigms = defaultdict(list)
    for form, (lemma, kind, codes) in grammar.items():
        paradigms[lemma,kind].append((form,codes))
    cases = defaultdict(lambda: defaultdict(set))
    for phrase in phrases:
        words = phrase.split()
        if len(words) != 2:
            continue
        adj, noun = (grammar.get(word) for word in words)
        if not adj or adj[1] != 1 or not noun or noun[1] != 0:
            continue
        nominal = grammar.get(noun[0])
        gender = {code[1] for code in nominal[2] if code.startswith("0")} if nominal else set()
        for adjective, codes in paradigms[adj[0],1]:
            for target, tags in paradigms[noun[0],0]:
                for tag in set(tags).intersection(codes):
                    if tag[1] in gender or tag[1] == "p":
                        cases[adjective][tag[0]].add(target)
    return {key:{case: sorted(forms) for case, forms in data.items()} for key,data in cases.items()}
