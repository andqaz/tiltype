"""Строит падежные варианты терминов из полных словарных парадигм pymorphy3.

Второе слово разбирается как существительное даже при омонимии с прилагательным.
Таблица используется при обучении; настольному Worker нужен только итоговый JSON.
"""
from collections import defaultdict


def extend_paradigms(phrases, terms, inflected):
    """Добавляет терминологические словоформы с согласованием числа, рода и падежа."""
    import pymorphy3
    morph = pymorphy3.MorphAnalyzer()
    cases = ("nomn","gent","datv","accs","ablt","loct")
    additions = defaultdict(lambda: defaultdict(set))
    for phrase in phrases:
        pair = phrase.split()
        if len(pair) != 2:
            continue
        adjective = next((p for p in morph.parse(pair[0]) if p.tag.POS in {"ADJF","PRTF"} and p.tag.case == "nomn"),None)
        noun = next((p for p in morph.parse(pair[1]) if p.tag.POS == "NOUN" and p.tag.case == "nomn"),None)
        if not adjective or not noun:
            continue
        for number in ("sing","plur"):
            for case_id, case in enumerate(cases):
                tags = {number,case}
                target = noun.inflect(tags)
                if number == "sing" and noun.tag.gender:
                    tags.add(noun.tag.gender)
                if case == "accs" and (number == "plur" or noun.tag.gender == "masc") and noun.tag.animacy:
                    tags.add(noun.tag.animacy)
                modifier = adjective.inflect(tags)
                if not modifier or not target:
                    continue
                for form in {modifier.word,modifier.word.replace("ё","е")}:
                    additions[form][str(case_id)].add(target.word)
    for form, slots in additions.items():
        merged = inflected.setdefault(form,{})
        for case, words in slots.items():
            merged[case] = sorted(set(merged.get(case,[])) | words)
        all_forms = {w for words in merged.values() for w in words}
        if len({w.replace("ё","е") for w in all_forms}) == 1:
            terms[form] = sorted(all_forms,key=lambda word:("ё" not in word,word))[:1]
