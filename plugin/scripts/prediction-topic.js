/**
 * Оценивает тематическую связь продолжения с предыдущим текстом.
 * Раздельно учитывает близкие слова и сжатую тему более ранней части документа.
 */
"use strict";

/** @typedef {{roots:string[][],entries:Record<string,[number,string,number][]>}} NeuralTopicTables */
const tiltypePredictionTopic = (() => {
  const TERM = /\p{L}+(?:['’-]\p{L}+)*/gu;
  const ROOT_LENGTH = 5;

  /**
   * Создаёт оценку для кандидатов текущей позиции.
   * @param {PredictionCaret} caret @param {NeuralModel} model
   * @param {(phrase: string) => boolean} matchesLanguage
   * @returns {(phrase: string) => number}
   */
  function score(caret, model, matchesLanguage) {
    const weights = new Map(/** @type {[string, number][]} */ ([]));
    const roots = new Map(/** @type {[string, number][]} */ ([]));
    const recent = (caret.history ?? "").toLowerCase().match(TERM)?.slice(-180) ?? [];
    const older = caret.documentTopic ?? [];
    /** @param {string} word @param {number} amount */
    function count(word, amount) {
      if (word.length < ROOT_LENGTH || (model.vocabulary.get(word) ?? Infinity) < 120 || !matchesLanguage(word)) return;
      const root = word.slice(0, ROOT_LENGTH);
      weights.set(word, (weights.get(word) ?? 0) + amount);
      roots.set(root, (roots.get(root) ?? 0) + amount);
    }
    for (const [word, frequency] of older) count(word, 0.42 * Math.log1p(frequency));
    for (const word of recent) count(word, 0.65);
    if (!weights.size) return () => 0;
    const affinity = neuralDocumentVectorRank.topicAffinity(weights, model);
    return phrase => {
      let matches = 0;
      for (const word of phrase.toLowerCase().match(TERM) ?? []) {
        matches = Math.max(matches, roots.get(word.slice(0, ROOT_LENGTH)) ?? 0);
      }
      return 0.35 * affinity(phrase) + 0.22 * Math.min(2, Math.log1p(matches));
    };
  }

  /**
   * Ищет продолжение последних слов с учётом тематических признаков слева.
   * При слабой поддержке добавляет фразу после первой подсказки.
   * @param {string[]} options @param {string} before @param {string} history
   * @param {NeuralTopicTables|undefined} tables @param {(s:string)=>boolean} matchesLanguage
   */
  function extend(options, before, history, tables, matchesLanguage) {
    const ending = before.toLowerCase().match(/(?:(\p{L}+) +)?(\p{L}+) +$/u);
    if (!ending || !tables) return options;
    const [, previous, last] = ending;
    const exact = previous ? tables.entries[previous + " " + last] : undefined;
    const rows = Array.isArray(exact) ? exact : tables.entries[last];
    if (!Array.isArray(rows)) return options;
    const words = [...new Set((history.slice(-800) + " " + before).toLowerCase().match(TERM) || [])];
    const scores = new Map();
    const strengths = new Map();
    for (const [topic, phrase, count] of rows) {
      if (!matchesLanguage(phrase)) continue;
      if (!strengths.has(topic)) {
        strengths.set(topic, tables.roots[topic].filter(root => words.some(word => word.startsWith(root))).length);
      }
      const signals = strengths.get(topic);
      if (!signals) continue;
      scores.set(phrase, Math.max(scores.get(phrase) || 0, count * Math.min(3, signals)));
    }
    const ranked = [...scores].sort((a,b) => b[1]-a[1]);
    if (!ranked.length) return options;
    const [phrase, support] = ranked[0];
    const sameHead = options[0]?.toLowerCase().split(" ")[0] === phrase.split(" ")[0];
    // Для точной пары допускаем смену первого слова, если продолжение
    // многократно встречалось и заметно опережает остальные варианты.
    const total = ranked.reduce((sum, item) => sum + item[1], 0);
    const strong = (sameHead && support >= (exact ? 3 : 6) && support >= 2 * (ranked[1]?.[1] || 0))
      || (Array.isArray(exact) && support >= 8 && support >= 0.75 * total);
    const rest = options.filter(item => item.toLowerCase() !== phrase);
    const choices = strong || !rest.length || options[0]?.toLowerCase() === phrase
      ? [phrase, ...rest] : [rest[0], phrase, ...rest.slice(1)];
    // В свободной строке или вместо одиночного третьего слова показываем
    // альтернативную фразу, подтверждённую тем же контекстом.
    const alternative = ranked.find(([text, weight], index) =>
      index > 0 && weight >= support / 2 && !choices.slice(0, 2).some(item => item.toLowerCase() === text));
    if (alternative && !choices[2]?.includes(" ")) choices.splice(2, 1, alternative[0]);
    return choices.slice(0, 3);
  }

  /**
   * Дополняет список устойчивыми фразами из тематических предложений.
   * Тему определяет только по словам до курсора, при совпадении двух тем
   * предпочитает ближайший признак. Числа заменяются тем же маркером, что в train.
   * @param {string[]} choices @param {string} before @param {NeuralModel} model
   * @param {(text: string) => boolean} matchesLanguage @returns {string[]}
   */
  function addDomainOptions(choices, before, model, matchesLanguage) {
    const clause = before.toLowerCase().split(/[.!?;\n]+/u).at(-1) || "";
    const tokens = clause.match(/\p{L}+|\d+|[^\w\s]/gu)?.slice(-16);
    if (!tokens?.length) return choices;
    let active;
    let nearest = -1;
    for (const topic of ["sport", "geography"]) {
      const roots = model.phraseEvidence(":domain:" + topic)?.split(" ");
      if (!roots) continue;
      for (let i = tokens.length - 1; i > nearest; i--) {
        if (roots.some(root => tokens[i].startsWith(root))) {
          nearest = i;
          active = topic;
          break;
        }
      }
    }
    if (!active) return choices;
    const ending = tokens.slice(-3).map(token => /^\d+$/u.test(token) ? "#" : token);
    for (let width = ending.length; width > 0; width--) {
      const row = model.phraseEvidence(":domain:" + active + ":" + ending.slice(-width).join(" "));
      if (!row) continue;
      const [share, ...observed] = row.split("|");
      const phrases = observed.filter(matchesLanguage);
      if (!phrases.length) continue;
      const promote = width >= 2 && Number(share) >= 65;
      const ranked = choices.slice();
      let slot = promote ? 0 : Math.min(1, ranked.length);
      for (const phrase of phrases) {
        const index = ranked.findIndex(item => item.toLowerCase() === phrase);
        if (index >= 0 && index <= slot) continue;
        if (index >= 0) ranked.splice(index, 1);
        ranked.splice(slot++, 0, phrase);
        if (slot >= 3) break;
      }
      return ranked.slice(0, 3);
    }
    return choices;
  }

  /**
   * Выбирает корпусную фразу по теме слева и самой длинной известной конструкции.
   * Если первое слово совпадает, допускает меньшую поддержку второго.
   * @param {string[]} choices @param {string} before @param {NeuralModel} model
   * @param {NeuralLanguage} language @param {(text:string)=>boolean} matchesLanguage
   */
  function preferSectorPhrase(choices, before, model, language, matchesLanguage) {
    if (language === "en") return choices;
    const clause = before.toLowerCase().split(/[.!?;\n]+/u).at(-1) ?? "";
    const words = clause.match(/\p{L}+|\d+|[^\w\s]/gu)?.slice(-8);
    if (!words?.length) return choices;
    let sector;
    let distance = words.length;
    for (const name of language === "kk" ? ["build", "geo"] : ["rail"]) {
      const roots = model.phraseEvidence(":sector:" + name)?.split(" ");
      if (!roots) continue;
      for (let offset = 0; offset < distance; offset++) {
        if (roots.some(root => words[words.length - offset - 1].startsWith(root))) {
          sector = name;
          distance = offset;
          break;
        }
      }
    }
    const ending = words.slice(-4).map(word => /^\d+$/u.test(word) ? "#" : word);
    if (!sector) return composeFromCorpus(choices, ending, model, matchesLanguage);
    const first = choices[0]?.toLowerCase();
    for (let width = ending.length; width; width--) {
      const record = model.phraseEvidence(":sector:" + sector + ":" + ending.slice(-width).join(" "));
      if (!record) continue;
      const [share, phrase] = record.split("|");
      if (!phrase || !matchesLanguage(phrase)) continue;
      if (first === phrase || first?.startsWith(phrase + " ")) return choices;
      const sameHead = first?.split(" ")[0] === phrase.split(" ")[0];
      if (sameHead || !first || Number(share) >= (width === 1 ? 38 : 18)) {
        return [phrase, ...choices.filter(s => s.toLowerCase() !== phrase)].slice(0, 3);
      }
      break;
    }
    // Если модель уже предложила второе слово для лучшего кандидата, показываем
    // полную фразу первой. Короткий вариант остаётся доступным в том же списке.
    if (first && !first.includes(" ")) {
      const longer = choices.find(s => s.toLowerCase().startsWith(first + " "));
      if (longer) return [longer, ...choices.filter(s => s !== longer)];
    }
    return composeFromCorpus(choices, ending, model, matchesLanguage);
  }

  /**
   * Оценивает пару как два условных перехода из общего обучающего корпуса.
   * Контекст из двух слов предпочтителен, однословный переход требует большего веса.
   * @param {string[]} choices @param {string[]} ending @param {NeuralModel} model
   * @param {(text:string)=>boolean} matchesLanguage
   */
  function composeFromCorpus(choices, ending, model, matchesLanguage) {
    const index = model.alternativePriors;
    const first = choices[0]?.toLowerCase();
    if (!index || first?.includes(" ")) return choices;
    const last = ending.at(-1);
    const heads = neuralPhraseAlternativeIndex.lookup(index, ending.slice(-2).join(" "));
    if (first) heads.set(first, Math.max(0.25, heads.get(first) ?? 0));
    let best;
    let bestScore = 0.025;
    for (const [head, weight] of heads) {
      if (first && first !== head) continue;
      if (!matchesLanguage(head)) continue;
      const specific = neuralPhraseAlternativeIndex.lookup(index, last + " " + head);
      const tails = specific.size ? specific : neuralPhraseAlternativeIndex.lookup(index, head);
      for (const [tail, conditional] of tails) {
        const score = weight * conditional * (specific.size ? 1 : 0.5);
        if (score <= bestScore || !matchesLanguage(tail)) continue;
        bestScore = score;
        best = head + " " + tail;
      }
    }
    return best ? [best, ...choices.filter(item => item.toLowerCase() !== best)].slice(0, 3) : choices;
  }

  /** Выбирает корпусную пару, если тему подтверждают слова перед курсором.
   * @param {string[]} choices @param {string} before @param {NeuralModel} model
   * @param {(phrase:string)=>boolean} accepts
   */
  function preferSubject(choices, before, model, accepts) {
    const clause = before.toLowerCase().split(/[.!?;\n]/u).at(-1) ?? "";
    const words = clause.match(/\p{L}+|\d+|[^\w\s]/gu)?.slice(-8);
    if (!words?.length || choices[0]?.includes(" ") || /[.!?…]$/u.test(choices[0] ?? "")) return choices;
    for (let width = Math.min(3, words.length); width; width--) {
      const suffix = words.slice(-width);
      const row = model.phraseEvidence(":subject:" + suffix.join(" ")) ??
        model.phraseEvidence(":subject:~" + suffix.map(w=>w.slice(0,5)).join(" "));
      if (!row) continue;
      let best = "", score = 0;
      for (const [roots, pair, share] of JSON.parse(row)) {
        const markers = roots.split(" ");
        if (!words.some(w => markers.some(root => w.startsWith(root))) || !accepts(pair)) continue;
        const agreed = choices[0]?.split(" ")[0] === pair.split(" ")[0];
        if (choices.length && !agreed || share < 18) continue;
        if (share > score) { best = pair; score = share; }
      }
      if (best && !choices[0]?.startsWith(best)) return [best,...choices.filter(s => s !== best)].slice(0,3);
      if (best) break;
    }
    return choices;
  }
  return { score, extend, addDomainOptions, preferSectorPhrase, preferSubject };
})();
