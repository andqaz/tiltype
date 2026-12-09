/**
 * Выбирает продолжения, засвидетельствованные в бытовых ситуациях.
 * Использует тему диалога и полные словоформы после слов перед курсором.
 */

/** Возвращает до трёх вариантов для темы, поддержанной самой репликой или вопросом. */
function rankHouseholdWords(before, history, choices, dictionary, language) {
  const model = dictionary?.household;
  if (!model || !history) return choices;
  const tokens = text => text.toLowerCase().replace(/’/gu, "'").match(/\p{L}+(?:['-]\p{L}+)*/gu) ?? [];
  const clause = before.split(/[.!?…,;:\n]/u).at(-1);
  const words = tokens(clause);
  if (words.length < 2 || !/\p{L}\s+$/u.test(clause)) return choices;
  const topics = new Map();
  const collect = (terms, weight) => {
    for (const key of new Set(terms.map(word => word.slice(0,5)))) {
      if (!Object.hasOwn(model.labels,key)) continue;
      const topic = model.labels[key];
      topics.set(topic,(topics.get(topic) ?? 0) + weight);
    }
  };
  collect(words.slice(-12),2);
  collect(tokens(history.slice(-200)).slice(-12),1);
  const ranked = [...topics].sort((a,b) => b[1]-a[1]);
  if (!ranked.length || ranked[0][1] === ranked[1]?.[1]) return choices;
  const contexts = model.contexts[ranked[0][0]];
  const agreement = language === "ru" ? russianAgreement(before,dictionary.grammar) : undefined;
  const head = value => tokens(value)[0];
  for (const size of [2,1]) {
    const context = words.slice(-size).join(" ");
    const record = contexts[context];
    if (typeof record !== "string") continue;
    const [total,word,count,,runner] = record.split(" ");
    const share = Number(count)/(Number(total)+3);
    // Тематика помогает выбирать предметы и действия. Артикли и предлоги
    // зависят от синтаксиса и могут быть частыми в любой тематической выборке.
    if (language === "en" && /^(?:the|an?|of|to|in|on|at|for|by|and|or|with)$/u.test(word)) continue;
    if (word.length < 2 || share < (size === 2 ? .27 : .43) ||
        Number(count) < 1.6 * Number(runner ?? 0) || agreement?.(word) < 0) continue;
    if (choices.length && head(choices[0]) === word) return choices;
    const existing = choices.find(choice => head(choice) === word);
    return [existing ?? word, ...choices.filter(choice => head(choice) !== word)].slice(0,3);
  }
  return choices;
}
