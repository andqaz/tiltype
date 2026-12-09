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
