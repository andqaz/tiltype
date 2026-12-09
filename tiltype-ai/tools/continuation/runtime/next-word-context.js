/**
 * Сверяет продолжение после пробела с корпусом активного языка.
 * Worker использует короткий контекст только при выраженном предпочтении
 * одной словоформы. История документа и личные варианты учитываются отдельно.
 */

/** Возвращает продолжения для текста перед курсором с учётом выбранного языка. */
function contextualNextWords(text, before, preferred, history = "") {
  const clause = before.toLowerCase().split(/[.!?…\n]/u).at(-1);
  const terms = clause.match(words) ?? [];
  if (!terms.length) return suggest(text, preferred);
  let active = writerLanguages.includes(preferred) ? preferred : writerLanguages[language(clause)];
  if (!active && terms.length === 1 && history && /^[а-яё]+$/iu.test(terms[0])) {
    const prior = history.trimEnd().replace(/[.!?…]+$/u, "");
    const previous = writerLanguages[language(prior)];
    if (previous === "ru" || previous === "kk") active = previous;
  }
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
    const openings = writerLexicons[active]?.turnOpenings;
    if (decisive) {
      const ranked = openings ? rankTurnOpening(before, [leader[0]], openings, history) : [leader[0]];
      return history ? dialogueAlternatives(before, ranked, writerLexicons[active], active) : ranked;
    }
    const index = writerLexicons[active]?.nextWords;
    const choice = index ? openingNextWord(index, key, pairs, () => suggest(before.trimStart().split(/[.!?…\n]/u).at(-1).trimStart(), active)[0]) : [];
    const ranked = openings ? rankTurnOpening(before, choice, openings, history) : choice;
    return history ? dialogueAlternatives(before, ranked, writerLexicons[active], active) : ranked;
  }
  // Адаптер обучен на отдельных репликах. Для достаточно выразительной
  // реплики оцениваем текст у курсора; совпадения с документом добавит compactChoices.
  const localTurn = active === "kk" && conversationStrength >= .6 && terms.length >= 3;
  const modelText = localTurn ? before : text;
  const generated = suggest(modelText, active ?? preferred);
  const index = writerLexicons[active]?.nextWords;

  const first = generated[0]?.toLowerCase().match(words)?.[0];
  // Корпусный словарь отфильтрован по длине: короткие предлоги
  // могут отсутствовать даже у устойчивых оборотов.
  const original = !decisive || first === leader[0] || first && first.length < 4 ? generated : [leader[0], ...generated].slice(0,3);
  const verifyRank = active === "kk" ? word => supportedWordRank(modelText, active, word) : undefined;
  const corpus = blendNextWords(before, original, index, verifyRank);
  const ranked = active === "kk" && conversationStrength > 0
    ? rankConversationChoices(before, corpus, writerLexicons.kk.dialogue.transitions, conversationStrength) : corpus;
  const everyday = blendEverydayWords(before, ranked, writerLexicons[active]?.everydayWords, index, contexts);
  const opening = rankTurnOpening(before, everyday, writerLexicons[active]?.turnOpenings, history);
  const spoken = history ? rankSpokenContext(before, opening, writerLexicons[active]?.spokenContext, index) : opening;
  const alternatives = history ? dialogueAlternatives(before, spoken, writerLexicons[active], active) : spoken;
  const anchored = rankDialogueAnchors(before, history, alternatives, writerLexicons[active]);
  const topical = rankDialogueTopics(before, history, anchored, writerLexicons[active], active);
  const everydayTopic = rankHouseholdWords(before, history, topical, writerLexicons[active], active);
  // У формулы благодарности своя сочетаемость, даже внутри делового письма.
  if (active === "en" && /(?:^|\b)(?:thank you|thanks)\s+for\s+your\s+$/iu.test(before)) {
    return agreeReplyVerb(before, history, active, everydayTopic);
  }
  const office = rankOfficeContext(before,history,everydayTopic,writerLexicons[active],active);
  const business = rankBusinessWords(before, history, office, writerLexicons[active], active);
  const general = rankDocumentActions(before, history, business, writerLexicons[active], active);
  if (active === "ru") {
    const checked = checkRussianUsage(before, general, writerLexicons.ru?.usagePairs);
    const nouns = agreeRussianNouns(before, checked, writerLexicons.ru);
    const reference = rankDocumentReference(before,history,nouns,writerLexicons.ru);
    const counted = countedReplyNoun(before, history, reference, writerLexicons.ru?.grammar);
    return agreeReplyVerb(before, history, active, counted);
  }
  if (active === "en") return agreeReplyVerb(before, history, active, general);
  if (active !== "kk") return general;
  const conversation = history
    ? rankKazakhSpokenRegister(general, generated, writerLexicons.kk.spokenRegister, nextWordEvidence(index ?? {}, terms))
    : general;
  const progressive = agreeKazakhProgressive(before, kazakhTurnChoices(before, history, conversation));
  return kazakhQuestionParticles(before, agreeKazakhFinite(before, progressive, writerLexicons.kk.entries));
}
