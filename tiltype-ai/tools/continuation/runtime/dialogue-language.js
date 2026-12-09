/**
 * Уточняет язык короткой кириллической реплики по словоформам и языку
 * предыдущего сообщения. Индексы словарей создаются при загрузке Worker.
 */

/** Находит достаточное основание продолжить на казахском при общем алфавите. */
function continuesKazakh(before, history, lexicons) {
  const prior = (history || "").trimEnd().split(/\n/u).at(-1).slice(-200);
  if (!/[әғқңөұүһі]/iu.test(prior)) return false;
  const clause = before.toLowerCase().split(/[.!?…\n]/u).at(-1).trimStart();
  if (/^(?:біз|мен|сен|сіз|сендер|сіздер|олар|ол)\s/u.test(clause)) return true;
  const terms = clause.match(/\p{L}+/gu)?.slice(-3) ?? [];
  if (terms.length < 2 || !terms.every(word => /^[а-яё]+$/u.test(word))) return false;
  const known = (lang, word) => {
    const entries = lexicons[lang]?.entries;
    return Object.hasOwn(lexicons[lang]?.nextWords ?? {}, word) ||
      entries && entries[writerLowerBound(entries, word)]?.word === word;
  };
  const last = terms.at(-1);
  return last.length >= 4 && known("kk", last) && !known("ru", last) &&
    terms.slice(0,-1).some(word => known("kk", word)) &&
    !terms.slice(0,-1).some(word => known("ru", word) && !known("kk", word));
}
