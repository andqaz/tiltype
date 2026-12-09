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
