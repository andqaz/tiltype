/**
 * Ранжирует начало новой реплики по употреблению в начале высказывания.
 * Настольный Worker передаёт точный текст строки и варианты общего прогноза.
 */

/** Добавляет подтверждённое продолжение только в первые три позиции реплики. */
function rankTurnOpening(before, choices, openings, history = "") {
  if (!openings) return choices;
  const start = before.toLowerCase().replace(/’/gu, "'").split(/[.!?…\n]/u).at(-1).trimStart();
  if (!/^(?:\p{L}+(?:['-]\p{L}+)*[ \t]+){1,3}$/u.test(start)) return choices;
  const context = start.trim().split(/\s+/u).join(" ");
  const shortReply = history && openings["!" + context];
  let record = openings[context];
  if (typeof shortReply === "string") {
    const [total, , count, runner] = shortReply.split(" ");
    if (Number(count) >= 3 && Number(count) >= 2 * Number(runner) &&
        Number(count) >= .5 * Number(total)) record = shortReply;
  }
  if (typeof record !== "string") return choices;
  const [total, word, count, runner] = record.split(" ");
  const head = text => text?.toLowerCase().match(/^\p{L}+(?:['’-]\p{L}+)*/u)?.[0].replace(/’/gu,"'");
  const rank = choices.findIndex(text => head(text) === word);
  if (rank === 0) return choices;
  const confidence = (Number(count) - .5 * Number(runner)) / (Number(total) + 3);
  if (confidence < .27 || (Number(count) < 4 && record !== shortReply)) return choices;
  const candidate = rank < 0 ? word : choices[rank];
  const result = choices.filter(text => head(text) !== word);
  const first = confidence >= (record === shortReply || rank >= 0 ? .38 : .52);
  if (!first && !result.length) return choices;
  result.splice(first ? 0 : 1, 0, candidate);
  return result.slice(0,3);
}
