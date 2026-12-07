/**
 * Добавляет двухсловную подсказку, когда корпусный движок выдал только отдельные слова.
 * Второе слово вычисляется по уже набранному тексту и первому варианту.
 */
"use strict";

const tiltypePhraseExtension = (() => {
  const MIN_EXTENSION = 0.08;
  const MIN_LEADING_EXTENSION = 0.35;
  const MAX_OPTIONS = 3;

  /**
   * Предлагает фразу, сохраняя однословный вариант в списке.
   * @param {string[]} options
   * @param {{ model: NeuralModel, context: string[] }} selected
   * @param {(phrase: string) => boolean} matchesLanguage
   * @param {(phrase: string) => number} [topicScore]
   * @returns {string[]}
   */
  function add(options, selected, matchesLanguage, topicScore = () => 0) {
    const [first] = options;
    if (!first) return options;
    const phrases = options.filter(option => option.includes(" "));
    if (phrases.length) {
      if (phrases.length < 2) return options;
      let index = 0;
      const ordered = phrases.map((phrase, position) => ({ phrase, score: topicScore(phrase) - position * 0.2 }))
        .sort((a, b) => b.score - a.score);
      return options.map(option => option.includes(" ") ? ordered[index++].phrase : option);
    }
    const { model, context } = selected;
    const head = first.toLowerCase().replaceAll("’", "'");
    const continued = [...context, head].slice(-model.contextSize);
    const second = neuralEngine.rankWords(model, continued, 6, true)
      .filter(item => item.probability >= MIN_EXTENSION && item.word.toLowerCase() !== head && matchesLanguage(item.word))
      .map(item => ({ ...item, score: Math.log(item.probability) + topicScore(first + " " + item.word) }))
      .sort((a, b) => b.score - a.score)[0];
    if (!second) return options;
    const phrase = first + " " + second.word;
    if (second.probability >= MIN_LEADING_EXTENSION) return [phrase, ...options.slice(0, MAX_OPTIONS - 1)];
    return [first, phrase, ...options.slice(1, MAX_OPTIONS - 1)];
  }

  /**
   * Проверяет продолжение каждого однословного варианта по обученным контекстам.
   * Сохраняет порядок первых слов и уже предложенные фразы.
   * @param {string[]} choices
   * @param {{model: NeuralModel, context: string[]}} selected
   * @param {(text: string) => boolean} matchesLanguage
   * @returns {string[]}
   */
  function completeWords(choices, {model, context}, matchesLanguage) {
    return choices.map(head => {
      if (head.includes(" ")) return head;
      const prefix = [...context, head.toLowerCase()];
      for (let width = Math.min(prefix.length, 5); width >= 1; width--) {
        const key = prefix.slice(-width).join(" ");
        const confirmed = model.phraseEvidence("+" + key);
        const support = model.phraseEvidence("~" + key)?.split("|")[0];
        const [word, percent] = support?.split(",") ?? [];
        const next = confirmed || (Number(percent) >= (width === 1 ? 40 : 25) ? word : "");
        if (!next || !matchesLanguage(next)) continue;
        const phrase = head + " " + next;
        return choices.some(item => item.toLowerCase() === phrase.toLowerCase()) ? head : phrase;
      }
      return head;
    });
  }

  /**
   * Ищет подтверждённую пару по наиболее длинному непрерывному контексту.
   * @param {string[]} choices @param {string} before @param {NeuralModel} model
   * @param {(text: string) => boolean} matchesLanguage
   * @param {NeuralLanguage} [language] @returns {string[]}
   */
  function addContextPair(choices, before, model, matchesLanguage, language) {
    const suffix = before.toLowerCase().match(/(?:^|[^\p{L}])((?:\p{L}+[ \t]+){1,4})$/u);
    if (!suffix) return choices;
    const words = suffix[1].trim().split(/[ \t]+/u);
    const useBackoff = language === "kk";
    for (let width = words.length; width >= (useBackoff ? 1 : 2); width--) {
      const key = words.slice(-width).join(" ");
      const primary = width >= 2 ? model.phraseEvidence("^" + key) : undefined;
      const row = primary ?? (useBackoff && width <= 2 ? model.phraseEvidence("&" + key) : undefined);
      if (!row) continue;
      const [phrase, share] = row.split("|");
      if (!matchesLanguage(phrase)) continue;
      const first = choices[0]?.toLowerCase();
      if (first === phrase || first?.startsWith(phrase + " ")) return choices;
      const lead = Number(share) >= (width === 1 ? 80 : 65) || first === phrase.split(" ")[0];
      const rest = choices.filter(item => item.toLowerCase() !== phrase);
      rest.splice(lead ? 0 : 1, 0, phrase);
      return rest.slice(0, MAX_OPTIONS);
    }
    return choices;
  }

  /**
   * Поднимает продолжение повторённого оборота из уже написанного текста.
   * При расхождении вторых слов предлагает только согласованное первое.
   * @param {string[]} choices @param {string} before @param {string} history
   * @param {NeuralModel} model @param {(phrase: string) => boolean} matchesLanguage
   * @returns {string[]}
   */
  function preferDocumentRepeat(choices, before, history, model, matchesLanguage) {
    if (!history) return choices;
    // В шаблон попадают только буквы и пробелы. Граница исключает части составных слов.
    const ending = /(?:^|[^\p{L}\p{N}_’'-])((?:\p{L}+[ \t]+){0,2}\p{L}+) $/u.exec(before);
    if (!ending) return choices;
    const anchor = ending[1].toLowerCase().split(/[ \t]+/u);
    const source = history.slice(-4096);
    while (anchor.length) {
      const single = anchor.length === 1;
      if (single && (anchor[0].length < 5 || (model.vocabulary.get(anchor[0]) ?? Infinity) < 300)) break;
      const pattern = new RegExp("(?<![\\p{L}\\p{N}_’'-])" + anchor.join("[ \\t]+") +
        "(?![\\p{L}\\p{N}_’'-])", "giu");
      /** @type {Map<string, number>} */
      const counts = new Map();
      /** @type {Map<string, string>} */
      const spelling = new Map();
      let total = 0;
      for (const occurrence of source.matchAll(pattern)) {
        total++;
        const tail = /^[ \t]+(\p{L}+(?:[-’']\p{L}+)*)(?:[ \t]+(\p{L}+(?:[-’']\p{L}+)*))?/u
          .exec(source.slice(occurrence.index + occurrence[0].length));
        if (!tail || !matchesLanguage(tail[1])) continue;
        const forms = [tail[1]];
        if (tail[2] && matchesLanguage(tail[2])) forms.push(tail[1] + " " + tail[2]);
        for (const form of forms) {
          const key = form.toLowerCase();
          counts.set(key, (counts.get(key) ?? 0) + 1);
          spelling.set(key, form);
        }
      }
      if (total) {
        const [best] = [...counts].sort(([a, n], [b, m]) => m - n || b.length - a.length);
        if (!best || best[1] * 2 <= total) break;
        const [key, support] = best;
        const first = choices[0]?.toLowerCase();
        if (single && support < 2 && first && first.split(" ")[0] !== key.split(" ")[0]) break;
        if (first === key || first?.startsWith(key + " ")) break;
        return [spelling.get(key) ?? key, ...choices.filter(s => s.toLowerCase() !== key)].slice(0, MAX_OPTIONS);
      }
      anchor.shift();
    }
    return choices;
  }

  return { add, completeWords, addContextPair, preferDocumentRepeat };
})();
