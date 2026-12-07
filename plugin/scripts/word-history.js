/**
 * Уточняет словоформу по нескольким словам слева. Таблицы содержат частоты
 * после точной пары, удалённого слова и сочетания окончаний двух опор.
 * Пунктуация обрывает историю; при слабых свидетельствах остаётся прежний выбор.
 */
"use strict";
const tiltypeWordHistory = (() => {
  /** @type {Record<string,Record<string,string>>} */
  const tables = {};
  /** @type {Map<string,Record<string,Record<string,number>>>} */
  const decoded = new Map();
  const cacheLimit = 96;

  /** @type {Record<string,Record<string,Record<string,number>>>} */
  const shapes = {};
  /** Подключает таблицы одного языка после загрузки архивных ресурсов.
   * @param {string} lang @param {Record<string,string>} phrases
   * @param {Record<string,Record<string,number>>} endings
   */
  function configure(lang,phrases,endings) {
    decoded.clear();
    tables[lang]=phrases;
    shapes[lang]=endings;
  }

  /** Декодирует только используемые префиксы, чтобы словарь редких сочетаний
   * не создавал сотни тысяч JS-объектов при открытии документа.
   * @param {string} language @param {string} prefix
   */
  function group(language,prefix) {
    const key = language+"/"+prefix;
    const cached = decoded.get(key);
    if (cached) return cached;
    const raw = tables[language][prefix];
    if (!raw) return;
    const rows = JSON.parse(raw);
    if (decoded.size >= cacheLimit) decoded.delete(decoded.keys().next().value);
    decoded.set(key,rows);
    return /** @type {Record<string,Record<string,number>>} */ (rows);
  }

  /** @param {string} before @param {string} prefix @param {string} language
   * @param {string|undefined} previous Вариант однословного ранжировщика.
   * @param {string[]} options @param {boolean} useShapes
   */
  function choose(before,prefix,language,previous,options,useShapes) {
    if (prefix.length < 4 || !tables[language]) return;
    const clause = /([\p{L}-]+(?:[ \t]+[\p{L}-]+){1,2})[ \t]+$/u.exec(before.toLowerCase());
    if (!clause) return;
    const terms = clause[1].split(/[ \t]+/u);
    const typed = prefix.toLowerCase(), base = previous?.toLowerCase();
    const rows = group(language,typed.slice(0,4));

    const [far, near] = terms.slice(-2);
    /** @type {[string, number][]} */
    const probes = [[far+" "+near,2.4],["~"+far.slice(0,6),1],
      [":"+far.slice(-3)+"/"+near.slice(-3),0.9]];
    if (terms.length===3) probes.push(["@"+terms[0].slice(0,6),0.7]);
    const scores = new Map();
    for (const [key,weight] of probes) {
      const forms = rows?.[key];
      if (!forms) continue;
      for (const [word,count] of Object.entries(forms)) {
        if (!word.startsWith(typed) || word.length<=typed.length) continue;
        scores.set(word,(scores.get(word)??0)+weight*Math.log2(1+count));
      }
    }
    const [best,rival] = [...scores].sort((a,b)=>b[1]-a[1]);
    let winner;
    const shape = shapes[language]?.[far.slice(-2)+" "+near.slice(-2)+"/"+typed.slice(-2)];
    if (best && best[1]>=2.6 && best[1]>=(rival?.[1]??0)+1.3) {
      winner = best[0];
    } else if (useShapes && options.length>1 && shape) {
        const forms = options.map(word=>({word,score:shape[word.toLowerCase().slice(typed.length)]??0}))
          .sort((a,b)=>b.score-a.score);
        const threshold = language === "ru" ? 1.2 : 2.5;
        if (forms[0].score >= threshold && forms[0].score >= forms[1].score+0.8) winner=forms[0].word;
    } else if (!base && typed.length>=6) {
      const entries = Object.entries(rows?.["+"+typed.slice(4,6)] ?? {})
        .filter(([word])=>word.startsWith(typed) && word.length>typed.length)
        .map(([word,count])=>({word, score:Math.log2(count)+(shape?.[word.slice(typed.length)]??0)}))
        .sort((a,b)=>b.score-a.score);
      if (entries.length && entries[0].score >= (entries[1]?.score??0)+1) winner=entries[0].word;
    }
    if (!winner || winner.toLowerCase()===base) return;
    const rest = winner.slice(prefix.length);
    return prefix+(prefix===prefix.toUpperCase() ? rest.toUpperCase() : rest);
  }
  return {configure,choose};
})();
