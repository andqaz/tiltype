/**
 * Согласует вспомогательный глагол казахского длительного настоящего времени
 * с явным подлежащим. Worker вызывает функцию после выбора продолжений.
 */

/** Возвращает варианты с согласованным лицом, сохраняя порядок и пунктуацию. */
function agreeKazakhProgressive(before, choices) {
  const clause = before.toLowerCase().split(/[.!?…,:;—\n]/u).at(-1).trim();
  const terms = clause.split(/\s+/u);
  const subject = terms[0];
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
