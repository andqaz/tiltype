/**
 * Выбирает продолжение по употреблению словоформ в репликах одного языка.
 * Настольный Worker вызывает функцию до согласования лица и числа.
 */

/** Сопоставляет конец реплики с обученными контекстами, сохраняя пунктуацию. */
function rankSpokenContext(before, choices, records, generalIndex = {}) {
  if (!records) return choices;
  const tokens = before.slice(-180).toLowerCase().replace(/’/gu, "'")
    .match(/\p{L}+(?:['-]\p{L}+)*|[^\p{L}\p{N}_\s]/gu) || [];
  for (let size = Math.min(3, tokens.length); size > 0; size--) {
    const key = tokens.slice(-size).join(" ");
    if (!Object.hasOwn(records, key)) continue;
    const [word, count, total] = records[key];
    const head = value => value.toLowerCase().match(/^\p{L}+(?:['’-]\p{L}+)*/u)?.[0].replace(/’/gu, "'");
    const rank = choices.findIndex(value => head(value) === word);
    if (rank === 0) return choices;
    // Более длинная подтверждённая конструкция важнее отраслевой коллокации.
    if (size < 3 && choices.length) {
      const evidence = nextWordEvidence(generalIndex, tokens.slice(-3));
      if (evidence && evidence.size > size && evidence.options.some(option =>
          option.word.toLowerCase() === head(choices[0]) && option.share >= .10)) return choices;
    }
    // Для одного слова и нового кандидата требуется более сильное свидетельство.
    const confidence = count / (total + 3);
    const threshold = (size === 1 ? .60 : .42) + (rank < 0 ? .10 : 0);
    if (confidence < threshold) continue;
    return [rank >= 0 ? choices[rank] : word, ...choices.filter(value => head(value) !== word)].slice(0, 3);
  }
  // Частицы и вспомогательные слова обобщаются по окончаниям нескольких
  // разных слов. В вопросе с вопросительным словом частица обычно избыточна.
  const last = tokens.at(-1) || "";
  if (!/^[а-яәғқңөұүһі]+$/u.test(last)) return choices;
  for (let size = Math.min(5, last.length - 2); size >= 2; size--) {
    const record = records["~" + last.slice(-size)];
    if (!record) continue;
    const [word, count, total] = record;
    if (count / (total + 3) < .58) continue;
    if (/^[бпм][ае]$/u.test(word) &&
        tokens.some(token => /^(?:не|неге|неліктен|нешеде|қайда|қайдан|қашан|қандай|қалай|қанша|кім)$/u.test(token))) continue;
    const index = choices.findIndex(value => value.toLowerCase().match(/^\p{L}+/u)?.[0] === word);
    if (index === 0) return choices;
    return [index < 0 ? word : choices[index], ...choices.filter((_, i) => i !== index)].slice(0, 3);
  }
  return choices;
}
