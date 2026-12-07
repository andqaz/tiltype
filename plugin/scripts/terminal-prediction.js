/**
 * Сравнивает полные корпусные окончания с кандидатами локального движка.
 * Объединяет предсказанный текст с обученным переходом и учитывает вероятность
 * встретить знак после последних слов введённого текста и самой подсказки.
 */
"use strict";

const tiltypeTerminalPrediction = (() => {
  const WORD = /\p{L}+(?:[-’']\p{L}+)*/gu;
  const STOP = /[.!?…][»”")]*$/u;

  /**
   * Возвращает строку лучшего подтверждённого окончания либо исходный список.
   * @param {string[]} choices @param {string} before @param {NeuralModel} model
   * @param {(text:string)=>boolean} accepts @returns {string[]}
   */
  function rank(choices, before, model, accepts) {
    if (!choices.length || STOP.test(choices[0]) || choices[1] === choices[0] + "." ||
        (before.match(WORD)?.length ?? 0) < 3) return choices;
    const first = choices[0]?.toLowerCase() ?? "";
    let best = "";
    let score = 0;
    // Пустая основа ищет окончание непосредственно из текста до курсора.
    const bases = ["", choices[0]];
    for (const base of bases) {
      if (STOP.test(base) || base.length > 90) continue;
      const words = (before + base).trimEnd().toLowerCase()
        .match(/(?:\p{L}+(?:[-’']\p{L}+)* +){0,2}\p{L}+(?:[-’']\p{L}+)*$/u)?.[0].split(/ +/u);
      if (!words) continue;
      for (let kind = 0; kind <= 3; kind++) {
        if (!kind && (base.match(WORD)?.length ?? 0) < 2) continue;
        if (kind === 1 && !base) continue;
        for (let width = words.length; width >= 1; width--) {
          const record = model.phraseEvidence(":terminal:" + kind + ":" + words.slice(-width).join(" "));
          if (!record) continue;
          const [percent, tail] = record.split("|");
          // Для точки требуем, чтобы обученный переход захватывал хотя бы
          // одно слово, которое ввёл автор, помимо самой подсказки.
          if (tail.endsWith(".") && width <= (base.match(WORD)?.length ?? 0)) break;
          const candidate = base + (kind && base ? " " : "") + tail;
          if (!accepts(candidate)) break;
          if (first && !base && !candidate.toLowerCase().startsWith(first + " ")) break;
          const threshold = !kind ? 50 : base ? 13 : 28;
          const confidence = Number(percent) * (width === 1 ? 0.7 : 1);
          if (confidence >= threshold && confidence / threshold > score) {
            score = confidence / threshold;
            // При слабом переходе короткую лексическую подсказку ещё можно
            // принять и продолжить набор внутри того же предложения.
            best = candidate.endsWith(".") && (candidate.match(WORD)?.length ?? 0) < 3 &&
              confidence < 50 ? candidate.slice(0,-1) : candidate;
          }
          break;
        }
      }
    }
    return best ? [best, ...choices.filter(s => s.toLowerCase() !== best.toLowerCase())].slice(0, 3) : choices;
  }

  return { rank };
})();
