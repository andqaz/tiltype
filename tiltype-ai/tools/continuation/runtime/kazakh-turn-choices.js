/**
 * Согласует казахский ответ с вопросом собеседника и учитывает лицо
 * подразумеваемого адресата в просьбах. Используется только после пробела.
 */

/** Разрешает конкуренцию письменного и разговорного вариантов одной позиции.
 * Достаточно частое точное сочетание защищает первый вариант от перестановки.
 */
function rankKazakhSpokenRegister(choices, neural, scores, evidence) {
  if (!scores || choices.length < 2) return choices;
  const head = text => text.toLowerCase().match(/^\p{L}+/u)?.[0];
  const first = head(choices[0]);
  if ((scores[first] ?? 0) > -10 || evidence?.size >= 2 &&
      evidence.options[0]?.word === first && evidence.options[0].share >= .45) return choices;
  const supported = new Set(neural.slice(0,2).map(head));
  const rank = choices.findIndex((choice, i) => i > 0 && supported.has(head(choice)) && scores[head(choice)] >= 12);
  if (rank < 0) return choices;
  const alternative = choices[rank];
  return [alternative, ...choices.filter((_, i) => i !== rank)];
}

/** Восстанавливает вспомогательный глагол ответа по роли адресата в вопросе.
 * Возвращает пустую строку, если смена лица или границы предложения неоднозначны.
 */
function impliedKazakhAuxiliary(terms, history) {
  if (!/п$/u.test(terms.at(-1)) || terms.length > 8) return "";
  // Именное подлежащее в ответе может сменить участника разговора.
  const modifiers = terms.slice(0,-1);
  const safe = word => /^(?:иә|жоқ|қазір|әлі|тағы|бірге|соңғы|рет|бүгін|кеше|ертең|сыртта|үйде|ас)$/u.test(word) ||
    /(?:ны|ні|ды|ді|ты|ті|да|де|та|те|нда|нде|дан|ден|тан|тен|нан|нен|мен|пен|бен|ға|ге|қа|ке|ның|нің|дың|дің|тың|тің)$/u.test(word);
  const address = /^(?:сенен|сізден|сендерден|сіздерден|саған|сізге)$/u;
  const repeatedPair = terms.slice(-2).join(" ");
  const repeatsPredicate = terms.length >= 3 && history?.toLowerCase().split(/[^\p{L}-]+/u)
    .some((word,i,all) => word === terms.at(-2) && [word,all[i+1]].join(" ") === repeatedPair);
  if (!modifiers.every((word,i) => safe(word) || address.test(word) ||
      repeatsPredicate && i === modifiers.length-1 && /^(?:істеп|етіп|жасап)$/u.test(terms.at(-1)))) return "";
  if (modifiers.some(word => address.test(word)) && /^(?:сұрап|өтініп|тілеп)$/u.test(terms.at(-1))) return "тұрмын";
  const utterance = history?.trim().toLowerCase() ?? "";
  const previous = utterance.match(/(?:^|[.!?…\n])\s*([^.!?…\n]+)\??$/u)?.[1];
  // В расшифровках интонация часто не размечена. Без вопросительного знака
  // требуем отдельное вопросительное слово или частицу.
  if (!utterance.endsWith("?") && !/(?:^|\s)(?:не|немен|нені|қайда|қай|қалай|кімді|неге|ма|ме|ба|бе|па|пе)(?:\s|$)/u.test(previous ?? "")) return "";
  const asked = previous?.match(/(?:^|\s)(жатыр|отыр|жүр|тұр)(сыңдар|сіңдер|сыздар|сіздер|сың|сің|сыз|сіз)(?:\s+(?:ма|ме|ба|бе|па|пе))?$/u);
  if (!asked) return "";
  const plural = /(?:дар|дер)$/u.test(asked[2]);
  return asked[1] + (asked[1] === "жүр" ? (plural ? "міз" : "мін") : (plural ? "мыз" : "мын"));
}

/** Возвращает подходящую личную форму при наличии признаков вопроса или ответа. */
function kazakhTurnChoices(before, history, choices) {
  const clause = before.toLowerCase().split(/[.!?…,:;\n]/u).at(-1).trim();
  const terms = clause.split(/\s+/u);
  if (terms.length < 2) return choices;
  const last = terms.at(-1);
  const head = text => text.match(/^\p{L}+/u)?.[0];
  let candidate = impliedKazakhAuxiliary(terms, history);
  // В утвердительном ответе с повторённым деепричастием сохраняется
  // составной глагол вопроса («алып кеттің бе?» → «алып кеттім»).
  if (/^иә(?:[,\s]|$)/iu.test(before.trim()) && /п$/u.test(last) &&
      terms.slice(0,-1).every(word => /^(?:иә|әлдеқашан|жаңа|кеше|бүгін|таңертең|кешке|түсте|бірге|үйде)$/u.test(word))) {
    const past = history?.trim().toLowerCase().match(/(?:^|\s)(\p{L}+п) (\p{L}+[дт]([ыі]))(?:ңіз|ңыз|ң)(дар|дер)? (?:ма|ме|ба|бе|па|пе)\??$/u);
    if (past && past[1] === last) candidate = past[2] + (past[4] ? (past[3] === "і" ? "к" : "қ") : "м");
  }
  // Ответ содержит своё подлежащее и обстоятельство способа, времени или места.
  // Берём сказуемое непосредственно из предшествующего вопроса.
  const plural = terms[0] === "біз";
  if ((plural || terms[0] === "мен") && /(?:(?:пен|бен|мен|сыз|сіз|да|де|та|те|ға|ге|қа|ке|тен|тан|ден|дан|нан|нен)$|^(?:ертең|кеше|бүгін|таңертең|кешке|жаяу)$)/u.test(last)) {
    const question = history?.trim().match(/(?:^|[.!?\n])\s*([^.!?\n]{1,200})\??$/u)?.[1]?.toLowerCase();
    const verbs = question?.split(/\s+/u).filter(word =>
      /(?:[аеий]с(?:ың|ің|ыз|із)|[дт][ыі](?:ңыз|ңіз|ң))(?:дар|дер)?$/u.test(word));
    const verb = verbs?.length === 1 ? verbs[0] : undefined;
    if (verb && /(?:^|\s)(?:қалай|қайда|қайдан|қашан|немен|кіммен|нешеде)(?:\s|$)/u.test(question)) {
      const present = verb.match(/^(.+[аеий])с(ың|ің|ыз|із)(?:дар|дер)?$/u);
      const past = verb.match(/^(.+[дт]([ыі]))(?:ңыз|ңіз|ң)(?:дар|дер)?$/u);
      if (present) {
        const front = present[2].startsWith("і");
        candidate = present[1] + (plural ? (front ? "міз" : "мыз") : (front ? "мін" : "мын"));
      } else if (past) {
        candidate = past[1] + (plural ? (past[2] === "і" ? "к" : "қ") : "м");
      }
    }
  }
  // Деепричастие перед мочь: «маған ... көрсете аласыз ба?».
  if (!candidate && terms[0] === "маған" && terms.length >= 3 && /[аей]$/u.test(last) &&
      choices.some(text => /^ал(?:амын|ады|асыз|асың)(?!\p{L})/u.test(text)) &&
      terms.slice(1,-1).every(word => /(?:ып|іп|ды|ді|ты|ті|ны|ні|дығы|ға|ге|қа|ке)$/u.test(word) || /^(?:сен|сіз)$/u.test(word))) {
    candidate = terms.includes("сіз") ? "аласыз ба?" : "аласың ба?";
  }
  // При явном вопросительном варианте сохраняем глагол модели и уточняем
  // лицо адресата. Именная группа перед вопросительным словом может быть подлежащим.
  if (!candidate && terms.at(-2) === "не" && /п$/u.test(last) &&
      terms.slice(0,-2).every(word => /(?:ға|ге|қа|ке|да|де|та|те)$/u.test(word) ||
        /^(?:бүгін|ертең|қазір|кешкі|таңғы|түскі)$/u.test(word))) {
    const verb = choices[0]?.match(/^(жатыр|отыр|жүр|тұр)\?$/u)?.[1];
    if (verb) candidate = verb + (verb === "жүр" ? "сің" : "сың") + "?";
  }
  return candidate ? [candidate, ...choices.filter(text => head(text) !== head(candidate))].slice(0,3) : choices;
}
