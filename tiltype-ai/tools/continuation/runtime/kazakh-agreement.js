/**
 * Согласует вспомогательный глагол казахского длительного настоящего времени
 * с явным подлежащим. Worker вызывает функцию после выбора продолжений.
 */

/** Возвращает варианты с согласованным лицом, сохраняя порядок и пунктуацию. */
function agreeKazakhProgressive(before, choices) {
  const clause = before.toLowerCase().split(/[.!?…,:;—\n]/u).at(-1).trim();
  const terms = clause.split(/\s+/u);
  // Собирательное числительное с окончанием принадлежности может
  // выступать подлежащим («үшеуміз» требует первого лица множественного числа).
  const collective = /^(?:(?:екеу|үшеу|төртеу|бесеу|жетеу)(?:міз|іміз)|алтау(?:мыз|ымыз))$/u.test(terms[0]);
  const subject = collective ? "біз" : terms[0];
  const endings = {
    "мен":["мын","мін"], "біз":["мыз","міз"], "сен":["сың","сің"],
    "сіз":["сыз","сіз"], "сендер":["сыңдар","сіңдер"], "сіздер":["сыздар","сіздер"],
  };
  if (!Object.hasOwn(endings, subject) || terms.length < 2 || terms.length > 8 ||
      !/\p{L}п$/u.test(terms.at(-1))) return choices;
  // В сложном предложении у деепричастия может быть другое подлежащее.
  if (terms.slice(1,-1).some(word => /^(?:мен|сен|сіз|біз|ол|олар|кім|және|сендер|сіздер)$|(?:ғанда|генде|қанда|кенде)$/u.test(word))) return choices;
  const seen = new Set();
  const result = [];
  for (const choice of choices) {
    const form = choice.replace(/^(жатыр|отыр|тұр|жүр)(?:мын|мін|мыз|міз|сыңдар|сіңдер|сыздар|сіздер|сың|сің|сыз|сіз)?(?![\p{L}\p{M}-])(?: (ма|ме|ба|бе|па|пе)(?![\p{L}\p{M}-]))?/u,
      (_, stem, particle) => {
        const front = stem === "жүр";
        const verb = stem + endings[subject][Number(front)];
        if (!particle) return verb;
        const consonant = verb.endsWith("р") ? "м" : "б";
        return verb + " " + consonant + (front ? "е" : "а");
      });
    const first = form.match(/^\p{L}+/u)?.[0] ?? form;
    if (!seen.has(first)) result.push(form);
    seen.add(first);
  }
  return result;
}

/** Согласует засвидетельствованный глагол настоящего времени с явным местоимением. */
function agreeKazakhFinite(before, choices, entries) {
  const clause = before.toLowerCase().split(/[.!?…,:;—\n]/u).at(-1).trim();
  const subject = /^(?:ал )?(мен|біз|сен|сіз|ол|олар) (.+)$/u.exec(clause);
  // В речевой формуле говорящий может назвать своё действие через
  // причастие с притяжательным окончанием, опустив отдельное местоимение.
  if (!subject && /(?:^| )[а-яәғқңөұүһі]+(?:ғаныма|геніме|қаныма|кеніме|ғаным|генім|қаным|кенім)(?: үшін)?(?: сізден| сенен| сізге| саған)? (?:кешірім|алғыс|рахмет|рақмет|ризашылық)$/u.test(clause)) {
    const acts = {кешірім:["сұрайды", "сұраймын"], алғыс:["айтады", "айтамын"],
      рахмет:["айтады", "айтамын"], рақмет:["айтады", "айтамын"], ризашылық:["білдіреді", "білдіремін"]};
    const [verb, personal] = acts[clause.split(" ").at(-1)];
    return [...new Set(choices.map(choice => choice.match(/^\p{L}+/u)?.[0] === verb ? personal : choice))];
  }
  if (!subject || !entries) return choices;
  // Вложенные предложения и именные подлежащие требуют отдельного разбора.
  const terms = subject[2].split(/\s+/u);
  if (terms.length > 5 || !terms.every((word, index) =>
    /^(?:не|неге|енді|бүгін|ертең|тағы|әрдайым|қазір|қалай|тым|тек|осы|бірге|жай|қайда)$/u.test(word) ||
    index < terms.length - 1 && /(?:қы|кі|ғы|гі)$/u.test(word) ||
    /(?:мен|пен|бен|дан|ден|тан|тен|нан|нен|ға|ге|қа|ке|ты|ті|ды|ді|ны|ні)$/u.test(word))) return choices;
  const endings = {мен:["мын","мін"], біз:["мыз","міз"], сен:["сың","сің"],
    сіз:["сыз","сіз"], ол:["ды","ді"], олар:["ды","ді"]};
  const forms = choices.map(choice => {
    const match = /^(жатыр|отыр|тұр|жүр|[а-яәғқңөұүһі]+[аеий])(мын|мін|мыз|міз|сың|сің|сыз|сіз|ды|ді)(?![\p{L}-])/u.exec(choice);
    if (!match) return choice;
    const front = /[і]/u.test(match[2]);
    const auxiliary = /^(?:жатыр|отыр|тұр|жүр)$/u.test(match[1]);
    const third = subject[1] === "ол" || subject[1] === "олар";
    const form = match[1] + (auxiliary && third ? "" : endings[subject[1]][Number(front)]);
    if (form === match[0] || entries[writerLowerBound(entries, form)]?.word !== form) return choice;
    // Остаток сгенерированной фразы мог тоже зависеть от прежнего лица.
    return form;
  });
  return [...new Set(forms)];
}
