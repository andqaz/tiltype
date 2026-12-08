/** Кодирует текст в подслова общего BPE и восстанавливает исходные байты UTF-8. */
class WriterTokenizer {
  constructor(model) {
    const bytes = [...Array(256).keys()];
    let extra = 256;
    this.alphabet = bytes.map(i => String.fromCodePoint(
      (i >= 33 && i <= 126 || i >= 161 && i <= 172 || i >= 174) ? i : extra++));
    this.inverse = new Map(this.alphabet.map((c, i) => [c, i]));
    this.vocab = model.vocab;
    this.tokens = Object.keys(this.vocab).sort((a,b) => this.vocab[a]-this.vocab[b]);
    this.rank = new Map(model.merges.map((pair,i) => [Array.isArray(pair) ? pair.join(" ") : pair,i]));
    this.encoder = new TextEncoder();
    this.decoder = new TextDecoder();
  }
  /** Разбивает текст по правилам ByteLevel и применяет слияния в порядке обучения. */
  encode(text) {
    const chunks = text.match(/'s|'t|'re|'ve|'m|'ll|'d| ?\p{L}+| ?\p{N}+| ?[^\s\p{L}\p{N}]+|\s+(?!\S)|\s+/gu) || [];
    return chunks.flatMap(chunk => {
      let pieces = Array.from(this.encoder.encode(chunk), b => this.alphabet[b]);
      while (pieces.length > 1) {
        let best = Infinity, index = -1;
        for (let i=1;i<pieces.length;i++) {
          const rank = this.rank.get(pieces[i-1]+" "+pieces[i]);
          if (rank < best) { best=rank; index=i; }
        }
        if (index<0) break;
        pieces.splice(index-1,2,pieces[index-1]+pieces[index]);
      }
      return pieces.map(p => this.vocab[p]);
    });
  }
  /** Декодирует последовательность токенов, включая части одного символа. */
  decode(ids) {
    return this.decoder.decode(Uint8Array.from([...ids.map(i=>this.tokens[i]).join("")], c=>this.inverse.get(c)));
  }
}

/**
 * Дополняет одно слово при пустом фразовом прогнозе. Общий Transformer оценивает
 * варианты в контексте документа. Возврат последнего подслова позволяет выбрать
 * как слитный токен с окончанием, так и окончание из нескольких токенов.
 */
function completeWord(text, preferred, typed, sharedWindow) {
  if (!/^\p{L}{2,}$/u.test(typed)) return [];
  const selected = ["ru","kk","en"].indexOf(preferred);
  let lang = selected >= 0 ? selected : language(text + typed);
  if (lang < 0) lang = language(text.trimEnd());
  if (lang < 0) return [];

  const ids = tokenizer.encode(sharedWindow ? " " + typed : text + typed);
  const last = ids.pop();
  if (last === undefined) return [];
  const required = tokenizer.tokens[last];
  // В настольном гибридном режиме сохраняем начало окна, когда набранные
  // буквы занимают несколько BPE-токенов. Оно уже рассчитано генератором.
  const root = sharedWindow
    ? [...[1, ...tokenizer.encode(text.trimEnd())].slice(-sharedWindow), ...ids].slice(-120)
    : [1,...ids].slice(reserveContext ? -120 : -126);
  const complete = new Map();
  let states = [{ids:[], score:0}];
  for (let depth=0; depth<7 && states.length; depth++) {
    const next = [];
    for (const state of states) {
      forward([3+lang,...[...root,...state.ids].slice(-127)]);
      let peak = -Infinity;
      for (let i=2;i<logits.length;i++) {
        if (i===2 || i>=6) peak=Math.max(peak,logits[i]);
      }
      let mass=0, stopMass=0;
      const best=[];
      for (let i=2;i<logits.length;i++) {
        if(i>=3 && i<6) continue;
        const probability=Math.exp(logits[i]-peak);
        mass+=probability;
        if(depth && wordBoundary[i]) { stopMass+=probability; continue; }
        if(i===2 || (!depth && !tokenizer.tokens[i].startsWith(required))) continue;
        if(best.length===4 && logits[i]<=logits[best[3]]) continue;
        best.push(i);
        best.sort((a,b)=>logits[b]-logits[a]);
        if(best.length>4) best.pop();
      }
      if(depth && stopMass>0) {
        const tail=state.ids.map(i=>tokenizer.tokens[i]).join("").slice(required.length);
        const suffix=tokenizer.decoder.decode(Uint8Array.from(tail,c=>tokenizer.inverse.get(c)));
        if(/^\p{L}+$/u.test(suffix) &&
           (lang===2 ? /^[a-z]+$/i : /^\p{Script=Cyrillic}+$/u).test(suffix)) {
          const word=typed+suffix;
          const score=state.score+Math.log(stopMass/mass);
          complete.set(word,Math.max(complete.get(word)??-Infinity,score));
        }
      }
      for(const id of best) {
        const score=state.score+logits[id]-peak-Math.log(mass);
        next.push({ids:[...state.ids,id],score});
      }
    }
    states=next.sort((a,b)=>b.score-a.score).slice(0,4);
    const leader=Math.max(-Infinity,...complete.values());
    if(states.every(s=>s.score<leader)) break;
  }
  return [...complete.keys()].sort((a,b)=>complete.get(b)-complete.get(a)).slice(0,3);
}

/** Выбирает продолжения из уже введённого текста и фильтрует вставку по Tab.
 * Работает в Worker. Использует только префикс документа в текущей ревизии.
 */
function priorCompletion(history, before, typed, phraseDepth = 3, evidence = {confirmed:false}) {
  const tokens = s => [...s.matchAll(/[\p{L}\p{M}\d]+(?:[-’'][\p{L}\p{M}\d]+)*/gu)];
  const query = tokens(before.split(/[.!?…\n]/u).pop()).slice(-5).map(m=>m[0].toLowerCase());
  const partial = typed.toLowerCase();
  const candidates = new Map();
  // Подтверждаем пару в разных окружениях: два повтора одной и той же
  // строки документа сами по себе не показывают, что сочетание устойчиво.
  const anchor = query.at(-1);
  const trackPair = !partial && anchor?.length >= 4 && /\p{L}[ \t]+$/u.test(before);
  const pairContexts = new Set();
  let pairWord = "", conflictingPair = false;
  let bestSpan = "", bestDepth = 1;
  for (const line of history.split(/[\r\n]+/u)) {
    const items = tokens(line);
    for (let i=0; i<items.length; i++) {
      const item=items[i], word=item[0];
      if (!word.toLowerCase().startsWith(partial)) continue;
      let depth=0;
      while (depth<query.length && i>depth && items[i-depth-1][0].toLowerCase()===query[query.length-depth-1]) {
        const previous=items[i-depth-1], next=items[i-depth];
        if (/[.!?…]/u.test(line.slice(previous.index+previous[0].length,next.index))) break;
        depth++;
      }
      if (trackPair && depth === 1 && !conflictingPair) {
        const previous = items[i-1];
        if (/^[ \t]+$/u.test(line.slice(previous.index + previous[0].length, item.index))) {
          if (pairWord && word.toLowerCase() !== pairWord.toLowerCase()) conflictingPair = true;
          else {
            pairWord = word;
            const left = items[i-2];
            const sameClause = left && /^[ \t]+$/u.test(line.slice(left.index + left[0].length, previous.index));
            pairContexts.add(sameClause ? left[0].toLowerCase() : "");
          }
        }
      }
      if (depth>=bestDepth && depth>=2) {
        // Последнее равноценное утверждение учитывает исправления в документе.
        const tail=line.slice(item.index).match(/^[^.!?…;:\n]{1,120}[.!?…]?/u)?.[0] || "";
        const parts=tokens(tail);
        if (parts.length) {
          bestDepth=depth;
          bestSpan=(parts.length>5 ? tail.slice(0,parts[4].index+parts[4][0].length) : tail).trim();
        }
      }
      if (partial.length>=3 && word.length>=partial.length) {
        const key=word.toLowerCase();
        const old=candidates.get(key);
        candidates.set(key,{word,count:(old?.count||0)+1,depth:Math.max(old?.depth||0,depth)});
      }
    }
  }
  if (bestSpan) {
    evidence.confirmed = true;
    if (/[—:]\s*$/u.test(before)) return bestSpan;
    if (bestDepth < phraseDepth) return tokens(bestSpan)[0][0];
    return bestDepth < 4 ? bestSpan.replace(/[.!?…]+$/u,"") : bestSpan;
  }
  if (!conflictingPair && pairContexts.size >= 2 && /^\p{L}[\p{L}\p{M}’'-]+$/u.test(pairWord)) {
    evidence.confirmed = true;
    return pairWord;
  }
  const ranked=[...candidates.values()].sort((a,b)=>b.depth-a.depth || b.count-a.count);
  const first=ranked[0];
  if (!first || first.word.length<partial.length+2) return "";
  const next=ranked[1];
  if (!next || first.depth>next.depth || first.count>=3*next.count) {
    // Совпадение окружения либо несколько повторов отличают термин документа
    // от случайного слова с теми же начальными буквами.
    evidence.confirmed = first.depth > (next?.depth ?? 0) ||
      first.count >= 2 && first.count >= 3 * (next?.count ?? 0);
    return first.word;
  }
  return "";
}

/** Формирует список по фактически добавляемому суффиксу, сохраняя порядок. */
function compactChoices(neural, history, before, typed) {
  const prior=priorCompletion(history,before,typed);
  // У авторской цитаты в истории могут быть намеренные повторы. Ограничиваем
  // только зацикленный прогноз модели, прежде чем он попадёт во вставку Tab.
  const generated = typed ? neural : neural.map(text => text.replace(
    /(?<![\p{L}\p{M}’'-])(\p{L}+(?:[’'-]\p{L}+)*)[ \t]+\1[ \t]+\1(?![\p{L}\p{M}’'-]).*$/iu, "$1"));
  const choices=[prior,...generated];
  return [...new Set(choices.filter(s=>s && s.toLowerCase().startsWith(typed.toLowerCase()) &&
    Array.from(s.slice(typed.length).trimEnd()).length>=2))].slice(0,3);
}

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
function russianAgreement(before, forms) {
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
    return entry[2].some(compatible) ? 1 : -1;
  };
}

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

/**
 * Уточняет первый ответ Transformer по частотам следующих слов в обучающем корпусе.
 * Приоритет получают более длинные совпадения и варианты, поддержанные обоими источниками.
 */

/** Читает компактную запись и сглаживает редкие наблюдения четырьмя дополнительными исходами. */
function nextWordEvidence(index, terms) {
  for (let size = Math.min(3, terms.length); size >= 1; size--) {
    const record = index[terms.slice(-size).join(" ")];
    if (typeof record !== "string") continue;
    const [total, ...pairs] = record.split(" ");
    const options = [];
    for (let i = 0; i < pairs.length; i += 2) {
      options.push({word:pairs[i], share:Number(pairs[i+1]) / (Number(total) + 4)});
    }
    return {size, options};
  }
}

/** Ищет устойчивую пару в начале фразы; при разногласии источников воздерживается. */
function openingNextWord(index, term, legacy, confirm) {
  const record = index?.[term];
  if (typeof record !== "string") return [];
  const [total, word, count, , second] = record.split(" ");
  if (!word || word.length < 2) return [];
  const n = Number(count), share = n / Number(total);
  const same = legacy[0]?.[0] === word.toLowerCase();
  const independentLead = same && Number(legacy[0][1]) >= 2 * Number(legacy[1]?.[1] ?? 1);
  if (n >= 12 && (share >= .86 || independentLead && share >= .32 && n >= 2 * Number(second ?? 0))) {
    return [word];
  }
  // У коротких служебных слов обычно нет записи в прежнем словаре.
  // Для редкой пары требуется независимое совпадение с первым словом Transformer.
  if (n >= 4 && share === 1 && !legacy.length &&
      confirm()?.match(/^\p{L}+/u)?.[0].toLowerCase() === word.toLowerCase()) return [word];
  return [];
}

/** Возвращает до трёх вариантов, сохраняя подтверждённую фразу модели целиком. */
function blendNextWords(before, generated, index) {
  if (!index) return generated;
  const tail = before.toLowerCase().match(/(?:\p{L}+[ \t]+){1,3}$/u)?.[0];
  if (!tail) return generated;
  const terms = tail.trim().split(/\s+/u);
  const evidence = nextWordEvidence(index, terms);
  if (!evidence) return generated;
  const {size, options} = evidence;
  const head = text => text?.match(/^\p{L}+(?:[-’']\p{L}+)*/u)?.[0]?.toLowerCase();
  const generatedHeads = generated.map(head);
  const proposals = [];
  for (const {word,share} of options) {
    if (share < (size === 1 ? .12 : .06)) continue;
    const key = word.toLowerCase();
    const neuralRank = generatedHeads.indexOf(key);
    let text = neuralRank >= 0 ? generated[neuralRank] : word;
    // Одну букву Tab не экономит. Дополняем её только при устойчивом продолжении.
    if (text.length === 1) {
      const next = nextWordEvidence(index, [...terms, key]);
      if (!next || next.size < 2 || next.options[0].share < .4) continue;
      text += " " + next.options[0].word;
    }
    proposals.push({text, score:share + (neuralRank >= 0 ? .12 / (1 + neuralRank) : 0)});
  }
  if (!proposals.length) return generated;
  proposals.sort((a,b) => b.score - a.score);
  const gates = [0,.33,.14,.12];
  const corpusFirst = proposals[0].score >= gates[size];
  const order = corpusFirst
    ? [proposals[0].text, generated[0], ...proposals.slice(1).map(option => option.text), ...generated]
    : [generated[0], proposals[0].text, ...generated.slice(1), ...proposals.slice(1).map(option => option.text)];
  const seen = new Set();
  return order.filter(text => {
    const word = head(text);
    if (!word || seen.has(word)) return false;
    seen.add(word);
    return true;
  }).slice(0,3);
}

/**
 * Сверяет продолжение после пробела с корпусом активного языка.
 * Worker использует короткий контекст только при выраженном предпочтении
 * одной словоформы. История документа и личные варианты учитываются отдельно.
 */

/** Возвращает продолжения для текста перед курсором с учётом выбранного языка. */
function contextualNextWords(text, before, preferred) {
  const clause = before.toLowerCase().split(/[.!?…\n]/u).at(-1);
  const terms = clause.match(words) ?? [];
  if (!terms.length) return suggest(text, preferred);
  const active = writerLanguages.includes(preferred) ? preferred : writerLanguages[language(clause)];
  const contexts = writerLexicons[active]?.contexts;
  const key = terms.slice(-2).join(" ");
  const record = contexts?.[key];
  const pairs = typeof record === "string" ? record.split(" ").map(entry => entry.split(":")) : [];
  const [leader, runnerUp] = pairs;
  // Усечённый частотный список скрывает редкие слова. Даже единственный
  // кандидат требует нескольких независимых употреблений в корпусе.
  const count = Number(leader?.[1] ?? 0);
  const short = terms.length === 1;
  const decisive = count >= (short ? 20 : 6) && count >= (short ? 4 : 3) * Number(runnerUp?.[1] ?? 1);
  if (short) {
    if (decisive) return [leader[0]];
    const index = writerLexicons[active]?.nextWords;
    return index ? openingNextWord(index, key, pairs, () => suggest(before.trimStart().split(/[.!?…\n]/u).at(-1).trimStart(), active)[0]) : [];
  }
  // Адаптер обучен на отдельных репликах. Для достаточно выразительной
  // реплики оцениваем текст у курсора; совпадения с документом добавит compactChoices.
  const localTurn = active === "kk" && conversationStrength >= .6 && terms.length >= 3;
  const generated = suggest(localTurn ? before : text, active ?? preferred);
  const index = writerLexicons[active]?.nextWords;

  const first = generated[0]?.toLowerCase().match(words)?.[0];
  // Корпусный словарь отфильтрован по длине: короткие предлоги
  // могут отсутствовать даже у устойчивых оборотов.
  const original = !decisive || first === leader[0] || first && first.length < 4 ? generated : [leader[0], ...generated].slice(0,3);
  const general = blendNextWords(before, original, index);
  const ranked = active === "kk" && conversationStrength > 0
    ? rankConversationChoices(before, general, writerLexicons.kk.dialogue.transitions, conversationStrength) : general;
  return active === "kk" ? agreeKazakhProgressive(before, ranked) : ranked;
}

/**
 * Сопоставляет продолжения казахской реплики с переходами из диалогов.
 * Совпадение нескольких слов весит больше общей модели окончания глагола.
 */

/** Возвращает обновлённый список с сохранением фразы для уже известного первого слова. */
function rankConversationChoices(before, choices, transitions, strength) {
  if (!transitions || strength <= 0) return choices;
  const tail = before.toLowerCase().match(/(?:[а-яёәіңғүұқөһ]+[ \t]+){1,3}$/u)?.[0];
  if (!tail) return choices;
  const terms = tail.trim().split(/\s+/u);
  const near = terms.at(-1);
  const keys = [];
  for (let size = terms.length; size >= 1; size--) {
    keys.push([terms.slice(-size).join(" "), [0, .70, 1.05, 1.25][size]]);
  }
  for (const size of [4, 3, 2]) {
    if (near.length <= size + 1) continue;
    const suffix = "~" + near.slice(-size);
    if (terms.length >= 2) keys.push([terms.at(-2) + " " + suffix, .88]);
    keys.push([suffix, .52]);
  }
  const head = text => text?.match(/^\p{L}+/u)?.[0].toLowerCase();
  const heads = choices.map(head);
  let best, bestScore = 0;
  for (const [key, weight] of keys) {
    const record = transitions[key];
    if (typeof record !== "string") continue;
    const [total, word, count, , second] = record.split(" ");
    if (word.length < 2) continue;
    const share = Number(count) / (Number(total) + 6);
    const margin = (Number(count) - Number(second ?? 0)) / (Number(total) + 6);
    const rank = heads.indexOf(word);
    const score = Number(weight) * (.7 * share + .3 * margin) + (rank >= 0 ? .09 / (1 + rank) : 0);
    if (score > bestScore) {
      bestScore = score;
      best = rank >= 0 ? choices[rank] : word;
    }
  }
  if (!best || bestScore < .18 || head(best) === heads[0]) return choices;
  const rest = choices.filter(text => head(text) !== head(best));
  const first = bestScore * Math.min(1, strength) >= .4;
  rest.splice(first ? 0 : Math.min(1, rest.length), 0, best);
  return rest.slice(0,3);
}

/**
 * Согласует вспомогательный глагол казахского длительного настоящего времени
 * с явным подлежащим. Worker вызывает функцию после выбора продолжений.
 */

/** Возвращает варианты с согласованным лицом, сохраняя порядок и пунктуацию. */
function agreeKazakhProgressive(before, choices) {
  const clause = before.toLowerCase().split(/[.!?…,:;—\n]/u).at(-1).trim();
  const terms = clause.split(/\s+/u);
  const subject = terms[0];
  const endings = {
    "мен":["мын","мін"], "біз":["мыз","міз"], "сен":["сың","сің"],
    "сіз":["сыз","сіз"], "сендер":["сыңдар","сіңдер"], "сіздер":["сыздар","сіздер"],
  };
  if (!Object.hasOwn(endings, subject) || terms.length < 2 || terms.length > 8 ||
      !/\p{L}п$/u.test(terms.at(-1))) return choices;
  // В сложном предложении у деепричастия может быть другое подлежащее.
  if (terms.slice(1,-1).some(word => /^(?:мен|сен|сіз|біз|ол|олар|кім|және|сендер|сіздер)$|(?:ғанда|генде|қанда|кенде)$/u.test(word))) return choices;
  const seen = new Set();
  const result = [];
  for (const choice of choices) {
    const form = choice.replace(/^(жатыр|отыр|тұр|жүр)(?:мын|мін|мыз|міз|сыңдар|сіңдер|сыздар|сіздер|сың|сің|сыз|сіз)?(?![\p{L}\p{M}-])(?: (ма|ме|ба|бе|па|пе)(?![\p{L}\p{M}-]))?/u,
      (_, stem, particle) => {
        const front = stem === "жүр";
        const verb = stem + endings[subject][Number(front)];
        if (!particle) return verb;
        const consonant = verb.endsWith("р") ? "м" : "б";
        return verb + " " + consonant + (front ? "е" : "а");
      });
    const first = form.match(/^\p{L}+/u)?.[0] ?? form;
    if (!seen.has(first)) result.push(form);
    seen.add(first);
  }
  return result;
}

/**
 * Загружает малый казахский адаптер в WASM и оценивает разговорный стиль.
 * Для определения регистра нужны только слова текущей фразы перед пробелом.
 */
let conversationProfile, conversationStrength = 0;

/** Проверяет размер матриц до копирования в зарезервированную память декодера. */
function loadConversationAdapter(profile) {
  conversationProfile = undefined;
  if (!profile) return;
  if (!engine.dialogue_count || profile.weights.length !== engine.dialogue_count() ||
      !profile.weights.every(Number.isFinite)) throw Error("Invalid dialogue adapter");
  new Float32Array(engine.memory.buffer, engine.dialogue_address(), profile.weights.length).set(profile.weights);
  conversationProfile = {features:profile.features, gain:profile.gain};
}

/** Вычисляет ограниченный вес поправки; короткое приветствие сохраняет прежний прогноз. */
function conversationGain(before, profile) {
  if (!profile) return 0;
  const clause = before.toLowerCase().split(/[.!?…\n]/u).at(-1);
  const words = (clause.match(/\p{L}+/gu) ?? []).slice(-8);
  if (words.length < 2) return 0;
  const features = new Set(words);
  for (const word of words) if (word.length >= 4) features.add("~" + word.slice(-3));
  let score = 0;
  for (const feature of features) {
    if (Object.hasOwn(profile.features, feature)) score += profile.features[feature];
  }
  return profile.gain * Math.min(1, Math.max(0, (score / Math.sqrt(words.length) + .4) / 1.7));
}

/** Рабочий поток локального Transformer. Веса загружаются один раз на документ. */
let engine, tokenizer, logits, snippet, cutoff, useLexicon;
let cached = [];
let reserveContext = false;
const words = /\p{L}+(?:[-’']\p{L}+)*/gu;
const stop = /[.!?…]+[»”"') ]*/u;
/** Проверяет контракт с WASM перед созданием представлений памяти. */
function decoderExports(exports) {
  const {memory, weight_count, weight_address, snippet_address, logits_address, step, detect} = exports;
  if (!(memory instanceof WebAssembly.Memory) ||
      typeof weight_count !== "function" || typeof weight_address !== "function" ||
      typeof snippet_address !== "function" || typeof logits_address !== "function" ||
      typeof step !== "function" || typeof detect !== "function") {
    throw Error("Invalid decoder exports");
  }
  return {memory, weight_count, weight_address, snippet_address, logits_address, step, detect,
    dialogue_count:exports.dialogue_count, dialogue_address:exports.dialogue_address, dialogue_scale:exports.dialogue_scale};
}
function guess(ids) {
  const tail=ids.slice(-8);
  snippet.set(tail);
  engine.detect(tail.length);
  const values=Array.from(logits.slice(0,3));
  const max=Math.max(...values);
  return [values.indexOf(max), 1/values.reduce((s,v)=>s+Math.exp(v-max),0)];
}
function language(text) {
  let terms=(text.split(/[.!?…\n]/u).pop().match(words)||[]).slice(-4);
  if (!terms.length) return -1;
  const ascii=w=>/^[\x00-\x7f]+$/.test(w);
  const last=terms[terms.length-1];
  while (terms.some(w=>ascii(w)!==ascii(last))) terms.shift();
  const single=guess(tokenizer.encode(" "+last));
  if (/[әғқңөұүһі]/iu.test(terms.join(" "))) return 1;
  const pred=terms.length === 1 ? single : guess(tokenizer.encode(" "+terms.join(" ")));
  return pred[1]<.80 || terms.length===1 && single[1]<.94 && !ascii(last) && !/[әғқңөұүһі]/iu.test(last) ? -1 : pred[0];
}
function forward(row) {
  let pos=0;
  while(pos < row.length-1 && row[pos]===cached[pos]) pos++;
  const classify = row[0] === 4 && conversationStrength > 0 ? 2 : 1;
  for (;pos<row.length;pos++) engine.step(row[pos], pos, pos === row.length-1 ? classify : 0);
  cached=row;
}
/** Генерирует фразу или останавливается после первого слова при наборе префикса. */
function candidate(text,preferred,typed,excluded,wordOnly=false) {
  const lang=["ru","kk","en"].indexOf(preferred);
  const active=lang<0 ? language(text+typed) : lang;
  if(active<0) return [];
  const partial=typed.toLowerCase();
  const allowed=partial ? first.map((possible,i)=>{
    if(!possible) return false;
    const candidate=initialPieces[i];
    return candidate.length>0 && (partial.startsWith(candidate)||candidate.startsWith(partial));
  }) : first;
  // Оставляем место для генерации, чтобы сдвиг окна на каждом подслове
  // не сбрасывал весь KV-кэш длинного префикса.
  const prefix=[1,...tokenizer.encode(text.trimEnd())];
  const input=reserveContext ? prefix.slice(-96) : prefix, generated=[];
  let ended=false, confident;
  for(let step=0;step<32;step++) {
    forward([3+active,...input.slice(-127)]);
    let best=-Infinity, id=2;
    for(let i=0;i<logits.length;i++){
      if(i<2 || (i>=3 && i<6) || (!step && (!allowed[i] || excluded.has(i)))) continue;
      if(logits[i]>best){best=logits[i];id=i;}
    }
    if(!step) {
      if(!Number.isFinite(best)) return [];
      excluded.add(id);
    }
    let sum=0;
    for(let i=2;i<logits.length;i++) if((i===2||i>=6) && (step||allowed[i])) sum+=Math.exp(logits[i]-best);
    const token=tokenizer.decode([id]), prefix=tokenizer.decode(generated);
    if (wordOnly && step && wordBoundary[id] && /\p{L}$/u.test(prefix)) {
      const word=prefix.trimStart();
      return word.toLowerCase().startsWith(partial) && /^\p{L}+$/u.test(word) ? [word] : [];
    }
    // Запоминаем последнюю уверенную границу, не запуская генератор повторно.
    if(step && confident===undefined && tokenizer.tokens[id].startsWith("Ġ") &&
       1/sum<.30 && /\p{L}/u.test(prefix)) confident=prefix.trim();
    if(id===2 || step && ((tokenizer.tokens[id].startsWith("Ġ") && 1/sum<cutoff && /\p{L}/u.test(prefix)) ||
                           (/^[.!?…]+[»”"')]*$/u.test(token) && 1/sum<.65))){ended=true;break;}
    generated.push(id);input.push(id);
    if(/[.!?…\n]/u.test(tokenizer.decode(generated))){ended=true;break;}
  }
  let value=tokenizer.decode(generated);
  if(!value.startsWith(" ")) return [];
  value=value.trimStart().split("\n")[0];
  const terminal=stop.exec(value);
  if(terminal) value=value.slice(0,terminal.index+terminal[0].length);
  else if(!ended) value=value.slice(0,Math.max(0,value.lastIndexOf(" ")));
  const terms=[...value.matchAll(words)];
  if(!terms.length || (active===2 ? /\p{Script=Cyrillic}/u : /[a-z]/i).test(terms[0][0])) return [];
  if(terms.length>12) value=value.slice(0,terms[12].index);
  if(confident && value.startsWith(confident) && confident.length<value.trim().length) {
    if(terms.length>=3 && (confident.match(words)||[]).length<3) {
      if(terms.length>3) value=value.slice(0,terms[2].index+terms[2][0].length).split(/[,;:]/u)[0].trimEnd();
    } else value=confident;
  }
  return value.toLowerCase().startsWith(partial) && value.trim().length>partial.length ? [value.trim()] : [];
}
function suggest(text,preferred,typed="") {
  const excluded=new Set();
  const choices=candidate(text,preferred,typed,excluded);
  if(!choices.length) return typed ? completeWord(text,preferred,typed) : [];
  for(let i=0;i<2;i++) {
    const [option]=candidate(text,preferred,typed,excluded);
    if(option && !choices.includes(option)) choices.push(option);
  }
  if(typed) {
    // Пока пользователь набирает слово, однословный вариант заканчивается на букве.
    const cleaned=choices.map(option=>{
      const match=/^(\p{L}+)[\p{P}\s]*$/u.exec(option);
      return match ? match[1] : option;
    }).filter(option=>option.length>typed.length);
    return cleaned.length ? [...new Set(cleaned)] : completeWord(text,preferred,typed);
  }
  return choices;
}
let first, wordBoundary, initialPieces;
onmessage=async ({data})=>{
  try {
    if(data.wasm){
      const module=await WebAssembly.instantiate(data.wasm,{env:{tanhf:Math.tanh,expf:Math.exp}});
      engine=decoderExports(module.instance.exports);
      const raw=new Uint16Array(data.weights);
      if(raw.length!==engine.weight_count()) throw Error("Invalid model size");
      const table=Float32Array.from({length:65536},(_,i)=>{
        const exp=i>>10&31,m=i&1023;
        return (i>>15?-1:1)*(exp===0 ? m*2**-24 : (1+m/1024)*2**(exp-15));
      });
      const memory=engine.memory.buffer;
      const weights=new Float32Array(memory,engine.weight_address(),raw.length);
      for(let i=0;i<raw.length;i++) weights[i]=table[raw[i]];
      snippet=new Uint32Array(memory,engine.snippet_address(),8);
      tokenizer=new WriterTokenizer(data.tokenizer.model);
      logits=new Float32Array(memory,engine.logits_address(),tokenizer.tokens.length);
      first=tokenizer.tokens.map((s,i)=>s.startsWith("Ġ") && /^(?:\p{L}|�|$)/u.test(tokenizer.decode([i]).trimStart()));
      initialPieces=tokenizer.tokens.map((_,i)=>tokenizer.decode([i]).trimStart().toLowerCase());
      wordBoundary=tokenizer.tokens.map((raw,i)=>i===2 || raw.startsWith("Ġ") || /^[\s\p{P}]/u.test(tokenizer.decode([i])));
      cutoff=data.threshold;
      reserveContext=data.reserveContext===true;
      useLexicon=Boolean(data.lexicon);
      if (useLexicon) configureLexicalCompletion(data.lexicon);
      loadConversationAdapter(data.lexicon?.kk?.dialogue);
      postMessage({id:data.id,ready:true});
    }else {
      const typed=data.typed || "";
      conversationStrength = typed || !conversationProfile ? 0 : conversationGain(data.before ?? data.text, conversationProfile);
      if (conversationStrength > 0) engine.dialogue_scale(conversationStrength);
      if (typed && useLexicon) {
        const choices=lexicalCompletion(data.text,data.before ?? data.text,data.language,typed,data.history);
        postMessage({id:data.id,choices});
        return;
      }
      const neural=!typed && useLexicon
        ? contextualNextWords(data.text,data.before ?? data.text,data.language)
        : suggest(data.text,data.language,typed);
      const choices=data.compact ? compactChoices(neural,data.history || "",data.before || "",typed) : neural;
      postMessage({id:data.id,choices});
    }
  } catch(error) {postMessage({id:data.id,error:String(error)});}
};
