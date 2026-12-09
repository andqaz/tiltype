/**
 * Оценивает продолжения в языке договоров. Сочетает длинные обороты из
 * проверенного корпуса с терминологией уже написанных абзацев документа.
 */

/** Возвращает подтверждённое продолжение или пустую строку при слабом сигнале. */
function contractPhrase(before, history, dictionary, language) {
  const model = dictionary.business;
  const tokens = text => text.toLowerCase().match(/\p{L}+(?:['’-]\p{L}+)*/gu) ?? [];
  const local = tokens(before.split(/[.!?…,;:\n()[\]/\d]/u).at(-1)).slice(-8);
  if (local.length < 2) return "";
  const agreement = language === "ru" ? russianAgreement(before,dictionary.grammar) : undefined;
  // Нумерованные ссылки остаются узнаваемыми при любом номере приложения.
  if (language === "kk" && /(?:^|\s)\d+[-–](?:қосымшаға|тармаққа|бапқа|тармақшаға)\s+$/u.test(before)) return "сәйкес";
  const prior = tokens((history || "").slice(-2400)+" "+before.slice(-1200));
  if (!prior.some(w => model.signals?.includes(w.slice(0,5)) || Object.hasOwn(model.office?.labels ?? {},w.slice(0,4)))) return "";
  for (let n = Math.min(local.length,6); n >= 4; n--) {
    const candidate = model.longPhrases?.[local.slice(-n).join(" ")];
    if (typeof candidate === "string" && !(agreement?.(candidate) < 0)) return candidate;
  }
  if (language === "en" && /\b(?:under|by|pursuant to|terms of|provisions of) this\s+$/iu.test(before)) {
    const mentions = new Map();
    const words = tokens(history || "");
    for (let i=0; i<words.length-1; i++) {
      const noun = words[i+1];
      if (words[i] === "this" && /^(?:contract|agreement|clause|section|policy|order|lease|article)$/u.test(noun)) {
        mentions.set(noun,(mentions.get(noun) ?? 0)+1);
      }
    }
    const [first,second] = [...mentions].sort((a,b)=>b[1]-a[1]);
    if (first && first[1] >= 2 && first[1] >= 3*(second?.[1] ?? 0)) return first[0];
  }
  const family = w => dictionary.grammar?.[w]?.[0] ?? w;
  const seen = new Set(prior.slice(0,-local.length).filter(w => w.length >= 4).map(family));
  if (!seen.size) return "";
  for (const size of [3,2]) {
    if (local.length < size) continue;
    const record = model.official?.[local.slice(-size).join(" ")];
    if (typeof record !== "string") continue;
    const [total,...pairs] = record.split(" ");
    const options = [];
    for (let j = 0; j < pairs.length; j += 2) {
      const candidate = pairs[j];
      if (candidate.length >= 4 && seen.has(family(candidate)) && !(agreement?.(candidate) < 0) &&
          Number(pairs[j+1])/Number(total) >= .18) options.push(candidate);
    }
    if (options.length === 1 && (options[0] === pairs[0] || Number(pairs[1])/Number(total) < .60)) return options[0];
  }
  return "";
}
