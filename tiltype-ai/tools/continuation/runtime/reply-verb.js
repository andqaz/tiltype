/**
 * Восстанавливает форму сказуемого в кратком ответе на предыдущий вопрос.
 * Работает с английскими вспомогательными глаголами и русским множественным лицом.
 */

/** Переносит в ответ подтверждённый вопросом глагол с согласованием лица. */
function agreeReplyVerb(before, history, language, choices) {
  // После явно названного подлежащего и связки личное местоимение
  // в именительном падеже редко начинает сказуемое утвердительной реплики.
  if (language === "en" && choices.length > 1 &&
      /(?:^|\s)(?:the|my|your|our|their|its|his|her|these|those) [a-z]+ (?:is|are|was|were)\s+$/iu.test(before) &&
      /^(?:i|we|they|he|she)(?:[.!?,]|$)/iu.test(choices[0])) {
    const predicate = choices.findIndex(choice => !/^(?:i|we|they|he|she)(?:[.!?,]|$)/iu.test(choice));
    if (predicate > 0) choices = [choices[predicate], ...choices.filter((_, index) => index !== predicate)];
  }
  const question = history?.trim().toLowerCase().match(/(?:^|[.!?…\n])\s*([^.!?…\n]{2,180})\??$/u)?.[1];
  if (!question) return choices;
  let response;
  if (language === "en") {
    const ask = question.match(/^(can|could|will|would|should|did|do|does|have|has|are|is|were|was) (you|they|he|she|it|there)\b/u);
    // В кратком ответе указательная именная группа заменяется местоимением.
    const nominal = question.match(/^(does|has|is|was) (?:the|this|that) [a-z]+\b|^(do|have|are|were) (?:these|those) [a-z]+\b/u);
    const modalNoun = question.match(/^(can|could|will|would|should|must) (?:the|our|your|these|those|my) ([a-z]+)\s+[a-z]/u);
    const nounQuestion = question.match(/^(does|did|is|was|has|do|are|were|have) (?:your|my|our|their|the|these|those) ([a-z]+)\s+[a-z]/u);
    const auxQuestion = ask?.[1] ?? nominal?.[1] ?? nominal?.[2] ?? modalNoun?.[1] ?? nounQuestion?.[1];
    const subject = ask?.[2] ?? (nominal?.[1] ? "it" : nominal?.[2] || modalNoun && /(?:s|children|people|men|women)$/u.test(modalNoun[2]) ? "they" : "");
    const reply = before.trim().toLowerCase().match(/^(yes|no),? (i|we|they|he|she|it|there)$/u);
    const nounReply = nounQuestion && reply && (
      ["does","is","was","has"].includes(nounQuestion[1]) ? ["she","he","it"].includes(reply[2]) :
      /(?:s|children|people|men|women)$/u.test(nounQuestion[2]) && reply[2] === "they");
    if (auxQuestion && reply && (nounReply || (subject === "you" ? ["i","we"].includes(reply[2]) : subject === reply[2]))) {
      const aux = reply[2] === "i" ? ({are:"am",were:"was"}[auxQuestion] ?? auxQuestion) : auxQuestion;
      response = reply[1] === "no" ? (aux === "can" ? "cannot" : aux + " not") : aux;
    }
  } else if (language === "ru") {
    const reply = before.trim().toLowerCase();
    if (/^(?:да,? )?мы (?:[а-яё-]+ ){0,4}(?:утром|вечером|днём|ночью|завтра|сегодня|дома|вместе|пешком)$/u.test(reply) &&
        (/^(?:когда|как|где|куда|во сколько)\s/u.test(question) ||
          /^да[, ]/u.test(reply) && /^вы\s/u.test(question) && history.trimEnd().endsWith("?"))) {
      const matches = [...question.matchAll(/(?:^|\s)([а-яё]{2,}?)(ете|ёте|ите)(сь)?(?=\s|$)/gu)];
      const verb = matches.length === 1 ? matches[0] : undefined;
      if (verb) {
        const form = verb[1] + ({ете:"ем",ёте:"ём",ите:"им"}[verb[2]]) + (verb[3] ? "ся" : "");
        // Слово внутри вопроса может оказаться существительным («в магазине»).
        // Для такой позиции проверяем предполагаемую глагольную пару по словарю.
        if (question.endsWith(verb[0].trim()) || attestedReplyForm(form)) response = form;
      }
    }
  }
  if (!response) return choices;
  const first = response.split(" ")[0];
  return [response, ...choices.filter(s => s.toLowerCase().match(/^\p{L}+/u)?.[0] !== first)].slice(0,3);
}


/** Проверяет точное вхождение русской словоформы в индекс настольного Worker. */
function attestedReplyForm(form) {
  const entries = writerLexicons.ru?.entries;
  return entries && entries[writerLowerBound(entries, form)]?.word === form;
}
