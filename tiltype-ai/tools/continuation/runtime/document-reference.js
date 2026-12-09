/**
 * Восстанавливает название документа при внутренней ссылке на него.
 * Работает после выбора тематических кандидатов и использует русские
 * словарные парадигмы Worker, сохраняя ограничения рода и падежа.
 */

/** Поднимает форму документа, если ссылка и её референт однозначны. */
function rankDocumentReference(before, history, choices, dictionary) {
  const forms = dictionary?.grammar;
  if (!forms) return choices;
  const tail=before.toLowerCase().match(/(?:^|\s)([а-яё-]+) (настоящ(?:его|ему|ей|им|ем|ую))\s+$/u);
  if (!tail || tail[1] === "до") return choices;
  // «К настоящему моменту» — временной оборот. Ссылка на документ
  // требует слова, которое связывает с ним приложение или изменение.
  if (tail[1] === "к" && tail[2] === "настоящему" &&
      !/(?:приложени|поправк|изменени|дополнени|относит|прилага)/u.test(before.slice(0,tail.index).toLowerCase())) return choices;
  const cases = {"настоящего":"1","настоящему":"2","настоящим":"4","настоящем":"5","настоящую":"3"};
  const governors = {в:"5",к:"2",по:"2",согласно:"2",рамках:"1",основании:"1",условиями:"1",исполнение:"1",приложении:"5",положения:"1",условия:"1",подписания:"1"};
  const grammaticalCase = cases[tail[2]] ?? governors[tail[1]];
  if (!grammaticalCase) return choices;
  const documents = new Set(["договор","соглашение","контракт","приказ","положение","регламент","инструкция","акт","протокол","устав","доверенность","спецификация","заявка","оферта"]);
  const context = ((history || "").slice(-400)+" "+before.slice(0,tail.index)).toLowerCase();
  const candidates=new Set();
  for (const token of context.match(/[а-яё-]+/gu) ?? []) {
    const lemma=forms[token]?.[0];
    if (!documents.has(lemma)) continue;
    const possible = forms[tail[2]]?.[2] ?? [];
    for (const word of russianNounForms(forms,lemma)) {
      if (forms[word][2].some(code=>code[0]===grammaticalCase && possible.includes(code) && code[1]!=="p")) candidates.add(word);
    }
  }
  if (candidates.size!==1) return choices;
  const word=[...candidates][0];
  return [word,...choices.filter(item=>item.toLowerCase().match(/^[а-яё-]+/u)?.[0]!==word)].slice(0,3);
}
