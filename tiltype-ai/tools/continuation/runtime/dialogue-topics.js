/**
 * Уточняет тему продолжения по словам текущей реплики и собеседника.
 * Близость основ влияет на ранг. В редактор попадает полная словоформа
 * из декодера или из наблюдавшегося перехода после тех же слов.
 */

/** Выбирает тематически подтверждённый вариант среди возможных продолжений. */
function rankDialogueTopics(before, history, choices, dictionary, language) {
  if (!history || !dictionary?.dialogueTopics || !choices.length) return choices;
  const wordsOf = text => text.toLowerCase().match(/\p{L}+(?:['’-]\p{L}+)*/gu) ?? [];
  const terms = wordsOf(before.split(/[.!?…\n]/u).at(-1)).slice(-8);
  if (!terms.length) return choices;
  // Тематическая близость не определяет лицо сказуемого и тип предложения.
  // Сохраняем уже выбранный длительный глагол или явный вопрос модели.
  if (language === "kk" && (
    /п$/u.test(terms.at(-1)) && /^(?:жатыр|отыр|жүр|тұр)(?:мын|мін|мыз|міз|сың|сің|сыз|сіз|сыңдар|сіңдер|сыздар|сіздер)?(?![\p{L}-])/u.test(choices[0]) ||
    /^[бпм][ае]\?$/u.test(choices[0])
  )) return choices;
  const context = new Map();
  const collect = (words, weight) => {
    for (const word of words) {
      const family = word.slice(0,5);
      if (family.length < 3 || context.has(family)) continue;
      const entry = dictionary.dialogueTopics[family];
      if (typeof entry === "string") context.set(family, {entry, weight});
    }
  };
  // Ближайшее сочетание уже учтено в частотах переходов. Для длинной
  // реплики тему определяют более ранние слова и ответ собеседника.
  const separateTopic = language === "ru" && terms.length >= 4;
  collect(terms.slice(0, separateTopic ? -3 : -1), 1);
  collect(wordsOf(history.slice(-250)).slice(-9), .85);
  if (!separateTopic) collect(terms.slice(-1), .65);
  if (!context.size) return choices;
  const support = new Map();
  const originals = new Map();
  const head = text => wordsOf(text)[0];
  for (const choice of choices) {
    const word = head(choice);
    if (word && !originals.has(word)) originals.set(word, choice);
  }
  for (let size = Math.min(3,terms.length); size >= 1; size--) {
    const key = terms.slice(-size).join(" ");
    for (const index of [dictionary.spokenOptions, dictionary.nextWords, dictionary.everydayWords]) {
      const record = index?.[key];
      if (typeof record !== "string") continue;
      const [total, ...pairs] = record.split(" ");
      for (let i=0; i<pairs.length; i+=2) {
        const word = pairs[i].toLowerCase();
        const score = Math.min(.6, Number(pairs[i+1]) / (Number(total)+4) * size);
        if (score >= .05) support.set(word, Math.max(support.get(word) ?? 0,score));
      }
    }
  }
  const topic = new Map();
  for (const {entry, weight} of context.values()) {
    const pairs = entry.split(" ");
    for (let i=0; i<pairs.length; i+=2) {
      const value = Number(pairs[i+1]) * weight / 10;
      topic.set(pairs[i], Math.max(topic.get(pairs[i]) ?? 0,value));
    }
  }
  const lead = head(choices[0]);
  // Явное повторение предмета разговора сильнее случайной ассоциации.
  if (language !== "kk" && lead?.length >= 5 && wordsOf(history.slice(-350)).some(word => word.startsWith(lead.slice(0,5)))) return choices;
  const rankScore = (word, rank) => ([.65,.15,.08][rank] ?? 0) +
    (support.get(word) ?? 0) + .32 * (topic.get(word.slice(0,5)) ?? 0);
  const scores = [...new Set([...originals.keys(),...support.keys()])].map(word => ({
    word, value:rankScore(word, choices.findIndex(choice => head(choice) === word))
  })).sort((a,b)=>b.value-a.value);
  const best = scores[0];
  if (!best || best.word === lead || !topic.has(best.word.slice(0,5)) ||
      best.value < rankScore(lead, 0) + .18) return choices;
  // Не заменяем надёжное дословное сочетание из нескольких слов одной связью по теме.
  const exact = nextWordEvidence(dictionary.nextWords ?? {},terms);
  if (exact?.size >= 2 && exact.options[0]?.word.toLowerCase() === lead && exact.options[0].share >= .45) return choices;
  return [originals.get(best.word) ?? best.word, ...choices.filter(choice=>head(choice)!==best.word)].slice(0,3);
}
