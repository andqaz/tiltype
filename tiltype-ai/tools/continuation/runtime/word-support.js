/**
 * Проверяет, способен ли декодер завершить конкретную корпусную словоформу.
 * Ранжирование вызывает проверку только для спорного лидера после пробела.
 */

/** Возвращает позицию начального токена, если модель сама выбирает всё окончание. */
function supportedWordRank(text, languageCode, word) {
  const ids = tokenizer.encode(" " + word);
  if (!ids.length || ids.length > 6 || !first[ids[0]]) return -1;
  const prefix = [1, ...tokenizer.encode(text.trimEnd())];
  const input = reserveContext ? prefix.slice(-96) : prefix.slice(-120);
  const lang = writerLanguages.indexOf(languageCode);
  if (lang < 0) return -1;
  forward([3 + lang, ...input]);
  let rank = 0;
  for (let i = 0; i < logits.length; i++) {
    if (first[i] && (logits[i] > logits[ids[0]] || logits[i] === logits[ids[0]] && i < ids[0])) rank++;
    if (rank >= 3) return -1;
  }
  for (let depth = 1; depth <= ids.length; depth++) {
    input.push(ids[depth - 1]);
    forward([3 + lang, ...input.slice(-127)]);
    let best = 2;
    for (let i = 6; i < logits.length; i++) if (logits[i] > logits[best]) best = i;
    if (depth === ids.length) return wordBoundary[best] ? rank : -1;
    if (best !== ids[depth]) return -1;
  }
  return -1;
}
