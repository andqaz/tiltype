/**
 * Подбирает словоформы по буквам у курсора и ближайшим словам документа.
 * Словарь определяет круг кандидатов, локальная модель оценивает их в контексте.
 */

const writerLanguages = ["ru", "kk", "en"];
const writerAlphabets = {
  en: /^[a-z]+$/u,
  ru: /^[а-яё]+$/u,
  kk: /^[а-яёәғқңөұүһі]+$/u,
};
const writerWordLimit = 8;
const writerContextLimit = 32_768;
let writerLexicons = {};

/** Индексирует частотные списки один раз при запуске Worker. */
function configureLexicalCompletion(resources) {
  writerLexicons = Object.fromEntries(Object.entries(resources).map(([lang, data]) => [
    lang, { ...data, entries: data.words.split("\n").map((word, rank) => ({word, rank}))
      .sort((a, b) => a.word < b.word ? -1 : Number(a.word > b.word)) }
  ]));
}

/** Находит начало диапазона словоформ, совпадающих с набранными буквами. */
function writerLowerBound(entries, prefix) {
  let low = 0, high = entries.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (entries[mid].word < prefix) low = mid + 1;
    else high = mid;
  }
  return low;
}

/** Собирает кандидатов по префиксу, включая менее частотные словоформы в точном контексте. */
function writerWordCandidates(before, partial, langs, active, prior, agreement = russianAgreement("", undefined)) {
  const terms = (before.toLowerCase().match(/(?:\p{L}+[ \t]+){1,3}$/u)?.[0] ?? "").trim().split(/\s+/u);
  const usable = word => word.startsWith(partial) && word.length >= partial.length + 2;
  const pool = new Map();
  for (const lang of langs) {
    const data = writerLexicons[lang];
    if (!data) continue;
    const {entries, phrases, pairs} = data;
    const near = terms.at(-1);
    const scores = new Map();
    for (let index = writerLowerBound(entries, partial); entries[index]?.word.startsWith(partial); index++) {
      const {word, rank} = entries[index];
      if (usable(word)) {
        const count = data.frequency?.[word];
        const frequency = typeof count === "number" ? count : 0;
        scores.set(word, -0.45 * Math.log1p(rank / 25) + 0.6 * Math.log1p(frequency));
      }
    }
    const boost = (word, strength) => {
      if (usable(word)) scores.set(word, (scores.get(word) ?? -4.5) + strength);
    };
    for (const [word, count] of pairs[near + "/" + partial.slice(0,3)] ?? []) {
      boost(word, Math.min(6, 1 + Math.log(count)));
    }
    for (const size of [1, 2]) {
      if (terms.length < size) continue;
      const key = terms.slice(-size).join(" ");
      const transitions = data.contexts?.[key];
      if (typeof transitions !== "string") continue;
      for (const entry of transitions.split(" ")) {
        const [word, count] = entry.split(":");
        boost(word, size * Math.log1p(Number(count)));
      }
    }
    for (const size of [2, 3]) {
      const key = terms.slice(-size).join(" ");
      if (terms.length >= size && Object.hasOwn(phrases, key)) boost(phrases[key], size === 3 ? 3 : 2.5);
    }
    for (const [word, score] of scores) {
      const adjusted = score - (lang === active ? 0 : 1.5) + 3 * agreement(word);
      pool.set(word, Math.max(adjusted, pool.get(word) ?? -Infinity));
    }
  }
  // История может содержать составной термин, которого нет в плоском словаре.
  if (prior && usable(prior) && langs.some(lang => prior.split(/[-’']/u).every(part => writerAlphabets[lang].test(part)))) {
    pool.set(prior, Math.max(0, pool.get(prior) ?? 0) + 7);
  }
  return [...pool].map(([word, score]) => ({word, score}))
    .sort((a,b) => b.score - a.score).slice(0, writerWordLimit);
}

/** Оценивает токены кандидатов на общем контексте, переиспользуя общие ветви BPE. */
function rankWriterWords(text, active, candidates) {
  // Используем то же окно, что быстрый генератор, чтобы сохранить KV-кэш.
  const window = reserveContext ? -96 : -118;
  const root = [3 + writerLanguages.indexOf(active), ...[1, ...tokenizer.encode(text.trimEnd())].slice(window)];
  const encoded = candidates.map(candidate => ({ ...candidate, ids: tokenizer.encode(" " + candidate.word), likelihood: 0 }));
  function visit(path, group, depth) {
    forward([...root, ...path]);
    let peak = -Infinity;
    for (let id = 2; id < logits.length; id++) {
      if (id === 2 || id >= 6) peak = Math.max(peak, logits[id]);
    }
    let mass = 0, boundary = 0;
    for (let id = 2; id < logits.length; id++) {
      if (id > 2 && id < 6) continue;
      const value = Math.exp(logits[id] - peak);
      mass += value;
      if (wordBoundary[id]) boundary += value;
    }
    const total = peak + Math.log(mass);
    const branches = new Map();
    for (const row of group) {
      const id = row.ids[depth];
      if (id === undefined) {
        row.likelihood += Math.log(boundary / mass);
      } else {
        row.likelihood += logits[id] - total;
        if (depth < 5) {
          if (!branches.has(id)) branches.set(id, []);
          branches.get(id).push(row);
        }
      }
    }
    for (const [id, rows] of branches) visit([...path, id], rows, depth + 1);
  }
  visit([], encoded, 0);
  return encoded.sort((a,b) =>
    (b.score + b.likelihood * 0.9) - (a.score + a.likelihood * 0.9));
}

/** Возвращает до трёх слов с исходным регистром и суффиксом, экономящим нажатие. */
function lexicalCompletion(text, before, preferred, typed, history = "") {
  const partial = typed.toLowerCase();
  if (partial.length < 2 || partial.length > 48) return [];
  const langs = writerLanguages.filter(lang => (preferred === "auto" || !preferred || lang === preferred)
    && writerAlphabets[lang].test(partial));
  if (!langs.length) return [];
  const recent = before.match(/(?:\p{L}+[ \t]+){1,3}$/u)?.[0] ?? "";
  // Язык соседнего слова применим только при совместимом алфавите.
  const contextLang = langs.length > 1 && recent.trim() && (/[әғқңөұүһі]/iu.test(recent) ? "kk" : writerLanguages[language(recent)]);
  const detected = langs.length > 1 && !langs.includes(contextLang) ? writerLanguages[language(typed)] : undefined;
  const active = langs.includes(contextLang) ? contextLang : langs.includes(detected) ? detected : langs[0];
  const evidence = history ? history.slice(-writerContextLimit) + "\n" + before : text;
  const repeat = {confirmed:false};
  const previous = priorCompletion(evidence, before, typed, 3, repeat).match(/^\p{L}+(?:[-’']\p{L}+)*/u)?.[0];
  const priorKey = previous?.toLowerCase();
  const forms = active === "ru" ? writerLexicons.ru?.grammar : undefined;
  const agreement = russianAgreement(before, forms);
  const dictionaries = langs.includes(contextLang) ? [active] : langs;
  const candidates = writerWordCandidates(before, partial, dictionaries, active, priorKey, agreement);
  if (!before.trim() && candidates.length >= 3 && !previous) {
    return candidates.slice(0,3).map(({word}) => {
      const suffix = word.slice(typed.length);
      return typed + (typed === typed.toUpperCase() ? suffix.toUpperCase() : suffix);
    });
  }
  // В корпусе предложения обычно начинаются с прописной. Приводим контекст
  // модели к этой форме, сохраняя исходное написание документа и префикса.
  const modelText = text.replace(/(^|[.!?…]\s+|\n)([\p{Ll}])/gu,
    (_, boundary, letter) => boundary + letter.toUpperCase());
  const fast = candidate(modelText, active, typed, new Set(), true)[0];
  // BPE может разделять уже набранный префикс иначе, чем готовое слово.
  // В этом случае ищем по последнему набранному токену, ограничивая длину словом.
  const constrained = fast ? [fast] : completeWord(modelText, active, typed, reserveContext ? 96 : 118);
  const hints = constrained.map(word => word.toLowerCase())
    .filter(word => word.startsWith(partial) && word.length >= partial.length + 2 && writerAlphabets[active].test(word));
  const ranked = candidates.length > 1 && before.trim() ? rankWriterWords(modelText, active, candidates) : candidates;
  const allCaps = typed === typed.toUpperCase();
  // Повторение становится первым вариантом, только если его поддерживает
  // ранжирование. Для казахского используем словоформы и при слабом декодере.
  const dictionary = ranked.map(({word}) => word);
  const prior = candidates.some(row => row.word === priorKey) ? priorKey : undefined;
  // При наличии словарных форм первая строка учитывает частоту и контекст.
  // Декодер расширяет список только словами из словаря или истории документа.
  const attested = hints.filter(word => word === prior || dictionaries.some(lang => {
    const entries = writerLexicons[lang]?.entries;
    return entries && entries[writerLowerBound(entries, word)]?.word === word;
  }));
  const lead = active !== "kk" && before.trim() && prior !== dictionary[0]
    ? attested[0] : dictionary[0];
  const order = [repeat.confirmed && prior, lead, dictionary[0], attested[0], ...dictionary.slice(1), ...attested.slice(1)];
  const pair = before.toLowerCase().match(/(\p{L}+[ \t]+\p{L}+)[ \t]+$/u)?.[1].replace(/[ \t]+/gu, " ");
  const transitions = pair && writerLexicons[active]?.contexts?.[pair];
  if (!repeat.confirmed && typeof transitions === "string") {
    // Таблица упорядочена по частоте. Сравниваем продолжения точной пары
    // только среди слов, которые пользователь ещё может набрать.
    const matches = transitions.split(" ").map(entry => entry.split(":"))
      .filter(([word]) => word.startsWith(partial) && word.length >= partial.length + 2 && agreement(word) >= 0);
    if (matches.length && Number(matches[0][1]) >= Math.max(5, 3 * Number(matches[1]?.[1] ?? 0))) {
      order.unshift(matches[0][0]);
    }
  }
  const first = order.find(Boolean);
  if (first && agreement(first) < 0) {
    // Сохраняем смысл предложенной леммы, если та же лемма имеет подходящую форму.
    const corrected = dictionary.find(word => agreement(word) > 0 && forms[word][0] === forms[first][0]);
    order.unshift(corrected ?? dictionary.find(word => agreement(word) > 0));
  }
  const distinct = [...new Set(order.filter(Boolean))];
  const compatible = distinct.filter(word => agreement(word) >= 0);
  return (compatible.length ? compatible : distinct).slice(0,3).map(word => {
    const tail = (word === prior ? previous : word).slice(typed.length);
    return typed + (allCaps ? tail.toUpperCase() : tail);
  });
}
