/**
 * Сопоставляет продолжения казахской реплики с переходами из диалогов.
 * Совпадение нескольких слов весит больше общей модели окончания глагола.
 */

/** Возвращает обновлённый список с сохранением фразы для уже известного первого слова. */
function rankConversationChoices(before, choices, transitions, strength) {
  if (!transitions || strength <= 0) return choices;
  const tail = before.toLowerCase().match(/(?:[а-яёәіңғүұқөһ]+[ \t]+){1,3}$/u)?.[0];
  if (!tail) return choices;
  const terms = tail.trim().split(/\s+/u);
  const near = terms.at(-1);
  const keys = [];
  for (let size = terms.length; size >= 1; size--) {
    keys.push([terms.slice(-size).join(" "), [0, .70, 1.05, 1.25][size]]);
  }
  for (const size of [4, 3, 2]) {
    if (near.length <= size + 1) continue;
    const suffix = "~" + near.slice(-size);
    if (terms.length >= 2) keys.push([terms.at(-2) + " " + suffix, .88]);
    keys.push([suffix, .52]);
  }
  const head = text => text?.match(/^\p{L}+/u)?.[0].toLowerCase();
  const heads = choices.map(head);
  let best, bestScore = 0;
  for (const [key, weight] of keys) {
    const record = transitions[key];
    if (typeof record !== "string") continue;
    const [total, word, count, , second] = record.split(" ");
    if (word.length < 2) continue;
    const share = Number(count) / (Number(total) + 6);
    const margin = (Number(count) - Number(second ?? 0)) / (Number(total) + 6);
    const rank = heads.indexOf(word);
    const score = Number(weight) * (.7 * share + .3 * margin) + (rank >= 0 ? .09 / (1 + rank) : 0);
    if (score > bestScore) {
      bestScore = score;
      best = rank >= 0 ? choices[rank] : word;
    }
  }
  if (!best || bestScore < .18 || head(best) === heads[0]) return choices;
  const rest = choices.filter(text => head(text) !== head(best));
  const first = bestScore * Math.min(1, strength) >= .4;
  rest.splice(first ? 0 : Math.min(1, rest.length), 0, best);
  return rest.slice(0,3);
}
