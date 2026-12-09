/**
 * Выбирает продолжение по независимому корпусу повседневных фраз.
 * Worker сочетает точные словоформы, соседние слова и одно пропущенное слово.
 */

/** Возвращает до трёх вариантов, отдавая приоритет подтверждённому длинному контексту. */
function blendEverydayWords(before, choices, index, generalIndex = undefined, contextsIndex = undefined) {
  if (!index) return choices;
  const tail = before.toLowerCase().replace(/’/gu, "'").match(/(?:\p{L}+(?:['-]\p{L}+)*[ \t]+){2,3}$/u);
  if (!tail) return choices;
  const terms = tail[0].trim().split(/\s+/u);
  const head = text => text?.toLowerCase().match(/^\p{L}+(?:[’'-]\p{L}+)*/u)?.[0].replace(/’/gu, "'");
  const heads = choices.map(head);
  const evidence = new Map();
  const longestExact = new Map();
  // Отдельное содержательное слово даёт слабую подсказку; два совпавших
  // контекста могут поддержать её даже при вставленном определении.
  /** @type {[string, number][]} */
  const contexts = [[terms.slice(-2).join(" "), 0.85]];
  const last = terms.at(-1);
  if (last.length >= 4) contexts.push([last, .73]);
  if (terms.length === 3) {
    contexts.push([terms[0] + " * " + terms[2], 0.65], [terms[0] + " " + terms[1] + " *", .7], [terms.join(" "), 1.2]);
  }
  for (const [context, weight] of contexts) {
    const entry = index[context];
    if (typeof entry !== "string") continue;
    const [total, word, count, , runnerUp] = entry.split(" ");
    if (word.length < 2) continue;
    const n = Number(count);
    const score = weight * (n - .35 * Number(runnerUp ?? 0)) / (Number(total) + 5);
    if (!context.includes("*")) longestExact.set(word, Math.max(longestExact.get(word) ?? 0, context.split(" ").length));
    const previous = evidence.get(word) ?? 0;
    evidence.set(word, Math.max(previous, score) + .25 * Math.min(previous, score));
  }
  const lexical = contextsIndex?.[last];
  if (typeof lexical === "string") {
    const [first, second] = lexical.split(" ", 2).map(pair => pair.split(":"));
    const observed = index[last]?.split(" ");
    if (observed && Number(observed[2]) >= .5 * Number(observed[0]) && first[0] === observed[1] && Number(first[1]) >= 8 &&
        Number(first[1]) >= 3 * Number(second?.[1] ?? 1) && evidence.has(first[0])) {
      evidence.set(first[0], evidence.get(first[0]) + .15);
    }
  }
  let best, bestScore = 0;
  for (const [word, score] of evidence) {
    const strength = score + (heads.includes(word) ? .09 : 0);
    if (strength > bestScore) {
      best = word;
      bestScore = strength;
    }
  }
  if (!best || bestScore < .23 || heads[0] === best) return choices;
  const rank = heads.indexOf(best);
  const rest = choices.filter(text => head(text) !== best);
  // Если более длинное общее сочетание уже уверенно подтверждает первый
  // вариант, одиночное слово из бытовой речи получает лишь второе место.
  const general = generalIndex && nextWordEvidence(generalIndex, terms);
  const leader = general?.options[0];
  const keepFirst = general?.size >= 2 && leader?.word.toLowerCase() === heads[0] &&
    leader.share >= .55 && leader.share > bestScore &&
    (general.size > (longestExact.get(best) ?? 0) || leader.share >= .80);
  rest.splice(bestScore >= .40 && !keepFirst ? 0 : Math.min(1, rest.length), 0, rank < 0 ? best : choices[rank]);
  return rest.slice(0,3);
}
