/**
 * Сопоставляет возможные разборы русских слов с предлогом и определением
 * перед курсором. Омонимичные формы сохраняют все словарные разборы.
 */
const governedCases = {
  без:"1", для:"1", до:"1", из:"1", от:"1", около:"1", после:"1", возле:"1", у:"1",
  к:"2", ко:"2", благодаря:"2", вопреки:"2", согласно:"2",
  через:"3", перед:"4", над:"4", между:"14", при:"5", об:"35", обо:"35", о:"35",
  в:"35", во:"35", на:"35", с:"134", со:"134", под:"34", за:"34",
};

/** Возвращает оценку совместимости или ноль при недостатке данных. */
function russianAgreement(before, forms, nounGender = "") {
  if (!forms) return () => 0;
  const left = before.toLowerCase().match(/(?:[а-яё]+[ \t]+){1,2}$/u)?.[0].trim().split(/\s+/u) ?? [];
  const near = left.at(-1);
  const adjective = forms[near]?.[1] ? forms[near][2] : null;
  const cases = governedCases[adjective ? left.at(-2) : near];
  if (!adjective && !cases) return () => 0;
  const compatible = code => (!cases || cases.includes(code[0])) &&
    (!adjective || adjective.some(other => other[0] === code[0] &&
      (other[1] === code[1] || other[1] === "*" || code[1] === "*")));
  return word => {
    const entry = forms[word];
    if (!entry) return 0;
    return entry[2].some(code => compatible(code) && (!nounGender || ["p","*",nounGender].includes(code[1]))) ? 1 : -1;
  };
}

const nounParadigms = new WeakMap();

/** Восстанавливает предмет вопроса о количестве в родительном множественного.
 * При двух подходящих предметах или неоднозначной словоформе оставляет выбор модели.
 */
function countedReplyNoun(before, history, choices, forms) {
  const question = history?.trim().toLowerCase().match(/(?:^|[.!?\n])\s*([^.!?\n]+)\?$/u)?.[1];
  if (!forms || !question || !/(?:^|\s)(?:сколько|скольких|хватит|достаточно|нужны|нужно)(?:\s|$)/u.test(question)) return choices;
  const count = before.toLowerCase().match(/(?:^|\s)(?:двух|тр[её]х|четыр[её]х|пяти|шести|семи|восьми|десяти|пять|шесть|семь|восемь|десять) ([а-яё]+)\s+$/u);
  if (!count || forms[count[1]]?.[1] !== 1 || !forms[count[1]][2].includes("1p")) return choices;
  const nouns = new Set();
  const words = question.match(/[а-яё]+/gu) ?? [];
  for (const [i,word] of words.entries()) {
    // Цель или место покупки вводит другую именную группу («яблок на пирог»).
    // Для омонимов форма без такого ограничения могла бы считаться множественной.
    if (Object.hasOwn(governedCases,words[i-1])) continue;
    const entry = forms[word];
    if (entry?.[1] === 0 && entry[2].some(code => code.endsWith("p"))) nouns.add(entry[0]);
  }
  if (nouns.size !== 1) return choices;
  const options = russianNounForms(forms,[...nouns][0]).filter(form => forms[form][2].includes("1p"));
  if (options.length !== 1) return choices;
  const noun = options[0];
  return [noun,...choices.filter(choice => choice.split(/[\s.,!?]/u)[0] !== noun)].slice(0,3);
}


/** Возвращает словоформы леммы, индексируя словарь при первом обращении. */
function russianNounForms(forms, lemma) {
  let paradigms = nounParadigms.get(forms);
  if (!paradigms) {
    paradigms = new Map();
    for (const [form, [lemma, kind]] of Object.entries(forms)) {
      if (kind !== 0) continue;
      if (!paradigms.has(lemma)) paradigms.set(lemma, []);
      paradigms.get(lemma).push(form);
    }
    nounParadigms.set(forms, paradigms);
  }
  return paradigms.get(lemma) ?? [];
}

/** Согласует именные подсказки после предлога с прилагательным.
 * Возвращает словарную форму той же леммы. Общий индекс строится при первом
 * несовпадении и освобождается вместе с исходным словарём Worker.
 */
function agreeRussianNouns(before, choices, dictionary) {
  const forms = dictionary?.grammar;
  const pair = before.toLowerCase().match(/(?:^|[^а-яё])([а-яё]+) ([а-яё]+) +$/u);
  if (!forms || !pair || !Object.hasOwn(governedCases, pair[1]) || forms[pair[2]]?.[1] !== 1) return choices;
  const compatible = russianAgreement(before, forms);
  const agreed = choices.map(choice => {
    const word = choice.toLowerCase().match(/^[а-яё]+/u)?.[0];
    const entry = forms[word];
    if (entry?.[1] !== 0 || compatible(word) >= 0) return choice;
    const candidates = russianNounForms(forms, entry[0]).filter(form => compatible(form) > 0);
    // При нескольких падежах предлог не определяет направление движения.
    // Оставляем решение контекстной модели.
    return candidates.length === 1 ? candidates[0] : choice;
  });
  const frames = dictionary.nounFrames;
  const left = before.slice(0,pair.index).toLowerCase().split(/[.!?,;:\n]/u).at(-1);
  if (!frames || !(left.match(/[а-яё]+/gu) ?? []).slice(-8).some(word => frames.actions.some(stem => word.startsWith(stem)))) return agreed;
  const adjective = forms[pair[2]][0];
  // У местоименных определений («другой», «этот») почти нет предметной семантики.
  if (/^(?:другой|этот|тот|такой|каждый|самый|один)$/u.test(adjective)) return agreed;
  for (const key of ["@" + pair[1] + "/" + adjective, "@" + adjective]) {
    const record = frames.contexts[key];
    if (typeof record !== "string") continue;
    const [total,...pairs] = record.split(" ");
    for (let i=0; i<pairs.length; i+=2) {
      if (Number(pairs[i+1]) / (Number(total)+2) < .19) break;
      // Словарь объединяет падежи омонимов («полка» от «полк» и «полка»).
      // Формы восстановленной леммы проверяем с её родом в именительном падеже.
      const genders = forms[pairs[i]]?.[2].filter(code => /^0[mfn]$/u.test(code)) ?? [];
      if (genders.length !== 1) continue;
      const fitsLemma = russianAgreement(before,forms,genders[0][1]);
      const candidates = russianNounForms(forms,pairs[i]).filter(form => fitsLemma(form) > 0);
      if (candidates.length !== 1) continue;
      const word = candidates[0];
      if (agreed[0]?.split(/[\s.,!?]/u)[0] === word) return agreed;
      return [word,...agreed.filter(choice => choice.split(/[\s.,!?]/u)[0] !== word)].slice(0,3);
    }
  }
  return agreed;
}

