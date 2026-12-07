/** Выбирает продолжения из уже введённого текста и фильтрует вставку по Tab.
 * Работает в Worker. Использует только префикс документа в текущей ревизии.
 */
function priorCompletion(history, before, typed, phraseDepth = 3, evidence = {confirmed:false}) {
  const tokens = s => [...s.matchAll(/[\p{L}\p{M}\d]+(?:[-’'][\p{L}\p{M}\d]+)*/gu)];
  const query = tokens(before.split(/[.!?…\n]/u).pop()).slice(-5).map(m=>m[0].toLowerCase());
  const partial = typed.toLowerCase();
  const candidates = new Map();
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
  const choices=[prior,...neural];
  return [...new Set(choices.filter(s=>s && s.toLowerCase().startsWith(typed.toLowerCase()) &&
    Array.from(s.slice(typed.length).trimEnd()).length>=2))].slice(0,3);
}
