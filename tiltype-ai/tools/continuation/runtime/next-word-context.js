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
  const generated = suggest(text, active ?? preferred);
  const index = writerLexicons[active]?.nextWords;
  if (!decisive) return blendNextWords(before, generated, index);
  const first = generated[0]?.toLowerCase().match(words)?.[0];
  // Корпусный словарь отфильтрован по длине: короткие предлоги
  // могут отсутствовать даже у устойчивых оборотов.
  const original = first === leader[0] || first && first.length < 4 ? generated : [leader[0], ...generated].slice(0,3);
  return blendNextWords(before, original, index);
}
