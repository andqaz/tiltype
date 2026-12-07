/** Экспериментальный поиск трёхсловных продолжений в WASM-декодере TilType.
 * Использует те же веса и границы BPE, сохраняет несколько путей с общим
 * началом. Запускается стендом отдельно от опубликованного плагина.
 */
function searchPhraseBeam(text) {
  const width = 6, maxSteps = 16, limit = 12;
  const lang = language(text);
  if (lang < 0) return [];
  const input = [3 + lang, ...[1, ...tokenizer.encode(text.trimEnd())].slice(-96)];
  const finished = new Map();
  let beam = [{ids: [], logp: 0}];
  for (let step = 0; step < maxSteps && beam.length; step++) {
    const next = [];
    for (const state of beam) {
      forward([...input, ...state.ids]);
      const top = [];
      let peak = -Infinity;
      for (let id = 2; id < logits.length; id++) {
        if (id > 2 && id < 6) continue;
        peak = Math.max(peak, logits[id]);
        if (!step && !first[id]) continue;
        if (top.length === width && logits[id] <= logits[top.at(-1)]) continue;
        let index = top.findIndex(other => logits[id] > logits[other]);
        if (index < 0) index = top.length;
        top.splice(index, 0, id);
        if (top.length > width) top.pop();
      }
      let mass = Math.exp(logits[2] - peak);
      for (let id = 6; id < logits.length; id++) mass += Math.exp(logits[id] - peak);
      const normalizer = peak + Math.log(mass);
      const prefix = tokenizer.decode(state.ids).trimStart();
      const terms = [...prefix.matchAll(words)];
      for (const id of top) {
        const logp = state.logp + logits[id] - normalizer;
        // Границу третьего слова подтверждает следующий токен или конец текста.
        if (terms.length >= 3 && wordBoundary[id]) {
          const phrase = prefix.slice(0, terms[2].index + terms[2][0].length);
          if (!phrase.includes("�") && !(lang === 2 ? /\p{Script=Cyrillic}/u : /[a-z]/i).test(phrase)) {
            finished.set(phrase, Math.max(finished.get(phrase) ?? -Infinity, logp));
          }
          continue;
        }
        if (id === 2 || /[.!?…\n]/u.test(tokenizer.decode([id]))) continue;
        next.push({ids: [...state.ids, id], logp});
      }
    }
    beam = next.sort((a,b) => b.logp - a.logp).slice(0, width);
  }
  return [...finished].sort((a,b) => b[1] - a[1]).slice(0, limit).map(([phrase]) => phrase);
}

/** Проверяет гипотезу: удлинять первый ответ при согласии двух поисков по первому слову. */
function rankPhraseBeam(visible, pool, prior) {
  const firstWord = value => value?.match(words)?.[0]?.toLowerCase();
  const shared = pool.find(value => firstWord(value) === firstWord(visible[0]));
  const head = prior && prior === visible[0] ? prior : shared ?? visible[0];
  return [...new Set([head, ...visible.slice(0,1), ...pool, ...visible].filter(Boolean))].slice(0,3);
}
