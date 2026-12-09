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
function completeWord(text, preferred, typed, sharedWindow, afterSpace = false) {
  if (!afterSpace && !/^\p{L}{2,}$/u.test(typed)) return [];
  const selected = ["ru","kk","en"].indexOf(preferred);
  let lang = selected >= 0 ? selected : language(text + typed);
  if (lang < 0) lang = language(text.trimEnd());
  if (lang < 0) return [];

  const ids = afterSpace ? [] : tokenizer.encode(sharedWindow ? " " + typed : text + typed);
  const last = ids.pop();
  if (!afterSpace && last === undefined) return [];
  const required = afterSpace ? "Ġ" : tokenizer.tokens[last];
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
        if(i===2 || (!depth && (!tokenizer.tokens[i].startsWith(required) || afterSpace && !first[i]))) continue;
        if(best.length===4 && logits[i]<=logits[best[3]]) continue;
        best.push(i);
        best.sort((a,b)=>logits[b]-logits[a]);
        if(best.length>4) best.pop();
      }
      if(depth && stopMass>0) {
        const tail=state.ids.map(i=>tokenizer.tokens[i]).join("").slice(required.length);
        const suffix=tokenizer.decoder.decode(Uint8Array.from(tail,c=>tokenizer.inverse.get(c)));
        if((!afterSpace || suffix.length >= 2) && /^\p{L}+$/u.test(suffix) &&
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
    // При наборе достаточно лидера. После пробела поиск продолжается, пока
    // незавершённая ветвь способна обойти третью полную словоформу.
    const leader=afterSpace ? [...complete.values()].sort((a,b)=>b-a)[2] ?? -Infinity : Math.max(-Infinity,...complete.values());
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
function compactChoices(neural, history, before, typed, agreePrior = undefined, language = "") {
  let prior=priorCompletion(history,before,typed);
  if (prior && !typed && agreePrior) {
    const agreed = agreePrior(before, [prior])[0];
    // При смене лица переносим только согласованный глагол, чтобы вопрос
    // собеседника не превратил утвердительный ответ в новый вопрос.
    if (agreed !== prior) prior = agreed.match(/^\p{L}+/u)?.[0] ?? "";
  }
  // У авторской цитаты в истории могут быть намеренные повторы. Ограничиваем
  // только зацикленный прогноз модели, прежде чем он попадёт во вставку Tab.
  const generated = typed ? neural : neural.map(text => text.replace(
    /(?<![\p{L}\p{M}’'-])(\p{L}+(?:[’'-]\p{L}+)*)[ \t]+\1[ \t]+\1(?![\p{L}\p{M}’'-]).*$/iu, "$1"));
  const choices=[prior,...generated].map(text => !typed && language === "en" && text === "i" ? "I" : text);
  const valid = choices.filter(s=>s && s.toLowerCase().startsWith(typed.toLowerCase()) &&
    (Array.from(s.slice(typed.length).trimEnd()).length>=2 || !typed && (language === "ru" && /^[авикосуя]$/iu.test(s) || language === "en" && /^[ai]$/iu.test(s))));
  if (typed) return [...new Set(valid)].slice(0,3);
  const head = text => text.toLowerCase().match(/^\p{L}+(?:['’-]\p{L}+)*/u)?.[0];
  const unique = new Map();
  for (const choice of valid) {
    const word = head(choice) ?? choice;
    if (!unique.has(word)) unique.set(word, choice);
  }
  // Повтор фрагмента в текущей реплике даёт локальную подсказку, даже
  // если ни одного похожего предложения нет в корпусе.
  const tokens = before.toLowerCase().split(/[.!?…\n]/u).at(-1).match(/\p{L}+(?:['’-]\p{L}+)*/gu) ?? [];
  if (tokens.length >= 3 && /\p{L}\s+$/u.test(before)) {
    const last = tokens.at(-1);
    for (let i=tokens.length-3; i>=0; i--) {
      if (tokens[i] !== last || (last.length < 4 && (i === 0 || tokens[i-1] !== tokens.at(-2)))) continue;
      const echo = tokens[i+1];
      if (echo.length >= 2 && echo !== last && !unique.has(echo)) {
        const options = [...unique.values()];
        // В удвоенном казахском сочетании деепричастия с коротким
        // вспомогательным глаголом автор уже набрал полный образец.
        const repeatedVerb = (language === "kk" || /[әғқңөұүһі]/u.test(last + echo)) && i === tokens.length-3 &&
          /[аеийп]$/u.test(last) && /^(?:тұр|отыр|жүр|бер|қой|кет|ал|көр)$/u.test(echo);
        options.splice(repeatedVerb ? 0 : 2,0,echo);
        return options.slice(0,3);
      }
      break;
    }
  }
  return [...unique.values()].slice(0,3);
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
function russianAgreement(before, forms, nounGender = "") {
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
    return entry[2].some(code => compatible(code) && (!nounGender || ["p","*",nounGender].includes(code[1]))) ? 1 : -1;
  };
}

const nounParadigms = new WeakMap();

/** Восстанавливает предмет вопроса о количестве в родительном множественного.
 * При двух подходящих предметах или неоднозначной словоформе оставляет выбор модели.
 */
function countedReplyNoun(before, history, choices, forms) {
  const question = history?.trim().toLowerCase().match(/(?:^|[.!?\n])\s*([^.!?\n]+)\?$/u)?.[1];
  if (!forms || !question || !/(?:^|\s)(?:сколько|скольких|хватит|достаточно|нужны|нужно)(?:\s|$)/u.test(question)) return choices;
  const count = before.toLowerCase().match(/(?:^|\s)(?:двух|тр[её]х|четыр[её]х|пяти|шести|семи|восьми|десяти|пять|шесть|семь|восемь|десять) ([а-яё]+)\s+$/u);
  if (!count || forms[count[1]]?.[1] !== 1 || !forms[count[1]][2].includes("1p")) return choices;
  const nouns = new Set();
  const words = question.match(/[а-яё]+/gu) ?? [];
  for (const [i,word] of words.entries()) {
    // Цель или место покупки вводит другую именную группу («яблок на пирог»).
    // Для омонимов форма без такого ограничения могла бы считаться множественной.
    if (Object.hasOwn(governedCases,words[i-1])) continue;
    const entry = forms[word];
    if (entry?.[1] === 0 && entry[2].some(code => code.endsWith("p"))) nouns.add(entry[0]);
  }
  if (nouns.size !== 1) return choices;
  const options = russianNounForms(forms,[...nouns][0]).filter(form => forms[form][2].includes("1p"));
  if (options.length !== 1) return choices;
  const noun = options[0];
  return [noun,...choices.filter(choice => choice.split(/[\s.,!?]/u)[0] !== noun)].slice(0,3);
}


/** Возвращает словоформы леммы, индексируя словарь при первом обращении. */
function russianNounForms(forms, lemma) {
  let paradigms = nounParadigms.get(forms);
  if (!paradigms) {
    paradigms = new Map();
    for (const [form, [lemma, kind]] of Object.entries(forms)) {
      if (kind !== 0) continue;
      if (!paradigms.has(lemma)) paradigms.set(lemma, []);
      paradigms.get(lemma).push(form);
    }
    nounParadigms.set(forms, paradigms);
  }
  return paradigms.get(lemma) ?? [];
}

/** Согласует именные подсказки после предлога с прилагательным.
 * Возвращает словарную форму той же леммы. Общий индекс строится при первом
 * несовпадении и освобождается вместе с исходным словарём Worker.
 */
function agreeRussianNouns(before, choices, dictionary) {
  const forms = dictionary?.grammar;
  const pair = before.toLowerCase().match(/(?:^|[^а-яё])([а-яё]+) ([а-яё]+) +$/u);
  if (!forms || !pair || !Object.hasOwn(governedCases, pair[1]) || forms[pair[2]]?.[1] !== 1) return choices;
  const compatible = russianAgreement(before, forms);
  const agreed = choices.map(choice => {
    const word = choice.toLowerCase().match(/^[а-яё]+/u)?.[0];
    const entry = forms[word];
    if (entry?.[1] !== 0 || compatible(word) >= 0) return choice;
    const candidates = russianNounForms(forms, entry[0]).filter(form => compatible(form) > 0);
    // При нескольких падежах предлог не определяет направление движения.
    // Оставляем решение контекстной модели.
    return candidates.length === 1 ? candidates[0] : choice;
  });
  const frames = dictionary.nounFrames;
  const left = before.slice(0,pair.index).toLowerCase().split(/[.!?,;:\n]/u).at(-1);
  if (!frames || !(left.match(/[а-яё]+/gu) ?? []).slice(-8).some(word => frames.actions.some(stem => word.startsWith(stem)))) return agreed;
  const adjective = forms[pair[2]][0];
  // У местоименных определений («другой», «этот») почти нет предметной семантики.
  if (/^(?:другой|этот|тот|такой|каждый|самый|один)$/u.test(adjective)) return agreed;
  for (const key of ["@" + pair[1] + "/" + adjective, "@" + adjective]) {
    const record = frames.contexts[key];
    if (typeof record !== "string") continue;
    const [total,...pairs] = record.split(" ");
    for (let i=0; i<pairs.length; i+=2) {
      if (Number(pairs[i+1]) / (Number(total)+2) < .19) break;
      // Словарь объединяет падежи омонимов («полка» от «полк» и «полка»).
      // Формы восстановленной леммы проверяем с её родом в именительном падеже.
      const genders = forms[pairs[i]]?.[2].filter(code => /^0[mfn]$/u.test(code)) ?? [];
      if (genders.length !== 1) continue;
      const fitsLemma = russianAgreement(before,forms,genders[0][1]);
      const candidates = russianNounForms(forms,pairs[i]).filter(form => fitsLemma(form) > 0);
      if (candidates.length !== 1) continue;
      const word = candidates[0];
      if (agreed[0]?.split(/[\s.,!?]/u)[0] === word) return agreed;
      return [word,...agreed.filter(choice => choice.split(/[\s.,!?]/u)[0] !== word)].slice(0,3);
    }
  }
  return agreed;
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
function blendNextWords(before, generated, index, verifyRank = undefined) {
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
  const gates = [0,.33,.14,.12];
  for (const {word,share} of options) {
    if (share < (size === 1 ? .12 : .06)) continue;
    const key = word.toLowerCase();
    const visibleRank = generatedHeads.indexOf(key);
    let neuralRank = visibleRank;
    // Широкий поиск может вытеснить корпусного лидера из короткого списка.
    // Проверяем слово напрямую лишь вблизи границы смены первой подсказки.
    if (verifyRank && visibleRank < 0 && word === options[0].word &&
        share >= gates[size] - .12 && share < gates[size]) neuralRank = verifyRank(key);
    let text = visibleRank >= 0 ? generated[visibleRank] : word;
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
 * Восстанавливает форму сказуемого в кратком ответе на предыдущий вопрос.
 * Работает с английскими вспомогательными глаголами и русским множественным лицом.
 */

/** Переносит в ответ подтверждённый вопросом глагол с согласованием лица. */
function agreeReplyVerb(before, history, language, choices) {
  // После явно названного подлежащего и связки личное местоимение
  // в именительном падеже редко начинает сказуемое утвердительной реплики.
  if (language === "en" && choices.length > 1 &&
      /(?:^|\s)(?:the|my|your|our|their|its|his|her|these|those) [a-z]+ (?:is|are|was|were)\s+$/iu.test(before) &&
      /^(?:i|we|they|he|she)(?:[.!?,]|$)/iu.test(choices[0])) {
    const predicate = choices.findIndex(choice => !/^(?:i|we|they|he|she)(?:[.!?,]|$)/iu.test(choice));
    if (predicate > 0) choices = [choices[predicate], ...choices.filter((_, index) => index !== predicate)];
  }
  const question = history?.trim().toLowerCase().match(/(?:^|[.!?…\n])\s*([^.!?…\n]{2,180})\??$/u)?.[1];
  if (!question) return choices;
  let response;
  if (language === "en") {
    const ask = question.match(/^(can|could|will|would|should|did|do|does|have|has|are|is|were|was) (you|they|he|she|it|there)\b/u);
    // В кратком ответе указательная именная группа заменяется местоимением.
    const nominal = question.match(/^(does|has|is|was) (?:the|this|that) [a-z]+\b|^(do|have|are|were) (?:these|those) [a-z]+\b/u);
    const modalNoun = question.match(/^(can|could|will|would|should|must) (?:the|our|your|these|those|my) ([a-z]+)\s+[a-z]/u);
    const nounQuestion = question.match(/^(does|did|is|was|has|do|are|were|have) (?:your|my|our|their|the|these|those) ([a-z]+)\s+[a-z]/u);
    const auxQuestion = ask?.[1] ?? nominal?.[1] ?? nominal?.[2] ?? modalNoun?.[1] ?? nounQuestion?.[1];
    const subject = ask?.[2] ?? (nominal?.[1] ? "it" : nominal?.[2] || modalNoun && /(?:s|children|people|men|women)$/u.test(modalNoun[2]) ? "they" : "");
    const reply = before.trim().toLowerCase().match(/^(yes|no),? (i|we|they|he|she|it|there)$/u);
    const nounReply = nounQuestion && reply && (
      ["does","is","was","has"].includes(nounQuestion[1]) ? ["she","he","it"].includes(reply[2]) :
      /(?:s|children|people|men|women)$/u.test(nounQuestion[2]) && reply[2] === "they");
    if (auxQuestion && reply && (nounReply || (subject === "you" ? ["i","we"].includes(reply[2]) : subject === reply[2]))) {
      const aux = reply[2] === "i" ? ({are:"am",were:"was"}[auxQuestion] ?? auxQuestion) : auxQuestion;
      response = reply[1] === "no" ? (aux === "can" ? "cannot" : aux + " not") : aux;
    }
  } else if (language === "ru") {
    const reply = before.trim().toLowerCase();
    if (/^(?:да,? )?мы (?:[а-яё-]+ ){0,4}(?:утром|вечером|днём|ночью|завтра|сегодня|дома|вместе|пешком)$/u.test(reply) &&
        (/^(?:когда|как|где|куда|во сколько)\s/u.test(question) ||
          /^да[, ]/u.test(reply) && /^вы\s/u.test(question) && history.trimEnd().endsWith("?"))) {
      const matches = [...question.matchAll(/(?:^|\s)([а-яё]{2,}?)(ете|ёте|ите)(сь)?(?=\s|$)/gu)];
      const verb = matches.length === 1 ? matches[0] : undefined;
      if (verb) {
        const form = verb[1] + ({ете:"ем",ёте:"ём",ите:"им"}[verb[2]]) + (verb[3] ? "ся" : "");
        // Слово внутри вопроса может оказаться существительным («в магазине»).
        // Для такой позиции проверяем предполагаемую глагольную пару по словарю.
        if (question.endsWith(verb[0].trim()) || attestedReplyForm(form)) response = form;
      }
    }
  }
  if (!response) return choices;
  const first = response.split(" ")[0];
  return [response, ...choices.filter(s => s.toLowerCase().match(/^\p{L}+/u)?.[0] !== first)].slice(0,3);
}


/** Проверяет точное вхождение русской словоформы в индекс настольного Worker. */
function attestedReplyForm(form) {
  const entries = writerLexicons.ru?.entries;
  return entries && entries[writerLowerBound(entries, form)]?.word === form;
}

/**
 * Ранжирует начало новой реплики по употреблению в начале высказывания.
 * Настольный Worker передаёт точный текст строки и варианты общего прогноза.
 */

/** Добавляет подтверждённое продолжение только в первые три позиции реплики. */
function rankTurnOpening(before, choices, openings, history = "") {
  if (!openings) return choices;
  const start = before.toLowerCase().replace(/’/gu, "'").split(/[.!?…\n]/u).at(-1).trimStart();
  if (!/^(?:\p{L}+(?:['-]\p{L}+)*[ \t]+){1,3}$/u.test(start)) return choices;
  const context = start.trim().split(/\s+/u).join(" ");
  const shortReply = history && openings["!" + context];
  let record = openings[context];
  if (typeof shortReply === "string") {
    const [total, , count, runner] = shortReply.split(" ");
    if (Number(count) >= 3 && Number(count) >= 2 * Number(runner) &&
        Number(count) >= .5 * Number(total)) record = shortReply;
  }
  if (typeof record !== "string") return choices;
  const [total, word, count, runner] = record.split(" ");
  const head = text => text?.toLowerCase().match(/^\p{L}+(?:['’-]\p{L}+)*/u)?.[0].replace(/’/gu,"'");
  const rank = choices.findIndex(text => head(text) === word);
  if (rank === 0) return choices;
  const confidence = (Number(count) - .5 * Number(runner)) / (Number(total) + 3);
  if (confidence < .27 || (Number(count) < 4 && record !== shortReply)) return choices;
  const candidate = rank < 0 ? word : choices[rank];
  const result = choices.filter(text => head(text) !== word);
  const first = confidence >= (record === shortReply || rank >= 0 ? .38 : .52);
  if (!first && !result.length) return choices;
  result.splice(first ? 0 : 1, 0, candidate);
  return result.slice(0,3);
}

/**
 * Выбирает продолжение по употреблению словоформ в репликах одного языка.
 * Настольный Worker вызывает функцию до согласования лица и числа.
 */

/** Сопоставляет конец реплики с обученными контекстами, сохраняя пунктуацию. */
function rankSpokenContext(before, choices, records, generalIndex = {}) {
  if (!records) return choices;
  const tokens = before.slice(-180).toLowerCase().replace(/’/gu, "'")
    .match(/\p{L}+(?:['-]\p{L}+)*|[^\p{L}\p{N}_\s]/gu) || [];
  for (let size = Math.min(3, tokens.length); size > 0; size--) {
    const key = tokens.slice(-size).join(" ");
    if (!Object.hasOwn(records, key)) continue;
    const [word, count, total] = records[key];
    const head = value => value.toLowerCase().match(/^\p{L}+(?:['’-]\p{L}+)*/u)?.[0].replace(/’/gu, "'");
    const rank = choices.findIndex(value => head(value) === word);
    if (rank === 0) return choices;
    // Более длинная подтверждённая конструкция важнее отраслевой коллокации.
    if (size < 3 && choices.length) {
      const evidence = nextWordEvidence(generalIndex, tokens.slice(-3));
      if (evidence && evidence.size > size && evidence.options.some(option =>
          option.word.toLowerCase() === head(choices[0]) && option.share >= .10)) return choices;
    }
    // Для одного слова и нового кандидата требуется более сильное свидетельство.
    const confidence = count / (total + 3);
    const threshold = (size === 1 ? .60 : .42) + (rank < 0 ? .10 : 0);
    if (confidence < threshold) continue;
    return [rank >= 0 ? choices[rank] : word, ...choices.filter(value => head(value) !== word)].slice(0, 3);
  }
  // Частицы и вспомогательные слова обобщаются по окончаниям нескольких
  // разных слов. В вопросе с вопросительным словом частица обычно избыточна.
  const last = tokens.at(-1) || "";
  if (!/^[а-яәғқңөұүһі]+$/u.test(last)) return choices;
  for (let size = Math.min(5, last.length - 2); size >= 2; size--) {
    const record = records["~" + last.slice(-size)];
    if (!record) continue;
    const [word, count, total] = record;
    if (count / (total + 3) < .58) continue;
    if (/^[бпм][ае]$/u.test(word) &&
        tokens.some(token => /^(?:не|неге|неліктен|нешеде|қайда|қайдан|қашан|қандай|қалай|қанша|кім)$/u.test(token))) continue;
    const index = choices.findIndex(value => value.toLowerCase().match(/^\p{L}+/u)?.[0] === word);
    if (index === 0) return choices;
    return [index < 0 ? word : choices[index], ...choices.filter((_, i) => i !== index)].slice(0, 3);
  }
  return choices;
}

/**
 * Объединяет варианты нескольких разговорных и общих частотных таблиц.
 * До согласования Worker сохраняет целые фразы для уже сгенерированных слов.
 */

/** Возвращает до трёх разных первых слов с учётом частоты полной словоформы. */
function dialogueAlternatives(before, choices, data, language) {
  if (!data?.spokenOptions) return choices;
  const tokens = before.toLowerCase().replace(/’/gu, "'").slice(-200)
    .match(/\p{L}+(?:['-]\p{L}+)*|[^\p{L}\p{N}_\s]/gu) ?? [];
  const head = value => value?.toLowerCase().match(/^\p{L}+(?:['’-]\p{L}+)*/u)?.[0];
  const proposed = new Map();
  const collect = (index, key, weight) => {
    const record = index?.[key];
    if (typeof record !== "string") return;
    const [total, ...pairs] = record.split(" ");
    for (let i = 0; i < pairs.length; i += 2) {
      const word = pairs[i].toLowerCase();
      // Короткий вариант может быть отсеян при вставке и вытеснить полноценное слово.
      if (word.length < 2 || !writerAlphabets[language].test(word)) continue;
      const score = weight * Number(pairs[i+1]) / (Number(total) + 5);
      proposed.set(word, (proposed.get(word) ?? 0) + score);
    }
  };
  for (let size = Math.min(3, tokens.length); size >= 1; size--) {
    const key = tokens.slice(-size).join(" ");
    collect(data.spokenOptions, key, [0, .7, 1.5, 2.2][size]);
    collect(data.everydayWords, key, [0, .30, .65, 1][size]);
    collect(data.nextWords, key, [0, .18, .48, .75][size]);
  }
  if (language === "kk") {
    const last = tokens.at(-1) || "";
    // Общая основа и окончание дают разные свидетельства для редкой словоформы.
    collect(data.spokenBackoff, "=" + last, 1.30);
    if (last.length >= 5) {
      collect(data.spokenBackoff, "^" + last.slice(0,4), .70);
      collect(data.spokenBackoff, "~" + last.slice(-3), .48);
    }
    if (tokens.length >= 3) collect(data.spokenOptions, tokens.at(-3) + " * " + last, .85);
    for (let size = Math.min(5, last.length-2); size >= 3; size--) {
      const key = "~" + last.slice(-size);
      if (data.spokenOptions[key]) {
        collect(data.spokenOptions, key, .55);
        break;
      }
    }
  }
  if (!proposed.size) return choices;
  const originals = new Map();
  choices.forEach((value, rank) => {
    const word = head(value);
    if (!word || originals.has(word)) return;
    originals.set(word, value);
    proposed.set(word, (proposed.get(word) ?? 0) + [1, .12, .065][rank]);
  });
  const lead = head(choices[0]);
  const ranked = [...proposed].filter(([word, score]) => originals.has(word) || score >= .085)
    .sort((a,b) => b[1] - a[1]).map(([word]) => word);
  // Смещаем первый вариант только при согласии разговорной и общей
  // статистики для одной и той же последовательности из нескольких слов.
  const top = ranked[0];
  let confirmed = false;
  if (lead && top !== lead && tokens.length >= 2) {
    for (const size of [3, 2]) {
      if (tokens.length < size) continue;
      const key = tokens.slice(-size).join(" ");
      const supports = index => {
        const parts = index?.[key];
        if (typeof parts !== "string") return false;
        const [total, word, count] = parts.split(" ");
        return word?.toLowerCase() === top && Number(count) / (Number(total) + 4) >= .35;
      };
      if (supports(data.spokenOptions) && supports(data.nextWords)) confirmed = true;
    }
  }
  return [...new Set([confirmed ? top : lead, ...ranked].filter(Boolean))].slice(0,3)
    .map(word => originals.get(word) ?? word);
}

/**
 * Сверяет продолжение с двумя опорными словами текущей или предыдущей реплики.
 * После ранжирования по таблицам диалогов Worker отдельно согласует словоформы.
 */

/** Поднимает засвидетельствованную форму при достаточно определённом контексте. */
function rankDialogueAnchors(before, history, choices, dictionary) {
  if (!history || !dictionary?.dialogueAnchors) return choices;
  const clause = before.toLowerCase().replace(/’/gu, "'").split(/[.,;:!?…\n]/u).at(-1);
  const tokens = clause.match(/\p{L}+(?:['-]\p{L}+)*/gu) ?? [];
  if (!tokens.length || !clause.trimEnd().endsWith(tokens.at(-1))) return choices;
  const prior = history.slice(-350).toLowerCase().replace(/’/gu, "'").match(/\p{L}+(?:['-]\p{L}+)*/gu) ?? [];
  const last = tokens.at(-1);
  const keys = [];
  if (tokens.length >= 3) keys.push(["=" + tokens.slice(-3).join(" "), 1.15]);
  for (let distance = 2; distance < Math.min(6, tokens.length); distance++) {
    const anchor = tokens.at(-distance-1);
    if (anchor.length >= 3) keys.push([distance + "/" + anchor + "/" + last, .90]);
  }
  const recent = [...new Set(prior.slice(-10).filter(word => word.length >= 4))].slice(-3);
  for (const anchor of recent) keys.push(["?/" + anchor + "/" + last, .75]);
  const head = text => text?.toLowerCase().match(/^\p{L}+(?:['’-]\p{L}+)*/u)?.[0];
  const scores = new Map();
  for (const [key, weight] of keys) {
    const record = dictionary.dialogueAnchors[key];
    if (typeof record !== "string") continue;
    const [word, hits, total] = record.split(" ");
    const score = Number(weight) * Number(hits) / (Number(total) + 4);
    // Вложенные сочетания часто взяты из одного предложения.
    scores.set(word, Math.max(scores.get(word) ?? 0, score));
  }
  // Оцениваем также смежные слова по полному разговорному корпусу.
  // Частый сам по себе предлог не должен вытеснять устойчивое сочетание.
  for (let size = Math.min(2,tokens.length); size >= 1; size--) {
    const key = tokens.slice(-size).join(" ");
    const record = dictionary.clauseLeaders?.[key];
    if (typeof record !== "string") continue;
    const [word, count, total, runner] = record.split(" ");
    if (word.length < 2) continue;
    const share = (Number(count) - .3 * Number(runner)) / (Number(total) + 4);
    const score = share * (size === 2 ? 1.35 : .92);
    scores.set(word, Math.max(scores.get(word) ?? 0, score));
  }
  const [best, next] = [...scores].sort((a,b) => b[1] - a[1]);
  if (!best || best[0] === head(choices[0])) return choices;
  const rank = choices.findIndex(choice => head(choice) === best[0]);
  const threshold = rank >= 0 ? .43 : .55;
  if (best[1] < threshold || best[1] - (next?.[1] ?? 0) < .10) return choices;
  const general = nextWordEvidence(dictionary.nextWords ?? {}, tokens);
  if (general?.size >= 2 && general.options[0]?.word.toLowerCase() === head(choices[0])
      && general.options[0].share >= best[1]) return choices;
  const candidate = rank >= 0 ? choices[rank] : best[0];
  return [candidate, ...choices.filter(choice => head(choice) !== best[0])].slice(0,3);
}

/**
 * Проверяет, способен ли декодер завершить конкретную корпусную словоформу.
 * Ранжирование вызывает проверку только для спорного лидера после пробела.
 */

/** Возвращает позицию начального токена, если модель сама выбирает всё окончание. */
function supportedWordRank(text, languageCode, word) {
  const ids = tokenizer.encode(" " + word);
  if (!ids.length || ids.length > 6 || !first[ids[0]]) return -1;
  const prefix = [1, ...tokenizer.encode(text.trimEnd())];
  const input = reserveContext ? prefix.slice(-96) : prefix.slice(-120);
  const lang = writerLanguages.indexOf(languageCode);
  if (lang < 0) return -1;
  forward([3 + lang, ...input]);
  let rank = 0;
  for (let i = 0; i < logits.length; i++) {
    if (first[i] && (logits[i] > logits[ids[0]] || logits[i] === logits[ids[0]] && i < ids[0])) rank++;
    if (rank >= 3) return -1;
  }
  for (let depth = 1; depth <= ids.length; depth++) {
    input.push(ids[depth - 1]);
    forward([3 + lang, ...input.slice(-127)]);
    let best = 2;
    for (let i = 6; i < logits.length; i++) if (logits[i] > logits[best]) best = i;
    if (depth === ids.length) return wordBoundary[best] ? rank : -1;
    if (best !== ids[depth]) return -1;
  }
  return -1;
}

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

/**
 * Уточняет тему продолжения по словам текущей реплики и собеседника.
 * Близость основ влияет на ранг. В редактор попадает полная словоформа
 * из декодера или из наблюдавшегося перехода после тех же слов.
 */

/** Выбирает тематически подтверждённый вариант среди возможных продолжений. */
/**
 * Выбирает продолжения, засвидетельствованные в бытовых ситуациях.
 * Использует тему диалога и полные словоформы после слов перед курсором.
 */

/** Возвращает до трёх вариантов для темы, поддержанной самой репликой или вопросом. */
function rankHouseholdWords(before, history, choices, dictionary, language) {
  const model = dictionary?.household;
  if (!model || !history) return choices;
  const tokens = text => text.toLowerCase().replace(/’/gu, "'").match(/\p{L}+(?:['-]\p{L}+)*/gu) ?? [];
  const clause = before.split(/[.!?…,;:\n]/u).at(-1);
  const words = tokens(clause);
  if (words.length < 2 || !/\p{L}\s+$/u.test(clause)) return choices;
  const topics = new Map();
  const collect = (terms, weight) => {
    for (const key of new Set(terms.map(word => word.slice(0,5)))) {
      if (!Object.hasOwn(model.labels,key)) continue;
      const topic = model.labels[key];
      topics.set(topic,(topics.get(topic) ?? 0) + weight);
    }
  };
  collect(words.slice(-12),2);
  collect(tokens(history.slice(-200)).slice(-12),1);
  const ranked = [...topics].sort((a,b) => b[1]-a[1]);
  if (!ranked.length || ranked[0][1] === ranked[1]?.[1]) return choices;
  const contexts = model.contexts[ranked[0][0]];
  const agreement = language === "ru" ? russianAgreement(before,dictionary.grammar) : undefined;
  const head = value => tokens(value)[0];
  for (const size of [2,1]) {
    const context = words.slice(-size).join(" ");
    const record = contexts[context];
    if (typeof record !== "string") continue;
    const [total,word,count,,runner] = record.split(" ");
    const share = Number(count)/(Number(total)+3);
    // Тематика помогает выбирать предметы и действия. Артикли и предлоги
    // зависят от синтаксиса и могут быть частыми в любой тематической выборке.
    if (language === "en" && /^(?:the|an?|of|to|in|on|at|for|by|and|or|with)$/u.test(word)) continue;
    if (word.length < 2 || share < (size === 2 ? .27 : .43) ||
        Number(count) < 1.6 * Number(runner ?? 0) || agreement?.(word) < 0) continue;
    if (choices.length && head(choices[0]) === word) return choices;
    const existing = choices.find(choice => head(choice) === word);
    return [existing ?? word, ...choices.filter(choice => head(choice) !== word)].slice(0,3);
  }
  return choices;
}

/**
 * Оценивает продолжение в деловой переписке и документах. Объединяет
 * частоты словоформ в официальных текстах и общем корпусе, учитывая длину
 * совпадения, тематику ближайших строк и падежное управление в русском.
 */

/** Возвращает ранжированные варианты для позиции после пробела. */
function rankBusinessWords(before, history, choices, dictionary, language) {
  const model = dictionary?.business;
  if (!model || !/\p{L}\s+$/u.test(before)) return choices;
  const tokenize = text => text.toLowerCase().match(/\p{L}+(?:[-'’]\p{L}+)*/gu) ?? [];
  const context = tokenize(before.slice(-220).split(/[.!?…,;:\n()[\]/\d]/u).at(-1));
  if (context.length < 2) return choices;
  // В казахском «қол жеткізу» и «қол қою» требуют разных объектов.
  // В договорном предложении с явным исполнителем нужна личная форма.
  if (language === "kk" && context.at(-1) === "қол" &&
      /^(?:шарт|құжат|хаттама|өтініш|келісім|бұйрық|акт|парақ|парағ|тізім)(?:іге|қа|ке|ға|ге|ына|іне|сына|сіне|ісіне)$/u.test(context.at(-2)) &&
      /(?:^|\s)(?:тараптар|төраға|директор|хатшы|орындаушы|мердігер|беруші|өкілі|мүшелері|басшысы)(?:\s|$)/u.test(context.slice(0,-2).join(" "))) {
    return ["қояды", ...choices.filter(choice => tokenize(choice)[0] !== "қояды")].slice(0,3);
  }
  // Названный отправитель задаёт лицо даже при вставке канала доставки.
  if (language === "kk" && /(?:пошта|курьер|портал|байланыс) арқылы$/u.test(context.join(" "))) {
    const owners = context.filter(word => ["мен","біз"].includes(word));
    const object = context.some(word => /(?:ны|ні|ды|ді|ты|ті|сын|сін)$/u.test(word));
    if (owners.length === 1 && object) {
      const verb = owners[0] === "біз" ? "жібереміз" : "жіберемін";
      return [verb,...choices.filter(choice => tokenize(choice)[0] !== verb)].slice(0,3);
    }
  }
  const nearby = tokenize((history || "").slice(-210) + " " + before.slice(-230));
  const marked = nearby.some(word => model.signals.includes(word.slice(0,5)) ||
    model.office && Object.hasOwn(model.office.labels,word.slice(0,4)));
  const agreement = language === "ru" ? russianAgreement(before,dictionary.grammar) : undefined;
  const head = text => tokenize(text)[0];
  for (let size = Math.min(3,context.length); size >= 1; size--) {
    const key = context.slice(-size).join(" ");
    // После артикля словарное сочетание даёт более точный сигнал, чем
    // обычная частота глагольного или предложного продолжения того же слова.
    if (language === "en" && size === 1 && marked && /^(?:a|an|the|this|that|each)$/u.test(context.at(-2))) {
      const entries = model.terms?.[key];
      if (Array.isArray(entries) && entries.length) {
        const counts = new Map(entries.map(word => [word,0]));
        for (const record of [model.contexts?.[key], model.official?.[key]]) {
          if (typeof record !== "string") continue;
          const parts = record.split(" ");
          for (let i=1; i<parts.length; i+=2) {
            if (counts.has(parts[i])) counts.set(parts[i],counts.get(parts[i])+Number(parts[i+1]));
          }
        }
        const [best,second] = [...counts].sort((a,b) => b[1]-a[1]);
        if (!second || best[1] >= 3 && best[1] >= 2*second[1]) {
          const word = best[0];
          return [choices.find(choice => head(choice) === word) ?? word,
            ...choices.filter(choice => head(choice) !== word)].slice(0,3);
        }
      }
    }
    const scores = new Map();
    for (const [index, formal] of [[model.official,true],[model.contexts,false]]) {
      const record = index?.[key];
      if (typeof record !== "string") continue;
      const [total,...pairs] = record.split(" ");
      for (let i=0; i<pairs.length; i+=2) {
        const word = pairs[i];
        if (word.length < 2 || agreement?.(word) < 0) continue;
        const share = Number(pairs[i+1]) / (Number(total) + 4);
        // Без явного признака делового стиля требуется длинное устойчивое
        // сочетание с термином. Бытовой фразы «завтра мы» недостаточно.
        if (!marked && (size < 2 || !model.signals.includes(word.slice(0,5)) || share < .55)) continue;
        const weight = formal ? 1 : .8;
        scores.set(word,(scores.get(word) ?? 0) + share * weight);
      }
    }
    let terms = Array.isArray(model.terms?.[key]) ? model.terms[key] : [];
    if (size === 1 && language === "ru" && model.inflected?.[key]) {
      const governor = context.at(-2);
      const code = /^(?:копи[яюи]|проекта?|проекту|составление|утверждение|подписание|исполнение|получение|оформление|номер|реквизиты|срок|условия|журнале|архиве|реестре|проверка|проверки|выдача|выдачи)$/u.test(governor) ?
        "1" : /^(?:оформл(?:яется|ены|ена|ен|ено)|подтвержда(?:ется|ются)|заверен[аоы]?|сопровожда(?:ется|ются)|регулиру(?:ется|ются)|определя(?:ется|ются))$/u.test(governor) ? "4" : governedCases[governor];
      const forms = model.inflected[key][code];
      if (Array.isArray(forms) && forms.length) terms = forms;
    }
    // Термин из нескольких слов распознаётся и в первой строке. У отдельного
    // слова требуется деловое окружение. Сохраняем исходный выбор при омонимии.
    if (size >= 2 || marked && key.length >= 5) {
      const compatible = [...new Map(terms.filter(word => !(agreement?.(word) < 0))
        .map(word => [word.replace(/ё/gu,"е"),word])).values()];
      if (compatible.length === 1) {
        const word = compatible[0];
        scores.set(word,(scores.get(word) ?? 0) + (size >= 2 ? 1.4 : .85));
      } else if (compatible.length && choices.length && compatible.includes(head(choices[0]))) {
        return choices;
      }
    }
    const [winner,runner] = [...scores].sort((a,b) => b[1]-a[1]);
    if (!winner || winner[1] < [0,.58,.34,.24][size] || winner[1] < (runner?.[1] ?? 0)*1.55) continue;
    const word = winner[0];
    if (size === 1 && !terms.includes(word) && choices.length && (
        key.length < 5 || !model.signals.includes(key.slice(0,5)))) continue;
    if (choices.length && head(choices[0]) === word) return choices;
    return [choices.find(choice => head(choice) === word) ?? word,
      ...choices.filter(choice => head(choice) !== word)].slice(0,3);
  }
  return choices;
}

/**
 * Восстанавливает название документа при внутренней ссылке на него.
 * Работает после выбора тематических кандидатов и использует русские
 * словарные парадигмы Worker, сохраняя ограничения рода и падежа.
 */

/** Поднимает форму документа, если ссылка и её референт однозначны. */
function rankDocumentReference(before, history, choices, dictionary) {
  const forms = dictionary?.grammar;
  if (!forms) return choices;
  const tail=before.toLowerCase().match(/(?:^|\s)([а-яё-]+) (настоящ(?:его|ему|ей|им|ем|ую))\s+$/u);
  if (!tail || tail[1] === "до") return choices;
  // «К настоящему моменту» — временной оборот. Ссылка на документ
  // требует слова, которое связывает с ним приложение или изменение.
  if (tail[1] === "к" && tail[2] === "настоящему" &&
      !/(?:приложени|поправк|изменени|дополнени|относит|прилага)/u.test(before.slice(0,tail.index).toLowerCase())) return choices;
  const cases = {"настоящего":"1","настоящему":"2","настоящим":"4","настоящем":"5","настоящую":"3"};
  const governors = {в:"5",к:"2",по:"2",согласно:"2",рамках:"1",основании:"1",условиями:"1",исполнение:"1",приложении:"5",положения:"1",условия:"1",подписания:"1"};
  const grammaticalCase = cases[tail[2]] ?? governors[tail[1]];
  if (!grammaticalCase) return choices;
  const documents = new Set(["договор","соглашение","контракт","приказ","положение","регламент","инструкция","акт","протокол","устав","доверенность","спецификация","заявка","оферта"]);
  const context = ((history || "").slice(-400)+" "+before.slice(0,tail.index)).toLowerCase();
  const candidates=new Set();
  for (const token of context.match(/[а-яё-]+/gu) ?? []) {
    const lemma=forms[token]?.[0];
    if (!documents.has(lemma)) continue;
    const possible = forms[tail[2]]?.[2] ?? [];
    for (const word of russianNounForms(forms,lemma)) {
      if (forms[word][2].some(code=>code[0]===grammaticalCase && possible.includes(code) && code[1]!=="p")) candidates.add(word);
    }
  }
  if (candidates.size!==1) return choices;
  const word=[...candidates][0];
  return [word,...choices.filter(item=>item.toLowerCase().match(/^[а-яё-]+/u)?.[0]!==word)].slice(0,3);
}

/**
 * Определяет плательщика только по тексту договора. Сопоставляет вид расходов
 * и явно указанную сторону, прежде чем выбрать форму для нового предложения.
 */

/** Возвращает участника для повторного описания тех же расходов. */
function contractPayer(before, history, language) {
  const clauses = before.toLowerCase().split(/[.!?;:\n]/u);
  const current = clauses.pop().trim();
  const previous = ((history || "").slice(-1600)+"."+before.trimEnd().slice(0,-current.length)).toLowerCase().replace(/[^.!?;\n]*\?/gu,".");
  if (!previous.trim()) return "";
  if (language === "ru") {
    if (!/(?:^|\s)(?:расходы|издержки|затраты)\s/u.test(current)) return "";
    const accusative = /(?:возлагаются|возложены) на$/u.test(current);
    if (!accusative && !/(?:нес[её]т|оплачивает|покрывает)$/u.test(current)) return "";
    const parties = {покупатель:"покупателя",заказчик:"заказчика",исполнитель:"исполнителя",подрядчик:"подрядчика",арендатор:"арендатора",арендодатель:"арендодателя",продавец:"продавца",поставщик:"поставщика",перевозчик:"перевозчика"};
    const topics = /(?:доставк|перевозк|хранени|возврат|страховани|ремонт|погрузк|разгрузк|транспортировк|пересылк|упаковк)/gu;
    const cited = new Set(current.match(topics) ?? []);
    if (cited.size !== 1) return "";
    const [topic] = cited;
    const candidates = new Set();
    for (const statement of previous.split(/[.!?,;:\n]/u)) {
      if (!statement.includes(topic) || new Set(statement.match(topics)).size !== 1 ||
          /(?:^|\s)(?:не|если|либо|или)(?:\s|$)/u.test(statement) ||
          !/(?:оплачивает|покрывает|нес[её]т)(?:\s|$)/u.test(statement)) continue;
      const roles = statement.match(/[а-яё-]+/gu).filter(w=>Object.hasOwn(parties,w));
      for (const role of roles) {
        const words = statement.trim().split(/\s+/u);
        const position = words.indexOf(role);
        const adjacent = [words[position-1],words[position+1]].some(w=>/^(?:оплачивает|покрывает|нес[её]т)$/u.test(w));
        if (adjacent) candidates.add(role);
      }
    }
    if (candidates.size !== 1) return "";
    const [role] = candidates;
    return accusative ? parties[role] : role;
  }
  if (language === "en" && /\b(?:costs|expenses|charges)\b.*\b(?:borne|paid|covered) by the$/u.test(current)) {
    const types = /\b(?:storage|shipping|delivery|insurance|transport|return|repair|handling)\b/gu;
    const topics = new Set(current.match(types) ?? []);
    if (topics.size !== 1) return "";
    const [topic] = topics;
    const parties = new Set();
    for (const s of previous.split(/[.!?,;:\n]/u)) {
      if (!s.includes(topic) || new Set(s.match(types)).size !== 1 || /\b(?:not|unless|if|or)\b/u.test(s)) continue;
      const payer = /\b(?:the )?(supplier|buyer|seller|contractor|tenant|landlord|customer|carrier)\s+(?:shall |must |will )?(?:pays?|covers?|bears?)\b/u.exec(s);
      if (payer) parties.add(payer[1]);
    }
    if (parties.size === 1) return [...parties][0];
  }
  return "";
}


/**
 * Восстанавливает повторяющиеся термины в текущем документе. Русское
 * существительное согласуется с определением у курсора. При нескольких
 * трактовках исходное ранжирование Worker сохраняется.
 */

/** Выбирает термин из уже введённых строк и возвращает подходящую словоформу. */
function repeatedDocumentTerm(before, history, dictionary, language) {
  const tokenize = text => text.toLowerCase().match(/\p{L}+(?:['’-]\p{L}+)*/gu) ?? [];
  const segments = before.split(/[.!?;:\n]/u);
  const local = tokenize(segments.pop());
  const last = local.at(-1);
  if (!last || last.length < 4 || local.length < 2) return "";
  const previous = ((history || "").slice(-2400)+" "+segments.join(". ")).trim();
  if (!previous) return "";
  const model = dictionary.business;
  const signals = [...local,...tokenize(previous.slice(-500))];
  if (!signals.some(w => model.signals?.includes(w.slice(0,5)) || Object.hasOwn(model.office?.labels ?? {},w.slice(0,4)))) return "";
  const grammar = dictionary.grammar;
  const adjective = language === "ru" && grammar?.[last]?.[1] === 1;
  const same = w => adjective ? grammar[w]?.[0] === grammar[last][0] : w === last;
  const functionWord = language === "en" && /^(?:after|before|from|when|where|with|under|over|into|that|which|upon|between|through|these|those|this|such|than|shall|will|must|have|been|being|each|their)$/u.test(last);
  const matches = new Set();
  for (const segment of previous.split(/[.!?…,;:\n()[\]/]/u)) {
    const prior = tokenize(segment);
    for (let i = 0; i < prior.length-1; i++) {
      if (!same(prior[i])) continue;
      const target = prior[i+1];
      if (adjective) {
        if (grammar[target]?.[1] === 0) matches.add(grammar[target][0]);
      } else if (target.length >= 4 && (i > 0 && prior[i-1] === local.at(-2) ||
          !functionWord && typeof model.official?.[last] === "string" && model.official[last].split(" ").some((w,j)=>j%2 === 1 && w === target) ||
          model.terms?.[last]?.includes(target))) matches.add(target);
    }
  }
  if (matches.size !== 1) return "";
  const [term] = matches;
  if (!adjective) return term;
  const codes = grammar[last][2];
  const governor = local.at(-2);
  const genitive = /^(?:копия|скан|оригинал|номер|регистрация|подписание|прекращение|редакция|исполнение|подготовка|утверждение|реквизит|срок|проект)$/u.test(grammar[governor]?.[0] ?? governor);
  const cases = genitive ? "1" : governedCases[governor];
  const forms = russianNounForms(grammar,term).filter(w =>
    grammar[w][2].some(code => codes.includes(code) && (!cases || cases.includes(code[0]))));
  return forms.length === 1 ? forms[0] : "";
}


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

/**
 * Выбирает действие по участникам деловой фразы и форме дополнения.
 * Дополняет корпусную модель, когда между смысловыми опорами стоят уточнения.
 */

/** Возвращает продолжение для однозначной деловой конструкции или пустую строку. */
function documentAction(before, history, language, dictionary) {
  const clause = before.toLowerCase().split(/[.!?;:\n]/u).at(-1).trim();
  const earlier = (history || "").toLowerCase();
  if (language === "ru") {
    // Определения могут разделять управляющее существительное и термин.
    // Используем падежную таблицу, только если остаётся одна словоформа.
    const words = clause.match(/[а-яё-]+/gu) ?? [];
    const terms = dictionary.business.inflected?.[words.at(-1)];
    if (terms) {
      let index = words.length - 2;
      while (index >= 0 && dictionary.grammar?.[words[index]]?.[1] === 1) index--;
      const governor = words[index];
      const lemma = dictionary.grammar?.[governor]?.[0];
      const genitive = /^(?:копия|выписка|проект|утверждение|подписание|регистрация|оформление|составление|исполнение|получение|выдача|проверка|условие|срок|реквизит|номер|архив|журнал|реестр)$/u.test(lemma);
      const code = genitive ? "1" : governedCases[governor];
      const forms = terms[code];
      if (forms?.length === 1) return forms[0];
    }
    // Мероприятие из предыдущей реплики после «начала / окончания» ставится в родительном.
    if (/(?:начала|окончания|проведения|переноса|итогам)$/u.test(clause)) {
      const forms = dictionary.grammar;
      const events = new Set(["совещание","собрание","встреча","заседание","конференция","переговоры","проверка","семинар"]);
      const mentions = new Set((earlier.match(/[а-яё]+/gu) ?? []).map(w => forms?.[w]?.[0]).filter(w => events.has(w)));
      if (mentions.size === 1) {
        const lemma = [...mentions][0];
        const target = russianNounForms(forms,lemma).filter(w => forms[w][2].some(c => c === "1p" && lemma === "переговоры" || c.startsWith("1") && c[1] !== "p" && lemma !== "переговоры"));
        if (target.length === 1) return target[0];
      }
    }
    if (/(?:вступает|вступают) в силу/u.test(clause) &&
        /(?:со дня|с даты|с момента) (?:его|её|ее|их)$/u.test(clause)) return "подписания";
    if (/(?:изменени|смен)[а-яё]*\s+(?:наших |своих |ваших )?банковских$/u.test(clause)) return "реквизитов";
    if (/(?:спасибо|благодар[а-яё]*)\s+(?:(?:вам|вас)\s+)?за (?:оперативный|подробный|быстрый|исчерпывающий)$/u.test(clause)) return "ответ";
    if (/(?:повестк|решени|протокол|созыв|проведени)[а-яё]*\s+(?:(?:внеочередного|очередного|годового)\s+)?общего$/u.test(clause)) return "собрания";
    if (/(?:направ|отправ|переда|передай|передат|перешл|высл)[а-яё]*\s+(?:[а-яё-]+\s+){0,4}(?:директору|руководителю|юристу|начальнику)\s+на$/u.test(clause)) return "согласование";
    if (/(?:просрочк|нарушени|задержк)[а-яё]*\s/u.test(clause) && /(?:уплачивает|уплачивают|выплачивает|выплачивают)$/u.test(clause)) return "неустойку";
    if (/(?:подтвердить|подтвердите|подтверждаем|подтверждаю)\s+(?:его|её|ее|их)$/u.test(clause) &&
        /(?:письм|вложени|документ|экземпляр|копи|материал|отч[её]т)/u.test(earlier+" "+clause)) return "получение";
  }
  if (language === "kk") {
    // В утвердительном ответе на вопрос о завершённом действии меняется лицо.
    // Требуем короткую реплику без нового подлежащего и явное прошедшее время.
    if (/^(?:иә[, ]+|мен )(?:(?:кеше|бүгін|таңертең|түсте|кешке|ғана|оны|әлгінде)\s*)+$/u.test(clause)) {
      const past = earlier.trim().match(/(?:^|\s)([а-яёәғқңөұүһі]+[дт][ыі])(?:ңыз|ңіз|ң)\s+(?:ба|бе|ма|ме|па|пе)\s*\?$/u);
      if (past) return past[1] + "м";
    }
    if (/(?:^|\s)(?:түпнұсқа(?:сы|лары)?|құжат(?:тар|тары)?|хаттама(?:сы|лары)?|көшірме(?:сі|лері)?|қағаз(?:дар|дары)?)\s/u.test(clause) &&
        /(?:мұрағатта|архивте|кеңседе|бөлімде|қорда)$/u.test(clause)) return "сақталады";
    if (/(?:шартқа|келісімге|жобаға|ережеге|мәтінге)\s/u.test(clause) && /\s(?:өзгерістер|түзетулер|толықтырулар)$/u.test(clause)) return "енгізіледі";
    if (/(?:хаттамаға|құжатқа|өтінішке|шартқа|келісімге)\s/u.test(clause) &&
        /(?:төрағасы|басшысы|директор|хатшы|төраға|өкілі) қол$/u.test(clause)) return "қояды";
    if (/(?:тапсырыс беруші|сатып алушы|тапсырыс берушілер)\s/u.test(clause) && /\sүшін\s+ақы$/u.test(clause)) return "төлейді";
  }
  if (language === "en") {
    if (/\b(?:enclosed|attached|forwarded|enclosing|attaching)\b/u.test(clause) && /\bfor your$/u.test(clause)) return "records";
    if (/\b(?:provide|supply|submit|request|requested|require|requires|attach|include)\b/u.test(clause) && /\bsupporting$/u.test(clause)) return "documentation";
  }
  return "";
}

/** Совмещает признаки действия и согласованные корпусные формулы с исходной тройкой. */
function rankDocumentActions(before, history, choices, dictionary, language) {
  if (!dictionary?.business || !/\p{L}\s+$/u.test(before)) return choices;
  let word = contractPayer(before, history, language) ||
    repeatedDocumentTerm(before, history, dictionary, language) ||
    documentAction(before, history, language, dictionary) ||
    contractPhrase(before, history, dictionary, language);
  if (!word) {
    const words = before.toLowerCase().split(/[.!?…,;:\n()[\]/\d]/u).at(-1).match(/\p{L}+(?:['’-]\p{L}+)*/gu) ?? [];
    const agreement = language === "ru" ? russianAgreement(before,dictionary.grammar) : undefined;
    for (const size of [3,2]) {
      if (words.length < size) continue;
      const key = [...words.slice(-size,-1).map(w => (dictionary.grammar?.[w]?.[0] ?? w).slice(0,5)),words.at(-1)].join(" ");
      const candidate = dictionary.business.formulas?.[key];
      if (typeof candidate === "string" && !(agreement?.(candidate) < 0)) {
        word = candidate;
        break;
      }
    }
  }
  if (!word) return choices;
  const head = text => text.toLowerCase().match(/^\p{L}+(?:['’-]\p{L}+)*/u)?.[0];
  return [choices.find(s => head(s) === word) ?? word,...choices.filter(s => head(s) !== word)].slice(0,3);
}



/**
 * Выбирает продолжение в пределах темы делового текста. Непосредственный
 * контекст сопоставляется с обученными сочетаниями, в том числе с опорными
 * словами, отделёнными от курсора другими членами предложения.
 */

/** Возвращает тройку с подтверждённой словоформой или сохраняет исходный порядок. */
function rankOfficeContext(before, history, choices, dictionary, language) {
  const model = dictionary?.business?.office;
  if (!model || !/\p{L}\s+$/u.test(before)) return choices;
  const tokens = s => s.toLowerCase().match(/\p{L}+(?:['’-]\p{L}+)*/gu) ?? [];
  const local = tokens(before.slice(-200).split(/[.!?…,;:\n()[\]/\d]/u).at(-1));
  if (local.length < 2) return choices;
  const counts = new Map();
  const vote = (terms, weight) => {
    for (const stem of new Set(terms.map(word=>word.slice(0,4)))) {
      if (!Object.hasOwn(model.labels,stem)) continue;
      const topic = model.labels[stem];
      counts.set(topic,(counts.get(topic) ?? 0)+weight);
    }
  };
  vote(tokens((history || "").slice(-240)),1);
  vote(tokens(before.slice(-160)),2);
  const [topic,other] = [...counts].sort((a,b)=>b[1]-a[1]);
  if (!topic) return choices;
  const last=local.at(-1);
  if (last.length < 2) return choices;
  const family = word => (dictionary.grammar?.[word]?.[0] ?? word).slice(0,6);
  const keys=[["~"+family(local.at(-2))+"/"+last, .9]];
  if (topic[1] > (other?.[1] ?? 0)) {
    keys.push([topic[0]+"/"+local.slice(-2).join(" "),1.25],[topic[0]+"/"+last,.72]);
  }
  for (const word of new Set(local.slice(-7,-2).filter(w=>w.length>=4).map(family))) {
    keys.push(["*"+word+"/"+last,1.15]);
  }
  const agreement=language==="ru" ? russianAgreement(before,dictionary.grammar) : undefined;
  const scores=new Map();
  for (const [key,weight] of keys) {
    const record=model.records[key];
    if (typeof record!=="string") continue;
    const [total,...parts]=record.split(" ");
    for (let i=0;i<parts.length;i+=2) {
      const word=parts[i];
      if (word.length<2 || agreement?.(word)<0) continue;
      const value=weight*Number(parts[i+1])/(Number(total)+5);
      const previous=scores.get(word) ?? 0;
      scores.set(word,Math.max(previous,value)+.18*Math.min(previous,value));
    }
  }
  const [best,second]=[...scores].sort((a,b)=>b[1]-a[1]);
  if (!best || best[1]<.46 || best[1]-(second?.[1] ?? 0)<.14) return choices;
  const head=s=>tokens(s)[0];
  if (choices.length && head(choices[0])===best[0]) return choices;
  const existing=choices.find(choice=>head(choice)===best[0]);
  return [existing ?? best[0],...choices.filter(choice=>head(choice)!==best[0])].slice(0,3);
}



function rankDialogueTopics(before, history, choices, dictionary, language) {
  if (!history || !dictionary?.dialogueTopics || !choices.length) return choices;
  const wordsOf = text => text.toLowerCase().match(/\p{L}+(?:['’-]\p{L}+)*/gu) ?? [];
  const terms = wordsOf(before.split(/[.!?…\n]/u).at(-1)).slice(-8);
  if (!terms.length) return choices;
  // Тематическая близость не определяет лицо сказуемого и тип предложения.
  // Сохраняем уже выбранный длительный глагол или явный вопрос модели.
  if (language === "kk" && (
    /п$/u.test(terms.at(-1)) && /^(?:жатыр|отыр|жүр|тұр)(?:мын|мін|мыз|міз|сың|сің|сыз|сіз|сыңдар|сіңдер|сыздар|сіздер)?(?![\p{L}-])/u.test(choices[0]) ||
    /^[бпм][ае]\?$/u.test(choices[0])
  )) return choices;
  const context = new Map();
  const collect = (words, weight) => {
    for (const word of words) {
      const family = word.slice(0,5);
      if (family.length < 3 || context.has(family)) continue;
      const entry = dictionary.dialogueTopics[family];
      if (typeof entry === "string") context.set(family, {entry, weight});
    }
  };
  // Ближайшее сочетание уже учтено в частотах переходов. Для длинной
  // реплики тему определяют более ранние слова и ответ собеседника.
  const separateTopic = language === "ru" && terms.length >= 4;
  collect(terms.slice(0, separateTopic ? -3 : -1), 1);
  collect(wordsOf(history.slice(-250)).slice(-9), .85);
  if (!separateTopic) collect(terms.slice(-1), .65);
  if (!context.size) return choices;
  const support = new Map();
  const originals = new Map();
  const head = text => wordsOf(text)[0];
  for (const choice of choices) {
    const word = head(choice);
    if (word && !originals.has(word)) originals.set(word, choice);
  }
  for (let size = Math.min(3,terms.length); size >= 1; size--) {
    const key = terms.slice(-size).join(" ");
    for (const index of [dictionary.spokenOptions, dictionary.nextWords, dictionary.everydayWords]) {
      const record = index?.[key];
      if (typeof record !== "string") continue;
      const [total, ...pairs] = record.split(" ");
      for (let i=0; i<pairs.length; i+=2) {
        const word = pairs[i].toLowerCase();
        const score = Math.min(.6, Number(pairs[i+1]) / (Number(total)+4) * size);
        if (score >= .05) support.set(word, Math.max(support.get(word) ?? 0,score));
      }
    }
  }
  const topic = new Map();
  for (const {entry, weight} of context.values()) {
    const pairs = entry.split(" ");
    for (let i=0; i<pairs.length; i+=2) {
      const value = Number(pairs[i+1]) * weight / 10;
      topic.set(pairs[i], Math.max(topic.get(pairs[i]) ?? 0,value));
    }
  }
  const lead = head(choices[0]);
  // Явное повторение предмета разговора сильнее случайной ассоциации.
  if (language !== "kk" && lead?.length >= 5 && wordsOf(history.slice(-350)).some(word => word.startsWith(lead.slice(0,5)))) return choices;
  const rankScore = (word, rank) => ([.65,.15,.08][rank] ?? 0) +
    (support.get(word) ?? 0) + .32 * (topic.get(word.slice(0,5)) ?? 0);
  const scores = [...new Set([...originals.keys(),...support.keys()])].map(word => ({
    word, value:rankScore(word, choices.findIndex(choice => head(choice) === word))
  })).sort((a,b)=>b.value-a.value);
  const best = scores[0];
  if (!best || best.word === lead || !topic.has(best.word.slice(0,5)) ||
      best.value < rankScore(lead, 0) + .18) return choices;
  // Не заменяем надёжное дословное сочетание из нескольких слов одной связью по теме.
  const exact = nextWordEvidence(dictionary.nextWords ?? {},terms);
  if (exact?.size >= 2 && exact.options[0]?.word.toLowerCase() === lead && exact.options[0].share >= .45) return choices;
  return [originals.get(best.word) ?? best.word, ...choices.filter(choice=>head(choice)!==best.word)].slice(0,3);
}

/**
 * Выбирает продолжение по независимому корпусу повседневных фраз.
 * Worker сочетает точные словоформы, соседние слова и одно пропущенное слово.
 */

/** Возвращает до трёх вариантов, отдавая приоритет подтверждённому длинному контексту. */
function blendEverydayWords(before, choices, index, generalIndex = undefined, contextsIndex = undefined) {
  if (!index) return choices;
  const tail = before.toLowerCase().replace(/’/gu, "'").match(/(?:\p{L}+(?:['-]\p{L}+)*[ \t]+){2,3}$/u);
  if (!tail) return choices;
  const terms = tail[0].trim().split(/\s+/u);
  const head = text => text?.toLowerCase().match(/^\p{L}+(?:[’'-]\p{L}+)*/u)?.[0].replace(/’/gu, "'");
  const heads = choices.map(head);
  const evidence = new Map();
  const longestExact = new Map();
  // Отдельное содержательное слово даёт слабую подсказку; два совпавших
  // контекста могут поддержать её даже при вставленном определении.
  /** @type {[string, number][]} */
  const contexts = [[terms.slice(-2).join(" "), 0.85]];
  const last = terms.at(-1);
  if (last.length >= 4) contexts.push([last, .73]);
  if (terms.length === 3) {
    contexts.push([terms[0] + " * " + terms[2], 0.65], [terms[0] + " " + terms[1] + " *", .7], [terms.join(" "), 1.2]);
  }
  for (const [context, weight] of contexts) {
    const entry = index[context];
    if (typeof entry !== "string") continue;
    const [total, word, count, , runnerUp] = entry.split(" ");
    if (word.length < 2) continue;
    const n = Number(count);
    const score = weight * (n - .35 * Number(runnerUp ?? 0)) / (Number(total) + 5);
    if (!context.includes("*")) longestExact.set(word, Math.max(longestExact.get(word) ?? 0, context.split(" ").length));
    const previous = evidence.get(word) ?? 0;
    evidence.set(word, Math.max(previous, score) + .25 * Math.min(previous, score));
  }
  const lexical = contextsIndex?.[last];
  if (typeof lexical === "string") {
    const [first, second] = lexical.split(" ", 2).map(pair => pair.split(":"));
    const observed = index[last]?.split(" ");
    if (observed && Number(observed[2]) >= .5 * Number(observed[0]) && first[0] === observed[1] && Number(first[1]) >= 8 &&
        Number(first[1]) >= 3 * Number(second?.[1] ?? 1) && evidence.has(first[0])) {
      evidence.set(first[0], evidence.get(first[0]) + .15);
    }
  }
  let best, bestScore = 0;
  for (const [word, score] of evidence) {
    const strength = score + (heads.includes(word) ? .09 : 0);
    if (strength > bestScore) {
      best = word;
      bestScore = strength;
    }
  }
  if (!best || bestScore < .23 || heads[0] === best) return choices;
  const rank = heads.indexOf(best);
  const rest = choices.filter(text => head(text) !== best);
  // Если более длинное общее сочетание уже уверенно подтверждает первый
  // вариант, одиночное слово из бытовой речи получает лишь второе место.
  const general = generalIndex && nextWordEvidence(generalIndex, terms);
  const leader = general?.options[0];
  const keepFirst = general?.size >= 2 && leader?.word.toLowerCase() === heads[0] &&
    leader.share >= .55 && leader.share > bestScore &&
    (general.size > (longestExact.get(best) ?? 0) || leader.share >= .80);
  rest.splice(bestScore >= .40 && !keepFirst ? 0 : Math.min(1, rest.length), 0, rank < 0 ? best : choices[rank]);
  return rest.slice(0,3);
}

/**
 * Сверяет продолжение после пробела с корпусом активного языка.
 * Worker использует короткий контекст только при выраженном предпочтении
 * одной словоформы. История документа и личные варианты учитываются отдельно.
 */

/** Возвращает продолжения для текста перед курсором с учётом выбранного языка. */
function contextualNextWords(text, before, preferred, history = "") {
  const clause = before.toLowerCase().split(/[.!?…\n]/u).at(-1);
  const terms = clause.match(words) ?? [];
  if (!terms.length) return suggest(text, preferred);
  let active = writerLanguages.includes(preferred) ? preferred : writerLanguages[language(clause)];
  if (!active && terms.length === 1 && history && /^[а-яё]+$/iu.test(terms[0])) {
    const prior = history.trimEnd().replace(/[.!?…]+$/u, "");
    const previous = writerLanguages[language(prior)];
    if (previous === "ru" || previous === "kk") active = previous;
  }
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
    const openings = writerLexicons[active]?.turnOpenings;
    if (decisive) {
      const ranked = openings ? rankTurnOpening(before, [leader[0]], openings, history) : [leader[0]];
      return history ? dialogueAlternatives(before, ranked, writerLexicons[active], active) : ranked;
    }
    const index = writerLexicons[active]?.nextWords;
    const choice = index ? openingNextWord(index, key, pairs, () => suggest(before.trimStart().split(/[.!?…\n]/u).at(-1).trimStart(), active)[0]) : [];
    const ranked = openings ? rankTurnOpening(before, choice, openings, history) : choice;
    return history ? dialogueAlternatives(before, ranked, writerLexicons[active], active) : ranked;
  }
  // Адаптер обучен на отдельных репликах. Для достаточно выразительной
  // реплики оцениваем текст у курсора; совпадения с документом добавит compactChoices.
  const localTurn = active === "kk" && conversationStrength >= .6 && terms.length >= 3;
  const modelText = localTurn ? before : text;
  const generated = suggest(modelText, active ?? preferred);
  const index = writerLexicons[active]?.nextWords;

  const first = generated[0]?.toLowerCase().match(words)?.[0];
  // Корпусный словарь отфильтрован по длине: короткие предлоги
  // могут отсутствовать даже у устойчивых оборотов.
  const original = !decisive || first === leader[0] || first && first.length < 4 ? generated : [leader[0], ...generated].slice(0,3);
  const verifyRank = active === "kk" ? word => supportedWordRank(modelText, active, word) : undefined;
  const corpus = blendNextWords(before, original, index, verifyRank);
  const ranked = active === "kk" && conversationStrength > 0
    ? rankConversationChoices(before, corpus, writerLexicons.kk.dialogue.transitions, conversationStrength) : corpus;
  const everyday = blendEverydayWords(before, ranked, writerLexicons[active]?.everydayWords, index, contexts);
  const opening = rankTurnOpening(before, everyday, writerLexicons[active]?.turnOpenings, history);
  const spoken = history ? rankSpokenContext(before, opening, writerLexicons[active]?.spokenContext, index) : opening;
  const alternatives = history ? dialogueAlternatives(before, spoken, writerLexicons[active], active) : spoken;
  const anchored = rankDialogueAnchors(before, history, alternatives, writerLexicons[active]);
  const topical = rankDialogueTopics(before, history, anchored, writerLexicons[active], active);
  const everydayTopic = rankHouseholdWords(before, history, topical, writerLexicons[active], active);
  // У формулы благодарности своя сочетаемость, даже внутри делового письма.
  if (active === "en" && /(?:^|\b)(?:thank you|thanks)\s+for\s+your\s+$/iu.test(before)) {
    return agreeReplyVerb(before, history, active, everydayTopic);
  }
  const office = rankOfficeContext(before,history,everydayTopic,writerLexicons[active],active);
  const business = rankBusinessWords(before, history, office, writerLexicons[active], active);
  const general = rankDocumentActions(before, history, business, writerLexicons[active], active);
  if (active === "ru") {
    const checked = checkRussianUsage(before, general, writerLexicons.ru?.usagePairs);
    const nouns = agreeRussianNouns(before, checked, writerLexicons.ru);
    const reference = rankDocumentReference(before,history,nouns,writerLexicons.ru);
    const counted = countedReplyNoun(before, history, reference, writerLexicons.ru?.grammar);
    return agreeReplyVerb(before, history, active, counted);
  }
  if (active === "en") return agreeReplyVerb(before, history, active, general);
  if (active !== "kk") return general;
  const conversation = history
    ? rankKazakhSpokenRegister(general, generated, writerLexicons.kk.spokenRegister, nextWordEvidence(index ?? {}, terms))
    : general;
  const progressive = agreeKazakhProgressive(before, kazakhTurnChoices(before, history, conversation));
  return kazakhQuestionParticles(before, agreeKazakhFinite(before, progressive, writerLexicons.kk.entries));
}

/**
 * Сверяет русские продолжения с независимыми предложениями Tatoeba.
 * Учитывает различие между ответом на вопрос и благодарностью без контекста.
 */

/** Переставляет подтверждённую словоформу и отсекает ненадёжный хвост нейронной фразы. */
function checkRussianUsage(before, choices, usage) {
  if (!usage || !choices.length) return choices;
  const clause = before.toLowerCase().match(/(?:[а-яё]+[ \t]+){1,2}$/u)?.[0].trim() ?? "";
  const longer = before.toLowerCase().match(/(?:[а-яё]+[ \t]+){3}$/u)?.[0].trim();
  const record = usage[longer] ?? usage[clause];
  const clean = [];
  for (const choice of choices) {
    let end = choice.length;
    const context = before.slice(-100) + choice;
    const offset = context.length - choice.length;
    for (const token of choice.matchAll(/[а-яё]+/giu)) {
      const previous = context.slice(0, offset + token.index).toLowerCase();
      const key = previous.match(/([а-яё]+)[ \t]+([а-яё]+)[ \t]+$/u);
      if (key && usage[key[1] + " " + key[2]]?.outliers.includes(token[0].toLowerCase())) {
        end = token.index;
        break;
      }
      // Если модель повторила только что завершённую пару («в виду в виду»),
      // Tab должен вставить лишь первое завершение этой пары.
      if (key && key[1] !== key[2] && choice.slice(token.index).toLowerCase().startsWith(key[1] + " " + key[2]) &&
          !/^[а-яё]/iu.test(choice.slice(token.index + key[1].length + 1 + key[2].length))) {
        end = token.index;
        break;
      }
    }
    const text = choice.slice(0, end).trimEnd();
    if (text) clean.push(text);
  }
  // У вопроса «как дела?» есть адресат. Ответу подходит «за вопрос»,
  // даже если в корпусе на этом месте чаще благодарят за информацию.
  const reply = clause === "спасибо за" && /(?:как (?:у (?:тебя|вас) )?дела\s*\?|(?:хорошо|отлично|нормально|неплохо)[,!]?\s+спасибо за\s*$)/iu.test(before.slice(-140));
  if (reply) return ["вопрос", "то, что спросили", ...clean.filter(v => !/^(?:вопрос|то)(?:\s|[.!?,]|$)/iu.test(v))].slice(0,3);
  if (record?.strong && record.first.length > 1) {
    const found = clean.findIndex(text => text.toLowerCase().match(/^[а-яё]+/u)?.[0] === record.first);
    if (found > 0) clean.unshift(...clean.splice(found,1));
    if (found < 0 && longer && usage[longer]) clean.unshift(record.first);
  }
  return clean.slice(0,3);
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
  // Собирательное числительное с окончанием принадлежности может
  // выступать подлежащим («үшеуміз» требует первого лица множественного числа).
  const collective = /^(?:(?:екеу|үшеу|төртеу|бесеу|жетеу)(?:міз|іміз)|алтау(?:мыз|ымыз))$/u.test(terms[0]);
  const subject = collective ? "біз" : terms[0];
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

/** Согласует засвидетельствованный глагол настоящего времени с явным местоимением. */
function agreeKazakhFinite(before, choices, entries) {
  const clause = before.toLowerCase().split(/[.!?…,:;—\n]/u).at(-1).trim();
  const subject = /^(?:ал )?(мен|біз|сен|сіз|ол|олар) (.+)$/u.exec(clause);
  // В речевой формуле говорящий может назвать своё действие через
  // причастие с притяжательным окончанием, опустив отдельное местоимение.
  if (!subject && /(?:^| )[а-яәғқңөұүһі]+(?:ғаныма|геніме|қаныма|кеніме|ғаным|генім|қаным|кенім)(?: үшін)?(?: сізден| сенен| сізге| саған)? (?:кешірім|алғыс|рахмет|рақмет|ризашылық)$/u.test(clause)) {
    const acts = {кешірім:["сұрайды", "сұраймын"], алғыс:["айтады", "айтамын"],
      рахмет:["айтады", "айтамын"], рақмет:["айтады", "айтамын"], ризашылық:["білдіреді", "білдіремін"]};
    const [verb, personal] = acts[clause.split(" ").at(-1)];
    return [...new Set(choices.map(choice => choice.match(/^\p{L}+/u)?.[0] === verb ? personal : choice))];
  }
  if (!subject || !entries) return choices;
  // Вложенные предложения и именные подлежащие требуют отдельного разбора.
  const terms = subject[2].split(/\s+/u);
  if (terms.length > 5 || !terms.every((word, index) =>
    /^(?:не|неге|енді|бүгін|ертең|тағы|әрдайым|қазір|қалай|тым|тек|осы|бірге|жай|қайда)$/u.test(word) ||
    index < terms.length - 1 && /(?:қы|кі|ғы|гі)$/u.test(word) ||
    /(?:мен|пен|бен|дан|ден|тан|тен|нан|нен|ға|ге|қа|ке|ты|ті|ды|ді|ны|ні)$/u.test(word))) return choices;
  const endings = {мен:["мын","мін"], біз:["мыз","міз"], сен:["сың","сің"],
    сіз:["сыз","сіз"], ол:["ды","ді"], олар:["ды","ді"]};
  const forms = choices.map(choice => {
    const match = /^(жатыр|отыр|тұр|жүр|[а-яәғқңөұүһі]+[аеий])(мын|мін|мыз|міз|сың|сің|сыз|сіз|ды|ді)(?![\p{L}-])/u.exec(choice);
    if (!match) return choice;
    const front = /[і]/u.test(match[2]);
    const auxiliary = /^(?:жатыр|отыр|тұр|жүр)$/u.test(match[1]);
    const third = subject[1] === "ол" || subject[1] === "олар";
    const form = match[1] + (auxiliary && third ? "" : endings[subject[1]][Number(front)]);
    if (form === match[0] || entries[writerLowerBound(entries, form)]?.word !== form) return choice;
    // Остаток сгенерированной фразы мог тоже зависеть от прежнего лица.
    return form;
  });
  return [...new Set(forms)];
}

/**
 * Проверяет начальную вопросительную частицу в казахских подсказках.
 * Вызывается после выбора словоформ и согласования сказуемого.
 */

/** Уточняет вариант частицы по последнему звуку и гармонии гласных. */
function kazakhQuestionParticles(before, choices) {
  if (!choices.some(choice => /^[бмп][ае](?![\p{L}-])/u.test(choice))) return choices;
  const clause = before.trimEnd().toLowerCase().split(/[.,;:!?…\n]/u).at(-1);
  const terms = clause.match(/[а-яәғқңөұүһі]+/gu) ?? [];
  const last = terms.at(-1);
  if (!last || !clause.trimEnd().endsWith(last)) return choices;
  const vowel = last.match(/[аәеёиіоуөұүыэюя]/gu)?.at(-1);
  if (!vowel || !/[аәеіоөұүы]/u.test(vowel)) return choices;
  const final = last.slice(-1);
  const initial = /[қкпфстшщхһчц]/u.test(final) ? "п" :
    /[жзмнңбвгғд]/u.test(final) ? "б" : /[аәеіоөұүыуйрл]/u.test(final) ? "м" : "";
  if (!initial) return choices;
  const form = initial + (/[әеіөү]/u.test(vowel) ? "е" : "а");
  const questionWord = !terms.some(term => /^(?:екенін|екені|екеніне|деп|деген)$/u.test(term)) && terms.some(term => /^(?:кім|кімге|кімді|не|нені|неге|неліктен|қалай|қашан|қайда|қайдан|қандай|қанша|неше)$/u.test(term));
  const ordinary = [], questions = [];
  const seen = new Set();
  for (const choice of choices) {
    const particle = /^[бмп][ае](?![\p{L}-])/u.exec(choice);
    const text = particle ? form + choice.slice(particle[0].length) : choice;
    const word = text.toLowerCase().match(/^\p{L}+/u)?.[0];
    if (seen.has(word)) continue;
    seen.add(word);
    // Независимый вопрос с вопросительным словом обходится без второй частицы.
    (particle && questionWord ? questions : ordinary).push(text);
  }
  return ordinary.length ? ordinary.concat(questions) : questions;
}

/**
 * Согласует казахский ответ с вопросом собеседника и учитывает лицо
 * подразумеваемого адресата в просьбах. Используется только после пробела.
 */

/** Разрешает конкуренцию письменного и разговорного вариантов одной позиции.
 * Достаточно частое точное сочетание защищает первый вариант от перестановки.
 */
function rankKazakhSpokenRegister(choices, neural, scores, evidence) {
  if (!scores || choices.length < 2) return choices;
  const head = text => text.toLowerCase().match(/^\p{L}+/u)?.[0];
  const first = head(choices[0]);
  if ((scores[first] ?? 0) > -10 || evidence?.size >= 2 &&
      evidence.options[0]?.word === first && evidence.options[0].share >= .45) return choices;
  const supported = new Set(neural.slice(0,2).map(head));
  const rank = choices.findIndex((choice, i) => i > 0 && supported.has(head(choice)) && scores[head(choice)] >= 12);
  if (rank < 0) return choices;
  const alternative = choices[rank];
  return [alternative, ...choices.filter((_, i) => i !== rank)];
}

/** Восстанавливает вспомогательный глагол ответа по роли адресата в вопросе.
 * Возвращает пустую строку, если смена лица или границы предложения неоднозначны.
 */
function impliedKazakhAuxiliary(terms, history) {
  if (!/п$/u.test(terms.at(-1)) || terms.length > 8) return "";
  // Именное подлежащее в ответе может сменить участника разговора.
  const modifiers = terms.slice(0,-1);
  const safe = word => /^(?:иә|жоқ|қазір|әлі|тағы|бірге|соңғы|рет|бүгін|кеше|ертең|сыртта|үйде|ас)$/u.test(word) ||
    /(?:ны|ні|ды|ді|ты|ті|да|де|та|те|нда|нде|дан|ден|тан|тен|нан|нен|мен|пен|бен|ға|ге|қа|ке|ның|нің|дың|дің|тың|тің)$/u.test(word);
  const address = /^(?:сенен|сізден|сендерден|сіздерден|саған|сізге)$/u;
  const repeatedPair = terms.slice(-2).join(" ");
  const repeatsPredicate = terms.length >= 3 && history?.toLowerCase().split(/[^\p{L}-]+/u)
    .some((word,i,all) => word === terms.at(-2) && [word,all[i+1]].join(" ") === repeatedPair);
  if (!modifiers.every((word,i) => safe(word) || address.test(word) ||
      repeatsPredicate && i === modifiers.length-1 && /^(?:істеп|етіп|жасап)$/u.test(terms.at(-1)))) return "";
  if (modifiers.some(word => address.test(word)) && /^(?:сұрап|өтініп|тілеп)$/u.test(terms.at(-1))) return "тұрмын";
  const utterance = history?.trim().toLowerCase() ?? "";
  const previous = utterance.match(/(?:^|[.!?…\n])\s*([^.!?…\n]+)\??$/u)?.[1];
  // В расшифровках интонация часто не размечена. Без вопросительного знака
  // требуем отдельное вопросительное слово или частицу.
  if (!utterance.endsWith("?") && !/(?:^|\s)(?:не|немен|нені|қайда|қай|қалай|кімді|неге|ма|ме|ба|бе|па|пе)(?:\s|$)/u.test(previous ?? "")) return "";
  const asked = previous?.match(/(?:^|\s)(жатыр|отыр|жүр|тұр)(сыңдар|сіңдер|сыздар|сіздер|сың|сің|сыз|сіз)(?:\s+(?:ма|ме|ба|бе|па|пе))?$/u);
  if (!asked) return "";
  const plural = /(?:дар|дер)$/u.test(asked[2]);
  return asked[1] + (asked[1] === "жүр" ? (plural ? "міз" : "мін") : (plural ? "мыз" : "мын"));
}

/** Возвращает подходящую личную форму при наличии признаков вопроса или ответа. */
function kazakhTurnChoices(before, history, choices) {
  const clause = before.toLowerCase().split(/[.!?…,:;\n]/u).at(-1).trim();
  const terms = clause.split(/\s+/u);
  if (terms.length < 2) return choices;
  const last = terms.at(-1);
  const head = text => text.match(/^\p{L}+/u)?.[0];
  let candidate = impliedKazakhAuxiliary(terms, history);
  // В утвердительном ответе с повторённым деепричастием сохраняется
  // составной глагол вопроса («алып кеттің бе?» → «алып кеттім»).
  if (/^иә(?:[,\s]|$)/iu.test(before.trim()) && /п$/u.test(last) &&
      terms.slice(0,-1).every(word => /^(?:иә|әлдеқашан|жаңа|кеше|бүгін|таңертең|кешке|түсте|бірге|үйде)$/u.test(word))) {
    const past = history?.trim().toLowerCase().match(/(?:^|\s)(\p{L}+п) (\p{L}+[дт]([ыі]))(?:ңіз|ңыз|ң)(дар|дер)? (?:ма|ме|ба|бе|па|пе)\??$/u);
    if (past && past[1] === last) candidate = past[2] + (past[4] ? (past[3] === "і" ? "к" : "қ") : "м");
  }
  // Ответ содержит своё подлежащее и обстоятельство способа, времени или места.
  // Берём сказуемое непосредственно из предшествующего вопроса.
  const plural = terms[0] === "біз";
  if ((plural || terms[0] === "мен") && /(?:(?:пен|бен|мен|сыз|сіз|да|де|та|те|ға|ге|қа|ке|тен|тан|ден|дан|нан|нен)$|^(?:ертең|кеше|бүгін|таңертең|кешке|жаяу)$)/u.test(last)) {
    const question = history?.trim().match(/(?:^|[.!?\n])\s*([^.!?\n]{1,200})\??$/u)?.[1]?.toLowerCase();
    const verbs = question?.split(/\s+/u).filter(word =>
      /(?:[аеий]с(?:ың|ің|ыз|із)|[дт][ыі](?:ңыз|ңіз|ң))(?:дар|дер)?$/u.test(word));
    const verb = verbs?.length === 1 ? verbs[0] : undefined;
    if (verb && /(?:^|\s)(?:қалай|қайда|қайдан|қашан|немен|кіммен|нешеде)(?:\s|$)/u.test(question)) {
      const present = verb.match(/^(.+[аеий])с(ың|ің|ыз|із)(?:дар|дер)?$/u);
      const past = verb.match(/^(.+[дт]([ыі]))(?:ңыз|ңіз|ң)(?:дар|дер)?$/u);
      if (present) {
        const front = present[2].startsWith("і");
        candidate = present[1] + (plural ? (front ? "міз" : "мыз") : (front ? "мін" : "мын"));
      } else if (past) {
        candidate = past[1] + (plural ? (past[2] === "і" ? "к" : "қ") : "м");
      }
    }
  }
  // Деепричастие перед мочь: «маған ... көрсете аласыз ба?».
  if (!candidate && terms[0] === "маған" && terms.length >= 3 && /[аей]$/u.test(last) &&
      choices.some(text => /^ал(?:амын|ады|асыз|асың)(?!\p{L})/u.test(text)) &&
      terms.slice(1,-1).every(word => /(?:ып|іп|ды|ді|ты|ті|ны|ні|дығы|ға|ге|қа|ке)$/u.test(word) || /^(?:сен|сіз)$/u.test(word))) {
    candidate = terms.includes("сіз") ? "аласыз ба?" : "аласың ба?";
  }
  // При явном вопросительном варианте сохраняем глагол модели и уточняем
  // лицо адресата. Именная группа перед вопросительным словом может быть подлежащим.
  if (!candidate && terms.at(-2) === "не" && /п$/u.test(last) &&
      terms.slice(0,-2).every(word => /(?:ға|ге|қа|ке|да|де|та|те)$/u.test(word) ||
        /^(?:бүгін|ертең|қазір|кешкі|таңғы|түскі)$/u.test(word))) {
    const verb = choices[0]?.match(/^(жатыр|отыр|жүр|тұр)\?$/u)?.[1];
    if (verb) candidate = verb + (verb === "жүр" ? "сің" : "сың") + "?";
  }
  return candidate ? [candidate, ...choices.filter(text => head(text) !== head(candidate))].slice(0,3) : choices;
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
  // Неудачное завершение первой ветви ещё допускает другое целое слово.
  // Пустое множество означает, что язык или начальный токен не определён.
  if(!choices.length && (typed || !excluded.size)) return typed ? completeWord(text,preferred,typed) : [];
  if (!typed && preferred === "kk" && useLexicon) {
    const wordHead = option => option.toLowerCase().match(/^\p{L}+/u)?.[0];
    const heads = new Set(choices.map(wordHead));
    for (const option of completeWord(text, preferred, "", 96, true)) {
      if (!heads.has(wordHead(option))) choices.push(option);
      heads.add(wordHead(option));
      if (choices.length === 3) break;
    }
  }
  for(let i=0;i<2 && choices.length<3;i++) {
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
      // У короткой реплики могут быть только общие кириллические буквы.
      // Начальное казахское местоимение и язык предыдущей строки дают две опоры.
      const before = data.before ?? data.text;
      const continuedKazakh = !typed && useLexicon && (!data.language || data.language === "auto") &&
        continuesKazakh(before, data.history, writerLexicons);
      const preferred = continuedKazakh ? "kk" : data.language;
      const neural=!typed && useLexicon
        ? contextualNextWords(data.text,before,preferred,data.history)
        : suggest(data.text,data.language,typed);
      let agreePrior;
      if (!typed && (!data.language || data.language === "auto" || data.language === "kk")) {
        if (/(?:^|[.!?…,:;\n])\s*(?:мен|біз|сен|сіз|сендер|сіздер)\s/iu.test(before)) {
          agreePrior = agreeKazakhProgressive;
        } else if (useLexicon && data.history && /п\s+$/u.test(before)) {
          // Копирование сказуемого из вопроса происходит после ранжирования.
          // Та же проверка лица нужна и при вставке из истории.
          const terms = before.toLowerCase().split(/[.!?…,:;\n]/u).at(-1).trim().split(/\s+/u);
          const inferred = impliedKazakhAuxiliary(terms,data.history);
          if (inferred) agreePrior = (_, options) => {
            const stem = /^(?:жатыр|отыр|жүр|тұр)/u.exec(options[0])?.[0];
            return stem && inferred.startsWith(stem) ? [inferred] : options;
          };
        }
      }
      let wordLanguage = typed || !data.compact || !neural.some(value => value.length === 1) ? "" :
        writerLanguages.includes(preferred) ? preferred : writerLanguages[language(before)];
      if (wordLanguage === "ru" && neural.some(value => value.length > 1)) {
        const terms = before.toLowerCase().match(/(?:\p{L}+[ \t]+){1,3}$/u)?.[0].trim().split(/\s+/u) ?? [];
        const evidence = nextWordEvidence(writerLexicons.ru?.nextWords ?? {}, terms);
        const leading = evidence?.options[0];
        if (!data.history || !leading || leading.share < .20 || leading.word.toLowerCase() !== neural[0]) wordLanguage = "";
      }
      const choices=data.compact ? compactChoices(neural,data.history || "",data.before || "",typed,agreePrior,wordLanguage) : neural;
      postMessage({id:data.id,choices});
    }
  } catch(error) {postMessage({id:data.id,error:String(error)});}
};
