/**
 * Собирает полное окончание по двум корпусным переходам.
 * Учитывает вероятность начала фразы в авторском контексте и вероятность её
 * завершения. При слабой опоре на введённые слова сохраняет исходный порядок.
 */
"use strict";
const tiltypeEndingBridge = (() => {
  const WORD = /^\p{L}+(?:[-’']\p{L}+)*$/u;
  /** Ищет распределение по максимально длинному известному контексту.
   * @param {NeuralModel} model @param {string[]} prefix
   * @returns {{word:string, share:number, width:number}[]}
   */
  function transitions(model, prefix) {
    for (let width = Math.min(4, prefix.length); width > 0; width--) {
      const row = model.phraseEvidence("~" + prefix.slice(-width).join(" "));
      if (row) return row.split("|").slice(0, 3).map(cell => {
        const [word, percent] = cell.split(",");
        return {word, share:Number(percent) / 100, width};
      }).filter(item => WORD.test(item.word) && item.share > 0);
    }
    return [];
  }
  /** Оценивает повтор сочетания содержательных слов с другими окончаниями.
   * @param {string} phrase @param {string[]} context
   */
  function supported(phrase, context) {
    const roots = (phrase.toLowerCase().match(/\p{L}{4,}/gu) ?? []).map(w => w.slice(0,5));
    if (new Set(roots).size < 2) return false;
    return roots.slice(1).some((root,i) => root !== roots[i] &&
      context.some((v,j) => v === roots[i] && context[j+1] === root));
  }
  /** @param {string} before @param {string[]} choices @param {NeuralModel} model
   * @param {(s:string)=>boolean} accepts @param {string} history @returns {string|undefined}
   */
  function suggest(before, choices, model, accepts, history) {
    const typed = before.trimEnd().toLowerCase().match(/(?:\p{L}+(?:[-’']\p{L}+)* +){0,3}\p{L}+(?:[-’']\p{L}+)*$/u)?.[0].split(/ +/u);
    if (!typed) return undefined;
    const context = ((history + " " + before).toLowerCase().match(/\p{L}{4,}/gu) ?? []).map(w=>w.slice(0,5));
    const starts = new Map([["", 1]]);
    const options = choices.map(s=>s.toLowerCase());
    for (const phrase of options) {
      const tokens = phrase.split(" ");
      if (tokens.length <= 3 && tokens.every(t=>WORD.test(t))) starts.set(phrase, 0.3);
    }
    let states = [{words:[], weight:1}];
    for (let depth = 0; depth < 3; depth++) {
      const next = [];
      for (const state of states) {
        for (const step of transitions(model, [...typed,...state.words])) {
          if (state.words.includes(step.word)) continue;
          const words = [...state.words, step.word];
          const phrase = words.join(" ");
          const weight = state.weight * step.share * (step.width < 2 ? 0.65 : 1);
          if (weight < 0.05) continue;
          starts.set(phrase, Math.max(weight, starts.get(phrase) ?? 0));
          next.push({words,weight});
        }
      }
      states = next.sort((a,b)=>b.weight-a.weight).slice(0,4);
    }
    const scores = new Map();
    for (const [start, weight] of starts) {
      const added = start ? start.split(" ") : [];
      const joined = [...typed,...added];
      const suffixes = model.phraseEvidence(":suffix:" + joined.at(-1));
      if (suffixes) {
        const [total, tails] = JSON.parse(suffixes);
        for (const [tail, count] of tails) {
          const completion = start ? start + " " + tail : tail;
          if (!accepts(completion)) continue;
          const backed = supported(completion, context);
          const share = count / (total + 4);
          const agreement = options.some(s => completion.startsWith(s + " "));
          if (count < 3 || share < (backed && agreement ? 0.08 : 0.30)) continue;
          scores.set(completion, Math.max(scores.get(completion) ?? 0, share * weight));
        }
      }
      for (let kind = Math.max(0,3-added.length); kind <= 3; kind++) {
        for (let width = Math.min(3,joined.length); width >= 1; width--) {
          const row = model.phraseEvidence(":terminal:" + kind + ":" + joined.slice(-width).join(" "));
          if (!row) continue;
          const [share,tail] = row.split("|");
          const candidate = start + (kind && start ? " " : "") + tail;
          if (!/[.!?…]$/u.test(candidate) || !accepts(candidate)) break;
          const confirmedStart = added.length >= 2 && options.includes(start);
          const endWords = candidate.slice(0,-1).toLowerCase().split(" ");
          const stop = model.phraseEvidence(":terminal:0:" + endWords.slice(-3).join(" "))?.split("|");
          const coreStop = stop ?? model.phraseEvidence(":terminal:0:" + endWords.slice(-2).join(" "))?.split("|");
          const confirmedStop = coreStop?.[1] === "." && Number(coreStop[0]) >= 40;
          const corroborated = confirmedStart && options[0] === start && kind === 1 &&
            added.some(w => w.length >= 6) && confirmedStop;
          if (!corroborated && !(confirmedStart && supported(candidate, context))) break;
          const score = weight * Number(share) / 100 * (width === 1 ? 0.65 : 1) * (corroborated ? 3 : 1.5);
          scores.set(candidate, Math.max(scores.get(candidate) ?? 0,score));
          break;
        }
      }
    }
    const [best, rival] = [...scores].sort((a,b)=>b[1]-a[1]);
    return best && best[1] >= 0.06 && best[1] >= (rival?.[1] ?? 0)*1.4 ? best[0] : undefined;
  }
  return {suggest};
})();
