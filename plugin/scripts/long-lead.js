/**
 * Завершает начало подсказки по обученным окончаниям длинных фраз.
 * Учитывает частоту остановки после этих слов и признаки текущего предложения.
 */
"use strict";
const tiltypeLongLead = (() => {
  const WORD = /\p{L}+(?:[-’']\p{L}+)*/gu;

  /** @param {string[]} choices @param {string[]} proposed @param {string} before
   * @param {NeuralModel} model @param {(text:string)=>boolean} accepts @param {string} [history]
   * @param {boolean} [allowNewStops] Разрешает добавлять точку при независимом подтверждении окончания.
   */
  function rank(choices, proposed, before, model, accepts, history = "", allowNewStops = true) {
    const words = (before.split(/[.!?…\n]/u).at(-1)?.toLowerCase().match(WORD) ?? []).slice(-14);
    if (!words.length) return choices;
    const scores = new Map();
    const frame = model.phraseEvidence(":frame:@" + words.at(-1).slice(0,6));
    const retrieved = frame ? new Set(JSON.parse(frame).map(row=>row[1])) : new Set();
    const confirmed = new Set();
    const prefixes = new Set([...proposed,...choices,...retrieved]);
    const hasYear = /\b(?:18|19|20)\d{2}\b/u.test(before);
    const hasRange = /\b(?:18|19|20)\d{2}\s*[-–—]\s*(?:18|19|20)\d{2}\b/u.test(before);
    const leads = new Map();
    for (const phrase of prefixes) {
      const tokens = phrase.toLowerCase().match(WORD) ?? [];
      if (!tokens.length) continue;
      leads.set("trim:" + words.at(-1)+" "+tokens[0], "");
      if (tokens.length >= 2) leads.set("keep:"+tokens.slice(0,2).join(" "), "");
      if (tokens.length >= 3) leads.set("add:"+tokens.slice(1,3).join(" "),tokens[0]+" ");
      for (const head of (model.phraseEvidence(":longlead:@"+tokens[0]) ?? "").split("|")) {
        if (head) leads.set("keep:"+head,"");
      }
    }
    for (const [key,prefix] of leads) {
      const [mode, head] = key.split(":");
      const record = model.phraseEvidence(":longlead:"+head);
      const typed = mode === "trim" ? words.slice(0,-1) : words;
      const roots = new Set(typed.filter(w=>w.length>=4).map(w=>w.slice(0,5)));
      if (mode === "keep" && proposed.includes(head)) {
        const followers = model.phraseEvidence(":longlead:+"+head);
        if (followers) {
          const [top,rival] = JSON.parse(followers);
          if (top[1] >= 240 && top[1] >= 2*(rival?.[1]??0)) {
            const phrase = head + " " + top[0];
            if (accepts(phrase)) scores.set(phrase,Math.max(scores.get(phrase)??0,
              Math.log2(1+top[1]/10) + (proposed[0]===head ? 4.5 : 3)));
          }
        }
      }
      if (!record) continue;
      for (const [tail, rate, cues] of JSON.parse(record)) {
        const candidate = mode === "trim" ? tail.slice(tail.indexOf(" ")+1) : prefix+tail;
        if ((candidate.match(WORD)?.length ?? 0)<3 || !accepts(candidate)) continue;
        const low = candidate.toLowerCase();
        const strongLead = proposed.some(s=>s.includes(" ") && low.startsWith(s.toLowerCase()+" "));
        const anchor = cues["="+typed.at(-1)?.slice(0,5)] ?? 0;
        const evidence = [...roots].map(w=>cues[w]??0).filter(Boolean).sort((a,b)=>b-a);
        const topical = evidence.slice(0,3).reduce((sum,w)=>sum+w,0);
        const nearest = typed.at(-1)?.slice(0,5) ?? "";
        const conditional = cues["!"+nearest] ?? 0;
        const lift = (hasRange ? cues["%range"] : hasYear ? cues["%year"] : 1) ?? 1;
        const temporal = (hasRange ? cues["#range"] : hasYear ? cues["#year"] : 0) ?? 0;
        if (!strongLead && !retrieved.has(candidate) && (!anchor || !topical)) continue;
        const score = Math.log2(1+rate/12) + Math.min(4,topical)*2 + Math.min(2,anchor) +
          temporal + Math.log2(Math.max(0.125,lift))*(hasRange ? 4 : 1) + Math.min(2,conditional*3) +
          Number(retrieved.has(candidate)) + Number(strongLead)*2 + Number(low.startsWith((proposed[0]??"").toLowerCase()+" "));
        // Завершаем предложение только при подтверждении остановки после
        // конкретного левого слова; при смене уже предложенного окончания
        // дополнительно учитываем обученный выбор формы для датированного текста.
        const sameHead = choices[0]?.toLowerCase().startsWith(head+" ") && /[.!?…]$/u.test(choices[0]);
        if (strongLead && conditional >= 0.32 && nearest.length >= 4 && rate >= 120 ||
            sameHead && hasRange && lift >= 1.4 && strongLead && retrieved.has(candidate)) confirmed.add(candidate);
        scores.set(candidate,Math.max(score,scores.get(candidate)??0));
      }
    }
    const docRow = model.phraseEvidence(":docend:"+words.at(-1).slice(0,5));
    if (docRow) {
      const local = words.slice(0,-1);
      const distant = (history.slice(-320).toLowerCase().match(WORD) ?? []).slice(-45);
      const features = new Set([...local.filter(w=>w.length>=4).map(w=>w.slice(0,5)),
        ...distant.filter(w=>w.length>=4).map(w=>"@"+w.slice(0,5)), "="+(local.at(-1)??"").slice(0,5)]);
      for (const [phrase, count, cues] of JSON.parse(docRow)) {
        if ((phrase.match(WORD)?.length ?? 0)<3 || !accepts(phrase)) continue;
        const weights = [...features].map(w=>cues[w]??0).filter(Boolean).sort((a,b)=>b-a);
        if (weights.length<2) continue;
        const support = weights.slice(0,4).reduce((sum,w)=>sum+w,0);
        const agrees = proposed.some(s=>phrase.toLowerCase().startsWith(s.toLowerCase()+" "));
        const previousParagraph = [...features].some(w=>w.startsWith("@") && cues[w]>=0.45);
        const score = support*1.5+Math.min(2,Math.log2(count)/2)+Number(agrees)*2;
        if (previousParagraph && agrees && support>=5 && count>=3) confirmed.add(phrase);
        scores.set(phrase,Math.max(score,scores.get(phrase)??0));
      }
    }
    // Одна и та же лексическая фраза может быть засвидетельствована и внутри
    // предложения, и в его конце. Эти варианты не должны конкурировать между собой.
    const ranked = [...scores].sort((a,b)=>b[1]-a[1]);
    const best = ranked[0];
    if (!best || best[1]<6) return choices;
    const lexical = best[0].replace(/[.!?…]+$/u,"");
    const rival = ranked.find(([s])=>s.replace(/[.!?…]+$/u,"") !== lexical);
    if (best[1]<(rival?.[1]??0)+0.8) return choices;
    const existingEnd = /[.!?…][»”")]*$/u.test(choices[0]??"");
    const same = choices[0]?.replace(/[.!?…]+$/u,"") === lexical;
    const preferred = confirmed.has(lexical+".") ? lexical+"." : best[0];
    if (same && existingEnd || choices[0] === preferred) return choices;
    const lead = best[1]>=8.5 && (!existingEnd || best[1]>=10 && confirmed.has(preferred));
    const endingWords = lexical.toLowerCase().match(WORD) ?? [];
    const terminal = model.phraseEvidence(":terminal:1:"+endingWords.slice(-3,-1).join(" "))?.split("|");
    const stop = model.phraseEvidence(":terminal:0:"+endingWords.slice(-3).join(" "))?.split("|");
    const supportedStop = confirmed.has(preferred) && (existingEnd && endingWords.length >=
      (choices[0].match(WORD)?.length ?? 0) || allowNewStops &&
      terminal?.[1] === endingWords.at(-1)+"." && Number(terminal[0]) >= 20 &&
      stop?.[1] === "." && Number(stop[0]) >= 40);
    const offered = lead && preferred.endsWith(".") && !supportedStop ? lexical : preferred;
    if (choices[0] === offered) return choices;
    const rest = choices.filter(s=>s !== offered);
    if (!lead && !rest.length) return choices;
    rest.splice(lead ? 0 : 1,0,offered);
    return rest.slice(0,3);
  }
  return {rank};
})();
