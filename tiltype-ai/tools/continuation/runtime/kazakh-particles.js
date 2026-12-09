/**
 * Проверяет начальную вопросительную частицу в казахских подсказках.
 * Вызывается после выбора словоформ и согласования сказуемого.
 */

/** Уточняет вариант частицы по последнему звуку и гармонии гласных. */
function kazakhQuestionParticles(before, choices) {
  if (!choices.some(choice => /^[бмп][ае](?![\p{L}-])/u.test(choice))) return choices;
  const clause = before.trimEnd().toLowerCase().split(/[.,;:!?…\n]/u).at(-1);
  const terms = clause.match(/[а-яәғқңөұүһі]+/gu) ?? [];
  const last = terms.at(-1);
  if (!last || !clause.trimEnd().endsWith(last)) return choices;
  const vowel = last.match(/[аәеёиіоуөұүыэюя]/gu)?.at(-1);
  if (!vowel || !/[аәеіоөұүы]/u.test(vowel)) return choices;
  const final = last.slice(-1);
  const initial = /[қкпфстшщхһчц]/u.test(final) ? "п" :
    /[жзмнңбвгғд]/u.test(final) ? "б" : /[аәеіоөұүыуйрл]/u.test(final) ? "м" : "";
  if (!initial) return choices;
  const form = initial + (/[әеіөү]/u.test(vowel) ? "е" : "а");
  const questionWord = !terms.some(term => /^(?:екенін|екені|екеніне|деп|деген)$/u.test(term)) && terms.some(term => /^(?:кім|кімге|кімді|не|нені|неге|неліктен|қалай|қашан|қайда|қайдан|қандай|қанша|неше)$/u.test(term));
  const ordinary = [], questions = [];
  const seen = new Set();
  for (const choice of choices) {
    const particle = /^[бмп][ае](?![\p{L}-])/u.exec(choice);
    const text = particle ? form + choice.slice(particle[0].length) : choice;
    const word = text.toLowerCase().match(/^\p{L}+/u)?.[0];
    if (seen.has(word)) continue;
    seen.add(word);
    // Независимый вопрос с вопросительным словом обходится без второй частицы.
    (particle && questionWord ? questions : ordinary).push(text);
  }
  return ordinary.length ? ordinary.concat(questions) : questions;
}
