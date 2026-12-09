/**
 * Сверяет продолжение с двумя опорными словами текущей или предыдущей реплики.
 * После ранжирования по таблицам диалогов Worker отдельно согласует словоформы.
 */

/** Поднимает засвидетельствованную форму при достаточно определённом контексте. */
function rankDialogueAnchors(before, history, choices, dictionary) {
  if (!history || !dictionary?.dialogueAnchors) return choices;
  const clause = before.toLowerCase().replace(/’/gu, "'").split(/[.,;:!?…\n]/u).at(-1);
  const tokens = clause.match(/\p{L}+(?:['-]\p{L}+)*/gu) ?? [];
  if (!tokens.length || !clause.trimEnd().endsWith(tokens.at(-1))) return choices;
  const prior = history.slice(-350).toLowerCase().replace(/’/gu, "'").match(/\p{L}+(?:['-]\p{L}+)*/gu) ?? [];
  const last = tokens.at(-1);
  const keys = [];
  if (tokens.length >= 3) keys.push(["=" + tokens.slice(-3).join(" "), 1.15]);
  for (let distance = 2; distance < Math.min(6, tokens.length); distance++) {
    const anchor = tokens.at(-distance-1);
    if (anchor.length >= 3) keys.push([distance + "/" + anchor + "/" + last, .90]);
  }
  const recent = [...new Set(prior.slice(-10).filter(word => word.length >= 4))].slice(-3);
  for (const anchor of recent) keys.push(["?/" + anchor + "/" + last, .75]);
  const head = text => text?.toLowerCase().match(/^\p{L}+(?:['’-]\p{L}+)*/u)?.[0];
  const scores = new Map();
  for (const [key, weight] of keys) {
    const record = dictionary.dialogueAnchors[key];
    if (typeof record !== "string") continue;
    const [word, hits, total] = record.split(" ");
    const score = Number(weight) * Number(hits) / (Number(total) + 4);
    // Вложенные сочетания часто взяты из одного предложения.
    scores.set(word, Math.max(scores.get(word) ?? 0, score));
  }
  // Оцениваем также смежные слова по полному разговорному корпусу.
  // Частый сам по себе предлог не должен вытеснять устойчивое сочетание.
  for (let size = Math.min(2,tokens.length); size >= 1; size--) {
    const key = tokens.slice(-size).join(" ");
    const record = dictionary.clauseLeaders?.[key];
    if (typeof record !== "string") continue;
    const [word, count, total, runner] = record.split(" ");
    if (word.length < 2) continue;
    const share = (Number(count) - .3 * Number(runner)) / (Number(total) + 4);
    const score = share * (size === 2 ? 1.35 : .92);
    scores.set(word, Math.max(scores.get(word) ?? 0, score));
  }
  const [best, next] = [...scores].sort((a,b) => b[1] - a[1]);
  if (!best || best[0] === head(choices[0])) return choices;
  const rank = choices.findIndex(choice => head(choice) === best[0]);
  const threshold = rank >= 0 ? .43 : .55;
  if (best[1] < threshold || best[1] - (next?.[1] ?? 0) < .10) return choices;
  const general = nextWordEvidence(dictionary.nextWords ?? {}, tokens);
  if (general?.size >= 2 && general.options[0]?.word.toLowerCase() === head(choices[0])
      && general.options[0].share >= best[1]) return choices;
  const candidate = rank >= 0 ? choices[rank] : best[0];
  return [candidate, ...choices.filter(choice => head(choice) !== best[0])].slice(0,3);
}
