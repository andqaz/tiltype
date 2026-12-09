/**
 * Уточняет первый ответ Transformer по частотам следующих слов в обучающем корпусе.
 * Приоритет получают более длинные совпадения и варианты, поддержанные обоими источниками.
 */

/** Читает компактную запись и сглаживает редкие наблюдения четырьмя дополнительными исходами. */
function nextWordEvidence(index, terms) {
  for (let size = Math.min(3, terms.length); size >= 1; size--) {
    const record = index[terms.slice(-size).join(" ")];
    if (typeof record !== "string") continue;
    const [total, ...pairs] = record.split(" ");
    const options = [];
    for (let i = 0; i < pairs.length; i += 2) {
      options.push({word:pairs[i], share:Number(pairs[i+1]) / (Number(total) + 4)});
    }
    return {size, options};
  }
}

/** Ищет устойчивую пару в начале фразы; при разногласии источников воздерживается. */
function openingNextWord(index, term, legacy, confirm) {
  const record = index?.[term];
  if (typeof record !== "string") return [];
  const [total, word, count, , second] = record.split(" ");
  if (!word || word.length < 2) return [];
  const n = Number(count), share = n / Number(total);
  const same = legacy[0]?.[0] === word.toLowerCase();
  const independentLead = same && Number(legacy[0][1]) >= 2 * Number(legacy[1]?.[1] ?? 1);
  if (n >= 12 && (share >= .86 || independentLead && share >= .32 && n >= 2 * Number(second ?? 0))) {
    return [word];
  }
  // У коротких служебных слов обычно нет записи в прежнем словаре.
  // Для редкой пары требуется независимое совпадение с первым словом Transformer.
  if (n >= 4 && share === 1 && !legacy.length &&
      confirm()?.match(/^\p{L}+/u)?.[0].toLowerCase() === word.toLowerCase()) return [word];
  return [];
}

/** Возвращает до трёх вариантов, сохраняя подтверждённую фразу модели целиком. */
function blendNextWords(before, generated, index, verifyRank = undefined) {
  if (!index) return generated;
  const tail = before.toLowerCase().match(/(?:\p{L}+[ \t]+){1,3}$/u)?.[0];
  if (!tail) return generated;
  const terms = tail.trim().split(/\s+/u);
  const evidence = nextWordEvidence(index, terms);
  if (!evidence) return generated;
  const {size, options} = evidence;
  const head = text => text?.match(/^\p{L}+(?:[-’']\p{L}+)*/u)?.[0]?.toLowerCase();
  const generatedHeads = generated.map(head);
  const proposals = [];
  const gates = [0,.33,.14,.12];
  for (const {word,share} of options) {
    if (share < (size === 1 ? .12 : .06)) continue;
    const key = word.toLowerCase();
    const visibleRank = generatedHeads.indexOf(key);
    let neuralRank = visibleRank;
    // Широкий поиск может вытеснить корпусного лидера из короткого списка.
    // Проверяем слово напрямую лишь вблизи границы смены первой подсказки.
    if (verifyRank && visibleRank < 0 && word === options[0].word &&
        share >= gates[size] - .12 && share < gates[size]) neuralRank = verifyRank(key);
    let text = visibleRank >= 0 ? generated[visibleRank] : word;
    // Одну букву Tab не экономит. Дополняем её только при устойчивом продолжении.
    if (text.length === 1) {
      const next = nextWordEvidence(index, [...terms, key]);
      if (!next || next.size < 2 || next.options[0].share < .4) continue;
      text += " " + next.options[0].word;
    }
    proposals.push({text, score:share + (neuralRank >= 0 ? .12 / (1 + neuralRank) : 0)});
  }
  if (!proposals.length) return generated;
  proposals.sort((a,b) => b.score - a.score);
  const corpusFirst = proposals[0].score >= gates[size];
  const order = corpusFirst
    ? [proposals[0].text, generated[0], ...proposals.slice(1).map(option => option.text), ...generated]
    : [generated[0], proposals[0].text, ...generated.slice(1), ...proposals.slice(1).map(option => option.text)];
  const seen = new Set();
  return order.filter(text => {
    const word = head(text);
    if (!word || seen.has(word)) return false;
    seen.add(word);
    return true;
  }).slice(0,3);
}
