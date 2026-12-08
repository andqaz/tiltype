/**
 * Загружает малый казахский адаптер в WASM и оценивает разговорный стиль.
 * Для определения регистра нужны только слова текущей фразы перед пробелом.
 */
let conversationProfile, conversationStrength = 0;

/** Проверяет размер матриц до копирования в зарезервированную память декодера. */
function loadConversationAdapter(profile) {
  conversationProfile = undefined;
  if (!profile) return;
  if (!engine.dialogue_count || profile.weights.length !== engine.dialogue_count() ||
      !profile.weights.every(Number.isFinite)) throw Error("Invalid dialogue adapter");
  new Float32Array(engine.memory.buffer, engine.dialogue_address(), profile.weights.length).set(profile.weights);
  conversationProfile = {features:profile.features, gain:profile.gain};
}

/** Вычисляет ограниченный вес поправки; короткое приветствие сохраняет прежний прогноз. */
function conversationGain(before, profile) {
  if (!profile) return 0;
  const clause = before.toLowerCase().split(/[.!?…\n]/u).at(-1);
  const words = (clause.match(/\p{L}+/gu) ?? []).slice(-8);
  if (words.length < 2) return 0;
  const features = new Set(words);
  for (const word of words) if (word.length >= 4) features.add("~" + word.slice(-3));
  let score = 0;
  for (const feature of features) {
    if (Object.hasOwn(profile.features, feature)) score += profile.features[feature];
  }
  return profile.gain * Math.min(1, Math.max(0, (score / Math.sqrt(words.length) + .4) / 1.7));
}
