/**
 * Сверяет продолжение после пробела с корпусом активного языка.
 * Worker использует короткий контекст только при выраженном предпочтении
 * одной словоформы. История документа и личные варианты учитываются отдельно.
 */

/** Возвращает продолжения для текста перед курсором с учётом выбранного языка. */
function contextualNextWords(text, before, preferred) {
  const clause = before.toLowerCase().split(/[.!?…\n]/u).at(-1);
  const terms = clause.match(words) ?? [];
  if (!terms.length) return suggest(text, preferred);
  const active = writerLanguages.includes(preferred) ? preferred : writerLanguages[language(clause)];
  const contexts = writerLexicons[active]?.contexts;
  const key = terms.slice(-2).join(" ");
  const record = contexts?.[key];
  const pairs = typeof record === "string" ? record.split(" ").map(entry => entry.split(":")) : [];
  const [leader, runnerUp] = pairs;
  // Усечённый частотный список скрывает редкие слова. Даже единственный
  // кандидат требует нескольких независимых употреблений в корпусе.
  const count = Number(leader?.[1] ?? 0);
  const short = terms.length === 1;
  const decisive = count >= (short ? 20 : 6) && count >= (short ? 4 : 3) * Number(runnerUp?.[1] ?? 1);
  if (short) {
    if (decisive) return [leader[0]];
    const index = writerLexicons[active]?.nextWords;
    return index ? openingNextWord(index, key, pairs, () => suggest(before.trimStart().split(/[.!?…\n]/u).at(-1).trimStart(), active)[0]) : [];
  }
  // Адаптер обучен на отдельных репликах. Для достаточно выразительной
  // реплики оцениваем текст у курсора; совпадения с документом добавит compactChoices.
  const localTurn = active === "kk" && conversationStrength >= .6 && terms.length >= 3;
  const generated = suggest(localTurn ? before : text, active ?? preferred);
  const index = writerLexicons[active]?.nextWords;

  const first = generated[0]?.toLowerCase().match(words)?.[0];
  // Корпусный словарь отфильтрован по длине: короткие предлоги
  // могут отсутствовать даже у устойчивых оборотов.
  const original = !decisive || first === leader[0] || first && first.length < 4 ? generated : [leader[0], ...generated].slice(0,3);
  const general = blendNextWords(before, original, index);
  const ranked = active === "kk" && conversationStrength > 0
    ? rankConversationChoices(before, general, writerLexicons.kk.dialogue.transitions, conversationStrength) : general;
  return active === "kk" ? agreeKazakhProgressive(before, ranked) : ranked;
}
