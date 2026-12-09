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
