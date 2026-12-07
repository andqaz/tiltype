/**
 * Выбирает словоформу для уже набранного русского или казахского префикса. Использует
 * управление падежом и частоты соседних слов из локального обучающего корпуса.
 */
"use strict";
const tiltypeWordContext = (() => {
  const genitive = /^(?:без|для|около|вместо|из-за|из|от|до|размер(?:а|у|ом|е|ы|ов)?|стоимость|наличие|нехватка|длина|ширина|высота|проверка|ремонт|цвет|номер|выбор|покупка|пара)$/u;
  const accusative = /^(?:надеть|надеваю|надень|купить|покупаю|возьми|взять|проверить|открыть|закрыть|выбрать|найти|снять|положить|носить)$/u;
  const kazakhLetters = /[әғқңөұүһі]/iu;
  /** @type {Record<string, Record<string, Record<string,number>>>} */
  const indexes = {};
  /** @param {string} name */
  async function readTable(name) {
    const data = await new Promise((resolve,reject)=>{
      const request = new XMLHttpRequest();
      request.open("GET",name);
      request.overrideMimeType("application/json; charset=utf-8");
      request.onload = () => (request.status === 0 || request.status === 200)
        ? resolve(request.responseText) : reject(new Error(String(request.status)));
      request.onerror = () => reject(new Error("read failed"));
      request.send();
    });
    return JSON.parse(data);
  }
  /** Загружает независимые языковые таблицы из локального пакета. */
  async function load() {
    await Promise.all(["ru","kk"].flatMap(lang=>[
      readTable("dictionaries/"+lang+"-word-context.json").then(table=>{ indexes[lang]=table; }),
      Promise.all(["history","shapes"].map(layer=>readTable("dictionaries/"+lang+"-word-"+layer+".json")))
        .then(([history,shapes])=>tiltypeWordHistory.configure(lang,history,shapes))
    ].map(task=>task.catch(error=>console.warn("TilType: word context unavailable",lang,error)))));
  }

  /** Проверяет управление и согласование по формам русского словаря.
   * @param {string} left @param {string} typed @param {string[]} options @param {DictionaryEntry[]} dictionary
   */
  function russianCaseForm(left,typed,options,dictionary) {
    const exists = word => Number.isFinite(completion.getRank(dictionary,word));
    // Проверяем словарную форму прилагательного: одно окончание -ом
    // встречается также у существительных в творительном падеже.
    const adjStem = left.slice(0,-2);
    const adjective = ["ый","ой","ий"].some(end => exists(adjStem+end));
    const nounCase = genitive.test(left) ? "gen" : accusative.test(left) ? "acc" :
      adjective && /(?:ая|яя)$/u.test(left) ? "nom" :
      adjective && /(?:ую|юю)$/u.test(left) ? "acc" :
      adjective && /(?:ом|ем)$/u.test(left) ? "prep" : "";
    if (nounCase) for (const option of options.slice(0,4)) {
      const word = option.toLowerCase(), stem = word.slice(0,-1);
      if (stem.length > typed.length+1 || !stem.startsWith(typed)) continue;
      let form;
      if (exists(stem+"ь") && exists(stem+"ью")) {
        form = stem+(nounCase==="gen" || nounCase==="prep" ? "и" : "ь");
      } else if (exists(stem+"а") && exists(stem+"ой")) {
        const ending = nounCase==="gen" ? (/[гкхжчшщ]$/u.test(stem) ? "и" : "ы") :
          nounCase==="nom" ? "а" : nounCase==="prep" ? "е" : "у";
        form = stem+ending;
      } else if (exists(stem+"я") && exists(stem+"ей")) {
        form = stem+({gen:"и",nom:"я",prep:"е",acc:"ю"}[nounCase]);
      } else if (nounCase==="prep" && stem.endsWith("и") && exists(stem+"е") && exists(stem+"ем")) {
        form = stem+"и";
      }
      if (form && exists(form)) return form;
    }
  }

  /** @param {string} before Текст перед префиксом. @param {string} prefix
   * @param {string[]} options @param {DictionaryEntry[]|undefined} dictionary
   * @param {string} language @returns {string|undefined} Форма при достаточном свидетельстве.
   */
  function choose(before,prefix,options,dictionary,language) {
    if (!["auto","ru","kk"].includes(language) || !/^[а-яёәғқңөұүһі]{3,}$/iu.test(prefix)) return;
    const left = /(?:^|[^\p{L}-])([а-яёәғқңөұүһі]+(?:-[а-яёәғқңөұүһі]+)*)\s+$/iu.exec(before)?.[1]?.toLowerCase();
    if (!left) return;
    const typed = prefix.toLowerCase();
    const asTyped = word => prefix + (prefix === prefix.toUpperCase() ? word.slice(typed.length).toUpperCase() : word.slice(typed.length));
    const key = left+"/"+typed.slice(0,3);
    const lang = language === "auto" && kazakhLetters.test(before.slice(-80)+typed) ? "kk" : language;
    const frequencies = code => Object.entries(indexes[code]?.[key] ?? {})
      .filter(([word])=>word.startsWith(typed) && word.length>typed.length).sort((a,b)=>b[1]-a[1]);
    const ru = lang === "kk" ? [] : frequencies("ru");
    const kk = lang === "ru" ? [] : frequencies("kk");
    const preferKazakh = lang === "kk" || lang === "auto" && (kk[0]?.[1] ?? 0) > (ru[0]?.[1] ?? 0)*3;
    const counts = preferKazakh ? kk : ru;
    const single = chooseSingle(left,typed,options,dictionary,preferKazakh,counts);
    const extended = tiltypeWordHistory.choose(before,prefix,preferKazakh ? "kk" : "ru",single ?? options[0],options,!single);
    return extended ?? (single && asTyped(single));
  }

  /** @param {string} left @param {string} typed @param {string[]} options
   * @param {DictionaryEntry[]|undefined} dictionary @param {boolean} preferKazakh
   * @param {[string,number][]} counts
   */
  function chooseSingle(left,typed,options,dictionary,preferKazakh,counts) {
    if (!preferKazakh && dictionary) {
      const form = russianCaseForm(left,typed,options,dictionary);
      if (form) return form;
    }
    const [best,second] = counts;
    if (!best) return;
    const base = options[0]?.toLowerCase();
    const alternative = second?.[1] ?? 0;
    // Два наблюдения дополняют разреженный индекс. Не считаем такую пару
    // полноценным соперником более устойчивой связи из прежней таблицы.
    if (alternative >= 3 && best[1] < 2*alternative || best[1] <= alternative) return;
    if (base && base !== best[0]) {
      const baseCount = counts.find(r=>r[0]===base)?.[1] ?? 0;
      if (baseCount >= 3 && best[1] < 3*baseCount) return;
      if (preferKazakh) {
        if (best[0].length >= base.length+2 && best[1] < 10*(baseCount+1)) return;
      } else if (dictionary) {
        // Место и направление после пространственного предлога требуют
        // разных падежей. Союз также не определяет число следующего слова.
        if (/^(?:в|на|за|под)$/u.test(left) && (best[1] < 3*alternative ||
            baseCount >= 3 && best[1] < 8*baseCount)) return;
        if (/^(?:и|а|но|или|что|когда|хотя|если|поскольку|чтобы)$/u.test(left) &&
            best[1] < 10 && base.slice(0,-1) === best[0].slice(0,-1)) return;
        if (baseCount >= 2 && best[1] <= 2*baseCount) return;
        const prior = completion.getRank(dictionary,base);
        const challenger = completion.getRank(dictionary,best[0]);
        if (Number.isFinite(prior) && challenger > (prior+1)*4 && best[1] < 10) return;
        if (best[0].length > base.length+1 && challenger > (prior+1)*12 && best[1] < 8*(baseCount||1)) return;
      }
    }
    if (best[1] >= 3 || typed.length >= 5 && !alternative) return best[0];
  }
  return {load,choose};
})();
