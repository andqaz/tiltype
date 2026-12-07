/**
 * Подбирает фразу или законченное предложение из локального корпусного индекса.
 * Сопоставляет последние слова с учётом пунктуации и передаёт в список исходный
 * текст окончания, включая запятые, регистр и конечный знак.
 */
"use strict";

const tiltypeSentenceEnding = (() => {
  const WORD = /\p{L}+(?:[-’']\p{L}+)*/gu;
  const MAX_CONTEXT = 5;

  /**
   * Включает полное окончание в список, оставляя короткие варианты для Tab.
   * @param {string[]} choices @param {string} before @param {NeuralModel} model
   * @param {(text:string)=>boolean} matchesLanguage @param {string} [history]
   * @param {boolean} [checkPeriod] @returns {string[]}
   */
  function offer(choices, before, model, matchesLanguage, history = "", checkPeriod = false) {
    const repeated = fromHistory(before, history, choices[0], matchesLanguage);
    if (repeated) return include(choices, repeated.tail, true, checkPeriod && !repeated.confirmed);
    const direct = find(before, model, matchesLanguage);
    if (direct) return include(choices, direct.tail, direct.strong, checkPeriod && !direct.strong);
    const head = choices[0];
    if (!head || /[.!?…]/u.test(head) || head.split(" ").length > 3) return choices;
    const next = find(before + head, model, matchesLanguage);
    if (next?.strong) return include(choices, head + " " + next.tail, false,
      checkPeriod && next.width - head.split(" ").length < 2);
    if (choices.some(choice => choice.includes(" "))) return choices;
    const context = (before.toLowerCase().match(WORD) ?? []).slice(-model.contextSize);
    const phrase = [head];
    for (let step = 0; step < 2; step++) {
      context.push(phrase.at(-1).toLowerCase());
      const prefix = context.slice(-model.contextSize);
      const [next] = neuralEngine.rankWords(model, prefix, 4, true)
        .filter(item => matchesLanguage(item.word) && !phrase.some(s => s.toLowerCase() === item.word.toLowerCase()));
      if (!next || next.probability < (step ? 0.2 : 0.055)) break;
      phrase.push(next.word);
    }
    return phrase.length > 1 ? [head, phrase.join(" "), ...choices.slice(1)].slice(0, 3) : choices;
  }

  /**
   * Восстанавливает конец уже употреблённого оборота с исходной пунктуацией.
   * Берёт точное совпадение слева и отступает при конкурирующих окончаниях.
   * @param {string} before @param {string} history @param {string|undefined} first
   * @param {(text:string)=>boolean} matchesLanguage
   */
  function fromHistory(before, history, first, matchesLanguage) {
    if (!history) return undefined;
    const text = before.trimEnd();
    const context = [...text.matchAll(WORD)].slice(-MAX_CONTEXT);
    for (let start = 0; start + 1 < context.length; start++) {
      const anchor = text.slice(context[start].index);
      if (anchor.length > 80 || !/^[\p{L} ,’'-]+$/u.test(anchor)) continue;
      const pattern = new RegExp("(?<![\\p{L}\\p{N}_’'-])" + anchor + "[ \\t]+", "giu");
      const candidates = new Map();
      for (const match of history.matchAll(pattern)) {
        const tail = history.slice(match.index + match[0].length)
          .match(/^([^.!?…\r\n]{2,106}[.!?…]+[»”)]*)(?=\s|$)/u)?.[1];
        if (!tail || !/^\p{L}[\p{L}\p{N} ,;:!?….’'"«»“”()—–-]+$/u.test(tail) || !matchesLanguage(tail)) continue;
        const words = tail.match(WORD) ?? [];
        if (words.length < 2 || words.length > 10) continue;
        if (context.length - start === 2 && first?.toLowerCase().split(" ")[0] !== words[0].toLowerCase()) continue;
        candidates.set(tail, (candidates.get(tail) ?? 0) + 1);
      }
      if (candidates.size === 1) {
        const [[tail, count]] = candidates;
        return { tail, confirmed: count >= 2 || context.length - start >= 3 };
      }
      if (candidates.size > 1) break;
    }
    return undefined;
  }

  /** @param {string} before @param {NeuralModel} model @param {(text:string)=>boolean} matchesLanguage */
  function find(before, model, matchesLanguage) {
    const text = before.trimEnd().toLowerCase().replace(/[ \t]+/gu, " ");
    const words = [...text.matchAll(WORD)].slice(-MAX_CONTEXT);
    for (let start = 0; start + 1 < words.length; start++) {
      const key = text.slice(words[start].index);
      const record = model.phraseEvidence(":finish:" + key);
      if (!record) continue;
      const [share, tail] = record.split("|");
      if (!tail || !matchesLanguage(tail)) continue;
      const parts = tail.match(WORD) ?? [];
      if (parts.length >= 2) return {tail, width: words.length - start,
        strong: words.length - start >= 3 && Number(share) >= 50};
    }
    return undefined;
  }

  /** @param {string[]} choices @param {string} tail @param {boolean} strong @param {boolean} [uncertain] */
  function include(choices, tail, strong, uncertain = false) {
    const first = choices[0]?.toLowerCase();
    const lead = !first || strong || first.split(" ")[0] === tail.toLowerCase().split(" ")[0];
    const rest = choices.filter(s => s.toLowerCase() !== tail.toLowerCase());
    const options = lead ? [tail, ...rest] : [rest[0], tail, ...rest.slice(1)];
    if (lead && uncertain && /[^.]\.$/u.test(tail)) {
      const fragment = tail.slice(0, -1);
      return [fragment, tail, ...rest.filter(s => s !== fragment)].slice(0, 3);
    }
    if (options.length === 1) {
      const second = [...tail.matchAll(WORD)][1];
      options.push(tail.slice(0, second.index + second[0].length));
    }
    return options.slice(0, 3);
  }
  return { offer };
})();
