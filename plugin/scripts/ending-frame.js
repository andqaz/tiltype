/**
 * Ищет полное окончание по конструкции перед курсором в обучающих документах.
 * Разрешает замену параметра внутри оборота и проверяет порядок совпавших слов;
 * при конкурирующих окончаниях сохраняет исходную первую подсказку.
 */
"use strict";

const tiltypeEndingFrame = (() => {
  const TERMS = /\p{L}+(?:[-’']\p{L}+)*|\d+|[,;:—–]/gu;
  /** @param {string} text */
  function words(text) {
    return (text.toLowerCase().match(TERMS) ?? []).slice(-9).map(w => /^\d/u.test(w) ? "#" : w);
  }

  /** @param {string[]} query @param {string[]} sample */
  function similarity(query, sample) {
    let j = sample.length - 1;
    let score = 0, consecutive = true;
    for (let i = query.length - 1; i >= 0 && j >= 0; i--) {
      const word = query[i];
      let pos = j;
      while (pos >= 0 && sample[pos] !== word &&
          !(word.length >= 6 && sample[pos].slice(0, 6) === word.slice(0, 6))) pos--;
      if (pos < 0) {
        consecutive = false;
        continue;
      }
      consecutive = consecutive && pos === j;
      const value = word.length >= 4 ? 2 : 0.7;
      score += value * (sample[pos] === word ? 1 : 0.65) * (consecutive ? 1.3 : 1);
      j = pos - 1;
    }
    return score;
  }

  /** Сопоставляет опорные слова редкой конструкции в исходном порядке.
   * @param {string[]} typed @param {NeuralModel} model @param {(s:string)=>boolean} accepts
   */
  function rarePattern(typed, model, accepts) {
    const roots = typed.map(w => /^\p{L}+$/u.test(w) ? w.slice(0, 5) : "#");
    const cues = roots.slice(0, -1).filter(w => w.length >= 3);
    const ids = new Set();
    for (let i = 0; i < cues.length; i++) {
      for (const next of cues.slice(i + 1)) {
        if (next === cues[i]) continue;
        const list = model.phraseEvidence(":pattern:" + [cues[i], next, roots.at(-1)].join(" "));
        if (list) for (const id of list.split(" ")) ids.add(id);
      }
    }
    const scores = new Map();
    for (const id of ids) {
      const record = model.phraseEvidence(":pattern:" + id);
      if (!record) continue;
      const [left, tail] = JSON.parse(record);
      if (!accepts(tail)) continue;
      const score = similarity(roots, left.split(" "));
      scores.set(tail, Math.max(scores.get(tail) ?? 0, score));
    }
    const [best, rival] = [...scores].sort((a,b) => b[1] - a[1]);
    return best && best[1] >= 10 && best[1] > (rival?.[1] ?? 0) + 1.5 ? best[0] : undefined;
  }

  /**
   * @param {string} before @param {string[]} choices @param {NeuralModel} model
   * @param {(text:string)=>boolean} accepts @param {string} language @returns {string|undefined}
   */
  function suggest(before, choices, model, accepts, language) {
    const typed = words(before.split(/[.!?…\n]/u).at(-1) ?? "");
    if (typed.length < 2) return undefined;
    // Координация сказуемых даёт локальный сигнал времени. Используем только
    // явно выраженное настоящее время в этой же части казахского предложения.
    const coordinatedPresent = language === "kk" &&
      /\p{L}+(?:ады|еді|йды|йді)\s+(?:және|әрі)\s+[^.!?…;\n]*$/iu.test(before);
    const pattern = rarePattern(typed, model, accepts);
    if (pattern) return pattern;
    const scores = new Map();
    const bases = new Set(["", ...choices.slice(0, 2)]);
    if (choices[0]?.includes(" ")) bases.add(choices[0].split(" ")[0]);
    for (const base of bases) {
      if (/[.!?…]/u.test(base)) continue;
      const added = words(base);
      if (added.length > 3) continue;
      const query = [...typed, ...added].slice(-9);
      const last = query.at(-1).slice(0, 6);
      const keys = new Set([query.at(-2).slice(0, 6) + " " + last, "@" + last]);
      for (const w of query.slice(0, -2)) if (w.length >= 5) keys.add("~" + w.slice(0, 6) + " " + last);
      for (const key of keys) {
        const row = model.phraseEvidence(":frame:" + key);
        if (!row) continue;
        const entries = JSON.parse(row);
        for (const [left, tail, support, rate] of entries) {
          const phrase = base ? base + " " + tail : tail;
          if ((phrase.match(/\p{L}+(?:[-’']\p{L}+)*/gu)?.length ?? 0) < 3 || !accepts(phrase)) continue;
          const sample = left.split(" ");
          const prefixScore = similarity(typed, sample.slice(0, Math.max(0, sample.length - added.length)));
          // Несколько окончаний после одного и того же введённого слова могут
          // согласиться по началу фразы. Проверяем спорное последнее слово
          // независимым переходом и частотой завершения всей конструкции.
          const terms = phrase.toLowerCase().match(/\p{L}+(?:[-’']\p{L}+)*/gu) ?? [];
          let consensus = false;
          if (!base && key.startsWith("@") && terms.length >= 3 && rate >= 10 && phrase.endsWith(".")) {
            const stem = terms.slice(0,-1).join(" ") + " ";
            if (entries.some(([,alternative]) => alternative !== tail && alternative.toLowerCase().startsWith(stem))) {
              const ending = model.phraseEvidence(":terminal:1:" + terms.slice(-3,-1).join(" "))?.split("|");
              const stop = model.phraseEvidence(":terminal:0:" + terms.slice(-3).join(" "))?.split("|");
              consensus = ending?.[1] === terms.at(-1) + "." && Number(ending[0]) >= 25 &&
                stop?.[1] === "." && Number(stop[0]) >= 70;
            }
          }
          // Независимые варианты могут подтвердить разные части одной фразы,
          // включая согласование падежа. Одного общего предлога недостаточно.
          const fragments = choices.flatMap(s => words(s));
          const agrees = w => fragments.some(f => f === w ||
            (w.length >= 4 && f.length >= 4 && f.slice(0,4) === w.slice(0,4)) ||
            (w.length >= 4 && f.length >= 4 && f.slice(0,-1) === w.slice(0,-1)));
          if (terms.filter(w => w.length >= 4).length >= 2 &&
              terms.every(agrees) && choices.some(s => s === terms[0])) consensus = true;
          const finite = terms.at(-1) ?? "";
          const present = /(?:ады|еді|йды|йді)$/u.test(finite);
          const coordinated = coordinatedPresent && terms.length >= 3 &&
            choices.includes(terms.slice(0,2).join(" "));
          if (coordinated && present) consensus = true;
          if (!consensus && prefixScore < 4) continue;
          const agreement = choices.some(s => phrase.toLowerCase().startsWith(s.toLowerCase() + " "));
          const specificity = key.startsWith("~") ? 1.5 : 0;
          const score = similarity(query, sample) - added.length * 1.6 + specificity +
            Number(agreement) + Math.min(2, Math.log2(support) / 2) + Math.log2(1 + rate / 20);
          const tense = coordinated ? (present ? 4 : -4) : 0;
          scores.set(phrase, Math.max(scores.get(phrase) ?? 0, score + (consensus ? 10 : 0) + tense));
        }
      }
    }
    const [best, rival] = [...scores].sort((a, b) => b[1] - a[1]);
    const threshold = language === "kk" ? 12 : 9;
    return best && best[1] >= threshold && best[1] >= (rival?.[1] ?? 0) + 1.2 ? best[0] : undefined;
  }
  return { suggest };
})();
