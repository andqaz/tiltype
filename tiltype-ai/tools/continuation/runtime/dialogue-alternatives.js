/**
 * Объединяет варианты нескольких разговорных и общих частотных таблиц.
 * До согласования Worker сохраняет целые фразы для уже сгенерированных слов.
 */

/** Возвращает до трёх разных первых слов с учётом частоты полной словоформы. */
function dialogueAlternatives(before, choices, data, language) {
  if (!data?.spokenOptions) return choices;
  const tokens = before.toLowerCase().replace(/’/gu, "'").slice(-200)
    .match(/\p{L}+(?:['-]\p{L}+)*|[^\p{L}\p{N}_\s]/gu) ?? [];
  const head = value => value?.toLowerCase().match(/^\p{L}+(?:['’-]\p{L}+)*/u)?.[0];
  const proposed = new Map();
  const collect = (index, key, weight) => {
    const record = index?.[key];
    if (typeof record !== "string") return;
    const [total, ...pairs] = record.split(" ");
    for (let i = 0; i < pairs.length; i += 2) {
      const word = pairs[i].toLowerCase();
      // Короткий вариант может быть отсеян при вставке и вытеснить полноценное слово.
      if (word.length < 2 || !writerAlphabets[language].test(word)) continue;
      const score = weight * Number(pairs[i+1]) / (Number(total) + 5);
      proposed.set(word, (proposed.get(word) ?? 0) + score);
    }
  };
  for (let size = Math.min(3, tokens.length); size >= 1; size--) {
    const key = tokens.slice(-size).join(" ");
    collect(data.spokenOptions, key, [0, .7, 1.5, 2.2][size]);
    collect(data.everydayWords, key, [0, .30, .65, 1][size]);
    collect(data.nextWords, key, [0, .18, .48, .75][size]);
  }
  if (language === "kk") {
    const last = tokens.at(-1) || "";
    // Общая основа и окончание дают разные свидетельства для редкой словоформы.
    collect(data.spokenBackoff, "=" + last, 1.30);
    if (last.length >= 5) {
      collect(data.spokenBackoff, "^" + last.slice(0,4), .70);
      collect(data.spokenBackoff, "~" + last.slice(-3), .48);
    }
    if (tokens.length >= 3) collect(data.spokenOptions, tokens.at(-3) + " * " + last, .85);
    for (let size = Math.min(5, last.length-2); size >= 3; size--) {
      const key = "~" + last.slice(-size);
      if (data.spokenOptions[key]) {
        collect(data.spokenOptions, key, .55);
        break;
      }
    }
  }
  if (!proposed.size) return choices;
  const originals = new Map();
  choices.forEach((value, rank) => {
    const word = head(value);
    if (!word || originals.has(word)) return;
    originals.set(word, value);
    proposed.set(word, (proposed.get(word) ?? 0) + [1, .12, .065][rank]);
  });
  const lead = head(choices[0]);
  const ranked = [...proposed].filter(([word, score]) => originals.has(word) || score >= .085)
    .sort((a,b) => b[1] - a[1]).map(([word]) => word);
  // Смещаем первый вариант только при согласии разговорной и общей
  // статистики для одной и той же последовательности из нескольких слов.
  const top = ranked[0];
  let confirmed = false;
  if (lead && top !== lead && tokens.length >= 2) {
    for (const size of [3, 2]) {
      if (tokens.length < size) continue;
      const key = tokens.slice(-size).join(" ");
      const supports = index => {
        const parts = index?.[key];
        if (typeof parts !== "string") return false;
        const [total, word, count] = parts.split(" ");
        return word?.toLowerCase() === top && Number(count) / (Number(total) + 4) >= .35;
      };
      if (supports(data.spokenOptions) && supports(data.nextWords)) confirmed = true;
    }
  }
  return [...new Set([confirmed ? top : lead, ...ranked].filter(Boolean))].slice(0,3)
    .map(word => originals.get(word) ?? word);
}
