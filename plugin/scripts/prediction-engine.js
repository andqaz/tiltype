/**
 * Загружает выбранный движок прогноза и возвращает варианты для общего списка.
 * Словарь, однословная модель, фразовая модель и GRU используют локальные ресурсы.
 */
"use strict";

const tiltypePredictionEngine = (() => {
  const WORD = /\p{L}+(?:['’-]\p{L}+)*/gu;
  const LATIN = /^[a-z]+(?:['’-][a-z]+)*$/u;
  const RUSSIAN = /^[а-яё]+(?:['’-][а-яё]+)*$/u;
  const CYRILLIC = /^[а-яёәғқңөұүһі]+(?:['’-][а-яёәғқңөұүһі]+)*$/u;
  /** @type {Map<PredictionMode, Promise<NeuralModels>>} */
  const loading = new Map();

  /** @param {PredictionMode} mode */
  function prepare(mode) {
    if (mode === "dictionary") {
      return nextWord.load().then(() => ({}));
    }
    let pending = loading.get(mode);
    if (!pending) {
      pending = Promise.all(neuralEngine.LANGUAGES.map(async language => {
        try {
          const model = await loadNeuralModel(language, mode);
          return /** @type {const} */ ([language, model]);
        } catch (error) {
          console.warn("TilType AI: local model unavailable", language, error);
          return null;
        }
      })).then(entries => {
        const models = Object.fromEntries(entries.filter(entry => entry !== null));
        if (!Object.keys(models).length) loading.delete(mode);
        return models;
      });
      loading.set(mode, pending);
    }
    return pending;
  }

  /**
   * Подбирает продолжение по снимку курсора и текущим настройкам.
   * @param {PredictionCaret} caret @param {CorrectionSettings} options
   * @returns {Promise<string[]>}
   */
  async function suggest(caret, options) {
    const mode = options.predictionMode;
    const models = await prepare(mode);
    if (mode === "dictionary") {
      const word = nextWord.suggest(caret.before, options.language);
      return word ? [word] : [];
    }
    if (mode === "word") {
      const word = neuralEngine.suggest(caret.before, models, options.language);
      return word ? [word] : [];
    }
    // Сохраняем запятую и год в ключе поиска. Язык определяем по словам
    // перед ними: форма числа сама по себе не различает языки.
    // В старых казахских документах внутри кириллических слов встречается латинская i.
    // Нормализуем вход модели, сохраняя исходный текст документа и отдельные латинские слова.
    if ((options.language === "kk" || options.language === "auto") &&
        /(?:\p{Script=Cyrillic}[iI]|[iI]\p{Script=Cyrillic})\p{L}* $/u.test(caret.before)) {
      caret = { ...caret, before: caret.before.replace(/(?<=\p{Script=Cyrillic})i|i(?=\p{Script=Cyrillic})/giu,
        letter => letter === "I" ? "І" : "і") };
    }
    const boundary = /(?:^|[^\p{L}\p{N}_])(\p{L}+)([,;:]|[ \t]+(?:[—–]|1[0-9]{3}|20[0-9]{2})) $/u.exec(caret.before);
    const languageContext = boundary ? caret.before.slice(0, -boundary[2].length - 1) + " " : caret.before;
    const selected = neuralEngine.selectSentence(languageContext, models, options.language);
    if (!selected) return [];
    const history = options.predictionHistory ? caret.history ?? "" : "";
    const alphabet = selected.language === "en" ? LATIN : selected.language === "ru" ? RUSSIAN : CYRILLIC;
    // Поиск по истории может вернуть слова другого языка из того же документа.
    /** @param {string} phrase */
    const matchesLanguage = phrase => {
      const terms = phrase.toLowerCase().match(WORD);
      return Boolean(terms && terms.every(word => alphabet.test(word)));
    };
    /** @param {string[]} choices */
    function initialEndings(choices) {
      const endings = tiltypeSentenceEnding.offer(choices, caret.before, selected.model, matchesLanguage, history, selected.language !== "en");
      if (selected.language === "en") return endings;
      const frame = tiltypeEndingFrame.suggest(caret.before, choices, selected.model, matchesLanguage, selected.language);
      if (frame) return [frame, ...endings.filter(s => s !== frame)].slice(0, 3);
      const bridge = tiltypeEndingBridge.suggest(caret.before, choices, selected.model, matchesLanguage, history);
      const original = tiltypeTerminalPrediction.rank(endings, caret.before, selected.model, matchesLanguage);
      if (!bridge || bridge === original[0]) return original;
      // На казахской диагностической выборке составные варианты преждевременно
      // завершали фразу. Оставляем их для явного выбора после первой подсказки.
      if (selected.language === "ru" && !/[.!?…]$/u.test(endings[0] ?? ""))
        return [bridge, ...endings.filter(s => s !== bridge)].slice(0, 3);
      return original.length ? [original[0], bridge, ...original.slice(1).filter(s => s !== bridge)].slice(0, 3) : [];
    }
    /** @param {string[]} choices */
    function finish(choices) {
      const ranked = initialEndings(choices);
      if (selected.language === "en") return ranked;
      const long = tiltypeLongLead.rank(ranked, choices, caret.before, selected.model, matchesLanguage, history, selected.language === "ru");
      return history ? tiltypeParagraphEnding.rank(long, caret.before, history, selected.model, matchesLanguage) : long;
    }
    if (boundary) {
      const marker = /\d/u.test(boundary[2]) ? "#" : boundary[2].trim();
      const pairs = selected.model.phraseEvidence("%" + boundary[1].toLowerCase() + marker);
      const choices = pairs ? pairs.split("|").filter(matchesLanguage).slice(0, 3) : [];
      const ranked = tiltypePredictionTopic.addDomainOptions(choices, caret.before, selected.model, matchesLanguage);
      return finish(ranked);
    }
    const phrases = neuralPredictionOptions.complete(caret.before, history, selected).filter(matchesLanguage);
    const candidates = mode === "gru" ?
      neuralRecurrentPhraseOptions.apply(phrases, caret.before, history, selected.model).filter(matchesLanguage) : phrases;
    const topic = options.predictionHistory ? tiltypePredictionTopic.score(caret, selected.model, matchesLanguage) : undefined;
    const optionsWithPhrases = tiltypePhraseExtension.add(candidates, selected, matchesLanguage, topic);
    const ranked = tiltypePredictionTopic.extend(optionsWithPhrases, caret.before, history, selected.model.topics, matchesLanguage);
    const completed = tiltypePhraseExtension.completeWords(ranked, selected, matchesLanguage);
    const pairs = tiltypePhraseExtension.addContextPair(completed, caret.before, selected.model, matchesLanguage, selected.language);
    const domain = tiltypePredictionTopic.addDomainOptions(pairs, caret.before, selected.model, matchesLanguage);
    const sector = tiltypePredictionTopic.preferSectorPhrase(domain, caret.before, selected.model, selected.language, matchesLanguage);
    const repeats = selected.language === "en" ? sector :
      tiltypePhraseExtension.preferDocumentRepeat(sector, caret.before, history, selected.model, matchesLanguage);
    return finish(tiltypePredictionTopic.preferSubject(repeats, caret.before, selected.model, matchesLanguage));
  }

  return { prepare, suggest };
})();
