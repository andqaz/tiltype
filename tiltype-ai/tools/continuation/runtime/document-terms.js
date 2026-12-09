/**
 * Восстанавливает повторяющиеся термины в текущем документе. Русское
 * существительное согласуется с определением у курсора. При нескольких
 * трактовках исходное ранжирование Worker сохраняется.
 */

/** Выбирает термин из уже введённых строк и возвращает подходящую словоформу. */
function repeatedDocumentTerm(before, history, dictionary, language) {
  const tokenize = text => text.toLowerCase().match(/\p{L}+(?:['’-]\p{L}+)*/gu) ?? [];
  const segments = before.split(/[.!?;:\n]/u);
  const local = tokenize(segments.pop());
  const last = local.at(-1);
  if (!last || last.length < 4 || local.length < 2) return "";
  const previous = ((history || "").slice(-2400)+" "+segments.join(". ")).trim();
  if (!previous) return "";
  const model = dictionary.business;
  const signals = [...local,...tokenize(previous.slice(-500))];
  if (!signals.some(w => model.signals?.includes(w.slice(0,5)) || Object.hasOwn(model.office?.labels ?? {},w.slice(0,4)))) return "";
  const grammar = dictionary.grammar;
  const adjective = language === "ru" && grammar?.[last]?.[1] === 1;
  const same = w => adjective ? grammar[w]?.[0] === grammar[last][0] : w === last;
  const functionWord = language === "en" && /^(?:after|before|from|when|where|with|under|over|into|that|which|upon|between|through|these|those|this|such|than|shall|will|must|have|been|being|each|their)$/u.test(last);
  const matches = new Set();
  for (const segment of previous.split(/[.!?…,;:\n()[\]/]/u)) {
    const prior = tokenize(segment);
    for (let i = 0; i < prior.length-1; i++) {
      if (!same(prior[i])) continue;
      const target = prior[i+1];
      if (adjective) {
        if (grammar[target]?.[1] === 0) matches.add(grammar[target][0]);
      } else if (target.length >= 4 && (i > 0 && prior[i-1] === local.at(-2) ||
          !functionWord && typeof model.official?.[last] === "string" && model.official[last].split(" ").some((w,j)=>j%2 === 1 && w === target) ||
          model.terms?.[last]?.includes(target))) matches.add(target);
    }
  }
  if (matches.size !== 1) return "";
  const [term] = matches;
  if (!adjective) return term;
  const codes = grammar[last][2];
  const governor = local.at(-2);
  const genitive = /^(?:копия|скан|оригинал|номер|регистрация|подписание|прекращение|редакция|исполнение|подготовка|утверждение|реквизит|срок|проект)$/u.test(grammar[governor]?.[0] ?? governor);
  const cases = genitive ? "1" : governedCases[governor];
  const forms = russianNounForms(grammar,term).filter(w =>
    grammar[w][2].some(code => codes.includes(code) && (!cases || cases.includes(code[0]))));
  return forms.length === 1 ? forms[0] : "";
}
