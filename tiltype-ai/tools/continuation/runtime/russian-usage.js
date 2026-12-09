/**
 * Сверяет русские продолжения с независимыми предложениями Tatoeba.
 * Учитывает различие между ответом на вопрос и благодарностью без контекста.
 */

/** Переставляет подтверждённую словоформу и отсекает ненадёжный хвост нейронной фразы. */
function checkRussianUsage(before, choices, usage) {
  if (!usage || !choices.length) return choices;
  const clause = before.toLowerCase().match(/(?:[а-яё]+[ \t]+){1,2}$/u)?.[0].trim() ?? "";
  const longer = before.toLowerCase().match(/(?:[а-яё]+[ \t]+){3}$/u)?.[0].trim();
  const record = usage[longer] ?? usage[clause];
  const clean = [];
  for (const choice of choices) {
    let end = choice.length;
    const context = before.slice(-100) + choice;
    const offset = context.length - choice.length;
    for (const token of choice.matchAll(/[а-яё]+/giu)) {
      const previous = context.slice(0, offset + token.index).toLowerCase();
      const key = previous.match(/([а-яё]+)[ \t]+([а-яё]+)[ \t]+$/u);
      if (key && usage[key[1] + " " + key[2]]?.outliers.includes(token[0].toLowerCase())) {
        end = token.index;
        break;
      }
      // Если модель повторила только что завершённую пару («в виду в виду»),
      // Tab должен вставить лишь первое завершение этой пары.
      if (key && key[1] !== key[2] && choice.slice(token.index).toLowerCase().startsWith(key[1] + " " + key[2]) &&
          !/^[а-яё]/iu.test(choice.slice(token.index + key[1].length + 1 + key[2].length))) {
        end = token.index;
        break;
      }
    }
    const text = choice.slice(0, end).trimEnd();
    if (text) clean.push(text);
  }
  // У вопроса «как дела?» есть адресат. Ответу подходит «за вопрос»,
  // даже если в корпусе на этом месте чаще благодарят за информацию.
  const reply = clause === "спасибо за" && /(?:как (?:у (?:тебя|вас) )?дела\s*\?|(?:хорошо|отлично|нормально|неплохо)[,!]?\s+спасибо за\s*$)/iu.test(before.slice(-140));
  if (reply) return ["вопрос", "то, что спросили", ...clean.filter(v => !/^(?:вопрос|то)(?:\s|[.!?,]|$)/iu.test(v))].slice(0,3);
  if (record?.strong && record.first.length > 1) {
    const found = clean.findIndex(text => text.toLowerCase().match(/^[а-яё]+/u)?.[0] === record.first);
    if (found > 0) clean.unshift(...clean.splice(found,1));
    if (found < 0 && longer && usage[longer]) clean.unshift(record.first);
  }
  return clean.slice(0,3);
}
