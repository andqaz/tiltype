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
