/**
 * Подбирает многословное окончание по предыдущему непустому абзацу.
 * Сопоставляет абзац с обучающими примерами по той же опоре перед курсором.
 */
"use strict";
const tiltypeParagraphEnding = (() => {
  const WORD = /\p{L}+(?:[-’']\p{L}+)*/gu;

  /**
   * Возвращает список с контекстным окончанием, если найден тематический пример.
   * @param {string[]} choices @param {string} before @param {string} history
   * @param {NeuralModel} model @param {(phrase:string)=>boolean} accepts
   * @returns {string[]}
   */
  function rank(choices, before, history, model, accepts) {
    const paragraphs = (history + before).split(/\r?\n/u);
    const current = paragraphs.pop() ?? "";
    const prior = paragraphs.reverse().find(p => p.trim());
    if (!prior || !/\p{L}\s+$/u.test(current)) return choices;
    const words = (current.split(/[.!?…]/u).at(-1)?.toLowerCase().match(WORD) ?? []);
    if (!words.length) return choices;
    const anchor = words.pop().slice(0,6);
    const roots = new Set((prior.slice(-1000).toLowerCase().match(WORD) ?? [])
      .filter(w => w.length >= 4).map(w => w.slice(0,6)));
    const local = new Set(words.slice(-12).map(w => w.slice(0,6)));
    const scores = new Map();
    const visited = new Set();
    for (const key of [anchor,...[...roots].map(w => "@"+w)]) {
      const record = model.phraseEvidence(":paragraph:"+key);
      if (!record) continue;
      for (const [tail, anchors, near, count, cues] of JSON.parse(record)) {
        if (visited.has(tail)) continue;
        visited.add(tail);
        if (!accepts(tail)) continue;
        const evidence = Object.keys(cues).filter(w => roots.has(w)).map(w => cues[w]);
        if (!evidence.length) continue;
        const anchored = anchors.includes(anchor);
        const shared = near.filter(w => local.has(w));
        const topical = evidence.sort((a,b) => b-a).slice(0,4).reduce((a,b) => a+b,0);
        const agreement = choices.some(s => tail.toLowerCase().startsWith(s.toLowerCase()+" "));
        if (!anchored && (!shared.length || !agreement && shared.length < 2)) continue;
        const score = topical + 3*shared.length + 3*Number(anchored) +
          3*Number(agreement) + Math.min(3,Math.log2(count));
        scores.set(tail,{score, anchored, shared:shared.length, agreement, topical});
      }
    }
    // Сохраняем расстояние от конструкции до курсора: внутри названия или
    // объекта инструкции может оказаться другое количество слов.
    const stems = [...words.map(w=>w.slice(0,6)),anchor];
    for (let gap=0; gap<=6 && stems.length-gap>=3; gap++) {
      const end = stems.length-gap;
      const pattern = stems.slice(end-3,end).join(" ");
      const row = model.phraseEvidence(":paragraph:#"+pattern);
      if (!row) continue;
      for (const [tail, distance, support, cues] of JSON.parse(row)) {
        if (!accepts(tail) || Math.abs(gap-distance)>1) continue;
        const evidence = Object.keys(cues).filter(w=>roots.has(w)).map(w=>cues[w]);
        if (!evidence.length) continue;
        const topical = evidence.sort((a,b)=>b-a).slice(0,4).reduce((a,b)=>a+b,0);
        const score = topical+10+Math.log2(support)-2*Math.abs(gap-distance);
        const old = scores.get(tail);
        // Согласие двух поисков сохраняем даже тогда, когда второй дал меньший балл.
        const consensus = support >= 4 && old?.shared >= 2 && !old.pattern;
        if (consensus || !old || old.score < score) {
          scores.set(tail,{score:consensus ? Math.max(old.score,score)+3 : score,
            anchored:true,shared:3,agreement:gap===distance,topical,pattern:true,consensus});
        }
      }
    }
    const [best, rival] = [...scores].sort((a,b) => b[1].score-a[1].score);
    if (!best || best[1].score < 8) return choices;
    const [phrase, hit] = best;
    const existing = choices[0] ?? "";
    const previousStop = /[.!?…][»”")]*$/u.test(existing);
    const terminalConfirmed = previousStop || hit.consensus ||
      hit.pattern && hit.agreement && hit.topical >= 5 || hit.shared >= 2 && hit.agreement && hit.topical >= 12;
    const promote = terminalConfirmed && hit.anchored && hit.score >= 14 &&
      hit.score >= (rival?.[1].score ?? 0)+2 && (hit.shared >= 1 || hit.agreement || previousStop && hit.topical >= 5 &&
        (phrase.match(WORD) ?? []).length === (existing.match(WORD) ?? []).length);
    const list = choices.filter(s => s !== phrase);
    // При слабом подтверждении оставляем первое место и его пунктуацию прежними.
    if (!promote && (!list.length || choices[0] === phrase)) return choices;
    list.splice(promote ? 0 : 1,0,phrase);
    return list.slice(0,3);
  }
  return {rank};
})();
