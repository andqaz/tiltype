/**
 * Адаптирует подсказки к введённым словам и подтверждённым вставкам.
 * Хранит ограниченный набор переходов в памяти документа или в локальном профиле.
 * Слова слева служат ключом; текст документа и координаты курсора не сохраняются.
 */
"use strict";
const tiltypePersonalModel = (() => {
  /** @typedef {{key:string, text:string, count:number, chosen?:boolean, preferred?:boolean, context?:string}} Preference */
  const LIMIT = 512;
  const WORD = /\p{L}+(?:[-’']\p{L}+)*/gu;
  /** @type {Preference[]} */
  let entries = [];
  let mode = "document";
  const MAX_PHRASE_WORDS = 5;
  /** @type {{before:string, word:string, lang:string, paragraph:string, position?:number}[]} */
  let recentWords = [];
  let epoch = 0;
  let sequence = 0;
  /** @type {Promise<IDBDatabase>|undefined} */
  let database;
  let pending = Promise.resolve();

  /** Открывает локальное хранилище только для режима профиля. */
  function open() {
    database ??= new Promise((resolve,reject) => {
      const req = indexedDB.open("tiltype-personal-model",1);
      req.onupgradeneeded = () => req.result.createObjectStore("model");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return database;
  }

  /** @param {Preference[]} rows @param {Preference} entry */
  function update(rows,entry) {
    const previous = rows.find(r => r.key === entry.key && r.text === entry.text && r.context === entry.context);
    const kept = rows.filter(r => r !== previous);
    if (entry.chosen) {
      for (let i=0; i<kept.length; i++) {
        const row = kept[i];
        if (row.preferred && row.key === entry.key && row.context === entry.context) kept[i] = {...row,preferred:false};
      }
    }
    kept.push({...entry,chosen:entry.chosen || previous?.chosen || false,
      preferred:entry.chosen || previous?.preferred || false,count:Math.min(12,entry.count+(previous?.count ?? 0))});
    return kept.slice(-LIMIT);
  }

  /** Последовательные транзакции сохраняют голоса из одновременно открытых документов.
   * @param {Preference[]} [batch]
   */
  function sync(batch) {
    const generation = epoch;
    const latest = ++sequence;
    pending = pending.then(async () => {
      const db = await open();
      const rows = await new Promise((resolve,reject) => {
        const tx = db.transaction("model",batch ? "readwrite" : "readonly");
        const store = tx.objectStore("model");
        const req = store.get("preferences");
        /** @type {Preference[]} */
        let saved = [];
        req.onsuccess = () => {
          saved = Array.isArray(req.result) ? req.result.filter(r => typeof r?.key === "string" &&
            typeof r.text === "string" && Number.isFinite(r.count)).slice(-LIMIT) : [];
          if (batch) { for (const entry of batch) saved = update(saved,entry); store.put(saved,"preferences"); }
        };
        tx.oncomplete = () => resolve(saved);
        tx.onabort = tx.onerror = () => reject(tx.error);
      });
      if (generation === epoch && latest === sequence && mode === "profile") entries = rows;
    }).catch(error => console.warn("TilType: personal profile unavailable",error));
  }

  /** @param {string} value */
  function configure(value) {
    if (value === mode) return;
    mode = value;
    epoch++;
    entries = [];
    recentWords = [];
    if (mode === "profile") sync();
  }

  /** @param {string} before @param {string} language @param {boolean} prefix */
  function keyFor(before,language,prefix) {
    const tail = before.toLowerCase().split(/[.!?…;:\n]/u).at(-1) ?? "";
    const words = tail.match(WORD) ?? [];
    const key = prefix ? words.at(-1)?.slice(0,4) : words.slice(-2).join(" ");
    if (!key || key.length < 2 || key.length > 70) return "";
    const lang = language !== "auto" ? language : /[a-z]/iu.test(words.at(-1) ?? "") ? "en" :
      /[әғқңөұүһі]/iu.test(words.slice(-8).join(" ")) ? "kk" : "ru";
    return lang + (prefix ? "/word/" : "/next/") + key;
  }

  /** Уточняет последние два слова началом фразы, чтобы различать сходные обороты.
   * @param {string} before
   */
  function contextFor(before) {
    const clause = before.toLowerCase().split(/[.!?…;:\n]/u).at(-1) ?? "";
    return (clause.match(WORD) ?? []).slice(-6).join(" ").slice(-140);
  }

  /** @param {Preference[]} batch @param {string} before @param {string} text
   * @param {string} lang @param {boolean} chosen @param {boolean} [prefix]
   */
  function collect(batch,before,text,lang,chosen,prefix=false) {
    if (text.length > 90 || !/^\p{L}[\p{L} ,.!?;:’'–—-]*$/u.test(text)) return;
    const key = keyFor(before,lang,prefix);
    if (key) batch.push({key,text,chosen,count:chosen ? 3 : 1,context:prefix ? undefined : contextFor(before)});
  }

  /** Применяет событие сразу; в режиме профиля сохраняет все переходы одной транзакцией.
   * @param {Preference[]} batch
   */
  function remember(batch) {
    if (!batch.length) return;
    for (const entry of batch) entries = update(entries,entry);
    if (mode === "profile") sync(batch);
  }

  /** Запоминает подтверждённую вставку в контексте выбора.
   * @param {string} before @param {string} text @param {string} language
   * @param {boolean} chosen @param {boolean} [prefix]
   */
  function learn(before,text,language,chosen,prefix=false) {
    if (mode === "off") return;
    recentWords = [];
    const batch = [];
    collect(batch,before,text,language,chosen,prefix);
    remember(batch);
  }

  /** Запоминает выбор словоформы и привязывает его к проверенному тексту слева.
   * @param {string} typed @param {string} word @param {string} lang @param {string} [before]
   */
  function learnWord(typed,word,lang,before) {
    if (mode === "off") return;
    recentWords = [];
    const batch = [];
    collect(batch,typed,word,lang,true,true);
    if (before) collect(batch,before,word,lang,true);
    remember(batch);
  }

  /** Восстанавливает выбранную или повторно введённую форму для знакомой фразы.
   * @param {string} before @param {string} typed @param {string} lang
   */
  function preferredWord(before,typed,lang) {
    if (mode === "off") return;
    const key = keyFor(before,lang,false), context = contextFor(before);
    const matches = entries.filter(r=>r.key === key && r.context === context &&
      (r.chosen || r.count >= 2) && !r.text.includes(" ") && r.text.length > typed.length &&
      r.text.toLowerCase().startsWith(typed.toLowerCase())).reverse();
    const best = matches.find(r=>r.preferred) ?? matches.sort((a,b)=>b.count-a.count)[0];
    if (best) {
      const tail = best.text.slice(typed.length);
      return typed + (typed === typed.toUpperCase() ? tail.toUpperCase() : tail);
    }
  }

  /** Собирает продолжения только из соседних завершённых слов ручного ввода.
   * @param {string} before @param {string} word @param {string} lang @param {string} paragraph
   * @param {number} [position] Позиция после завершающего пробела.
   */
  function observe(before,word,lang,paragraph,position) {
    if (mode === "off") return;
    const previous = recentWords.at(-1);
    const contiguous = previous && previous.paragraph === paragraph && previous.lang === lang &&
      before.endsWith((previous.before + previous.word + " ").slice(-100)) &&
      (position === undefined || previous.position === undefined || position - previous.position === word.length + 1);
    if (!contiguous) recentWords = [];
    recentWords.push({before:before.slice(-150),word,lang,paragraph,position});
    if (recentWords.length > MAX_PHRASE_WORDS) recentWords.shift();
    const batch = [];
    collect(batch,word,word,lang,false,true);
    let phrase = "";
    for (let i=recentWords.length-1; i>=0; i--) {
      phrase = recentWords[i].word + (phrase ? " "+phrase : "");
      collect(batch,recentWords[i].before,phrase,lang,false);
    }
    remember(batch);
  }

  /** Ищет устойчивый оборот среди уже подходящих вариантов базовой модели.
   * Для переноса на новую тему нужны наблюдения в двух разных контекстах.
   * @param {string[]} options @param {string} key
   */
  function rankStyle(options,key) {
    if (options.length < 2 || !options.some(s=>s.includes(" "))) return options;
    const ns = key.slice(0,key.indexOf("/"))+"/next/";
    const scores = options.map(text=>{
      const words = text.toLowerCase().match(WORD) ?? [];
      if (words.length < 2) return 0;
      const head = words.slice(0,2).join(" ");
      const tail = words.slice(-2).join(" ");
      const contexts = new Set();
      for (const row of entries) {
        if (!row.key.startsWith(ns) || row.preferred === false && row.chosen || !row.chosen && row.count < 2) continue;
        const other = row.text.toLowerCase().match(WORD) ?? [];
        if (other.slice(0,2).join(" ") === head || row.chosen && other.slice(-2).join(" ") === tail)
          contexts.add(row.key);
      }
      return contexts.size;
    });
    const best = Math.max(...scores);
    const index = scores.indexOf(best);
    if (best < 2 || !index || scores.lastIndexOf(best) !== index) return options;
    return [options[index],...options.filter((_,i)=>i!==index)];
  }

  /** Возвращает персональные варианты с учётом точности контекста и свежести выбора.
   * @param {string} before @param {string[]} options @param {string} language @param {boolean} [prefix]
   */
  function rank(before,options,language,prefix=false) {
    if (mode === "off") return options;
    const key = keyFor(before,language,prefix);
    if (!key) return options;
    const context = contextFor(before);
    const typed = before.toLowerCase();
    const wordNamespace = prefix ? key.slice(0,key.lastIndexOf("/")+1) : "";
    const byText = new Map();
    entries.forEach((row,index) => {
      if (prefix ? !row.key.startsWith(wordNamespace) : row.key !== key) return;
      if (prefix && !(row.text.toLowerCase().startsWith(typed) && row.text.length > before.length)) return;
      const exact = !!row.context && row.context === context;
      const length = row.text.split(/\s+/u).length;
      const oneShot = exact && context.includes(" ") && length >= 3 ||
        prefix && typed.length >= 5 && row.text.length >= typed.length+2;
      if (row.count < 2 && !oneShot) return;
      // Однократный выбор в другом развёрнутом контексте не вытесняет основной вариант.
      if (!prefix && row.context && !exact && row.count <= 3) return;
      const age = entries.length - 1 - index;
      const score = Math.min(row.count,6) + Number(exact)*3 + Number(row.chosen)*3 + Number(row.preferred)*4 +
        Math.min(length-1,4)*0.55 - Math.min(3,age/40);
      const id = row.text.toLowerCase();
      const old = byText.get(id);
      if (!old || score > old.score) byText.set(id,{row,score,oneShot});
    });
    const [best,rival] = [...byText.values()].sort((a,b)=>b.score-a.score);
    if (!best) return prefix ? options : rankStyle(options,key);
    if (best.row.text === options[0]) return options;
    if (!best.row.chosen && options[0]?.toLowerCase().startsWith(best.row.text.toLowerCase()+" ")) return options;
    const related = rival && best.row.text.toLowerCase().startsWith(rival.row.text.toLowerCase()+" ");
    const close = rival && best.score-rival.score < 0.45 && !related;
    const preserve = close || !best.row.chosen && !best.oneShot && best.row.context !== context && options[0]?.includes(" ") &&
      !best.row.text.toLowerCase().startsWith(options[0].toLowerCase()+" ");
    const rest = options.filter(s=>s.toLowerCase()!==best.row.text.toLowerCase());
    if (close && !rest.length) return options;
    rest.splice(preserve && rest.length ? 1 : 0,0,best.row.text);
    return rest.slice(0,prefix ? 10 : 3);
  }
  return {configure,learn,learnWord,preferredWord,rank,observe};
})();
