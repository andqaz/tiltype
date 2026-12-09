/**
 * Выбирает действие по участникам деловой фразы и форме дополнения.
 * Дополняет корпусную модель, когда между смысловыми опорами стоят уточнения.
 */

/** Возвращает продолжение для однозначной деловой конструкции или пустую строку. */
function documentAction(before, history, language, dictionary) {
  const clause = before.toLowerCase().split(/[.!?;:\n]/u).at(-1).trim();
  const earlier = (history || "").toLowerCase();
  if (language === "ru") {
    // Определения могут разделять управляющее существительное и термин.
    // Используем падежную таблицу, только если остаётся одна словоформа.
    const words = clause.match(/[а-яё-]+/gu) ?? [];
    const terms = dictionary.business.inflected?.[words.at(-1)];
    if (terms) {
      let index = words.length - 2;
      while (index >= 0 && dictionary.grammar?.[words[index]]?.[1] === 1) index--;
      const governor = words[index];
      const lemma = dictionary.grammar?.[governor]?.[0];
      const genitive = /^(?:копия|выписка|проект|утверждение|подписание|регистрация|оформление|составление|исполнение|получение|выдача|проверка|условие|срок|реквизит|номер|архив|журнал|реестр)$/u.test(lemma);
      const code = genitive ? "1" : governedCases[governor];
      const forms = terms[code];
      if (forms?.length === 1) return forms[0];
    }
    // Мероприятие из предыдущей реплики после «начала / окончания» ставится в родительном.
    if (/(?:начала|окончания|проведения|переноса|итогам)$/u.test(clause)) {
      const forms = dictionary.grammar;
      const events = new Set(["совещание","собрание","встреча","заседание","конференция","переговоры","проверка","семинар"]);
      const mentions = new Set((earlier.match(/[а-яё]+/gu) ?? []).map(w => forms?.[w]?.[0]).filter(w => events.has(w)));
      if (mentions.size === 1) {
        const lemma = [...mentions][0];
        const target = russianNounForms(forms,lemma).filter(w => forms[w][2].some(c => c === "1p" && lemma === "переговоры" || c.startsWith("1") && c[1] !== "p" && lemma !== "переговоры"));
        if (target.length === 1) return target[0];
      }
    }
    if (/(?:вступает|вступают) в силу/u.test(clause) &&
        /(?:со дня|с даты|с момента) (?:его|её|ее|их)$/u.test(clause)) return "подписания";
    if (/(?:изменени|смен)[а-яё]*\s+(?:наших |своих |ваших )?банковских$/u.test(clause)) return "реквизитов";
    if (/(?:спасибо|благодар[а-яё]*)\s+(?:(?:вам|вас)\s+)?за (?:оперативный|подробный|быстрый|исчерпывающий)$/u.test(clause)) return "ответ";
    if (/(?:повестк|решени|протокол|созыв|проведени)[а-яё]*\s+(?:(?:внеочередного|очередного|годового)\s+)?общего$/u.test(clause)) return "собрания";
    if (/(?:направ|отправ|переда|передай|передат|перешл|высл)[а-яё]*\s+(?:[а-яё-]+\s+){0,4}(?:директору|руководителю|юристу|начальнику)\s+на$/u.test(clause)) return "согласование";
    if (/(?:просрочк|нарушени|задержк)[а-яё]*\s/u.test(clause) && /(?:уплачивает|уплачивают|выплачивает|выплачивают)$/u.test(clause)) return "неустойку";
    if (/(?:подтвердить|подтвердите|подтверждаем|подтверждаю)\s+(?:его|её|ее|их)$/u.test(clause) &&
        /(?:письм|вложени|документ|экземпляр|копи|материал|отч[её]т)/u.test(earlier+" "+clause)) return "получение";
  }
  if (language === "kk") {
    // В утвердительном ответе на вопрос о завершённом действии меняется лицо.
    // Требуем короткую реплику без нового подлежащего и явное прошедшее время.
    if (/^(?:иә[, ]+|мен )(?:(?:кеше|бүгін|таңертең|түсте|кешке|ғана|оны|әлгінде)\s*)+$/u.test(clause)) {
      const past = earlier.trim().match(/(?:^|\s)([а-яёәғқңөұүһі]+[дт][ыі])(?:ңыз|ңіз|ң)\s+(?:ба|бе|ма|ме|па|пе)\s*\?$/u);
      if (past) return past[1] + "м";
    }
    if (/(?:^|\s)(?:түпнұсқа(?:сы|лары)?|құжат(?:тар|тары)?|хаттама(?:сы|лары)?|көшірме(?:сі|лері)?|қағаз(?:дар|дары)?)\s/u.test(clause) &&
        /(?:мұрағатта|архивте|кеңседе|бөлімде|қорда)$/u.test(clause)) return "сақталады";
    if (/(?:шартқа|келісімге|жобаға|ережеге|мәтінге)\s/u.test(clause) && /\s(?:өзгерістер|түзетулер|толықтырулар)$/u.test(clause)) return "енгізіледі";
    if (/(?:хаттамаға|құжатқа|өтінішке|шартқа|келісімге)\s/u.test(clause) &&
        /(?:төрағасы|басшысы|директор|хатшы|төраға|өкілі) қол$/u.test(clause)) return "қояды";
    if (/(?:тапсырыс беруші|сатып алушы|тапсырыс берушілер)\s/u.test(clause) && /\sүшін\s+ақы$/u.test(clause)) return "төлейді";
  }
  if (language === "en") {
    if (/\b(?:enclosed|attached|forwarded|enclosing|attaching)\b/u.test(clause) && /\bfor your$/u.test(clause)) return "records";
    if (/\b(?:provide|supply|submit|request|requested|require|requires|attach|include)\b/u.test(clause) && /\bsupporting$/u.test(clause)) return "documentation";
  }
  return "";
}

/** Совмещает признаки действия и согласованные корпусные формулы с исходной тройкой. */
function rankDocumentActions(before, history, choices, dictionary, language) {
  if (!dictionary?.business || !/\p{L}\s+$/u.test(before)) return choices;
  let word = contractPayer(before, history, language) ||
    repeatedDocumentTerm(before, history, dictionary, language) ||
    documentAction(before, history, language, dictionary) ||
    contractPhrase(before, history, dictionary, language);
  if (!word) {
    const words = before.toLowerCase().split(/[.!?…,;:\n()[\]/\d]/u).at(-1).match(/\p{L}+(?:['’-]\p{L}+)*/gu) ?? [];
    const agreement = language === "ru" ? russianAgreement(before,dictionary.grammar) : undefined;
    for (const size of [3,2]) {
      if (words.length < size) continue;
      const key = [...words.slice(-size,-1).map(w => (dictionary.grammar?.[w]?.[0] ?? w).slice(0,5)),words.at(-1)].join(" ");
      const candidate = dictionary.business.formulas?.[key];
      if (typeof candidate === "string" && !(agreement?.(candidate) < 0)) {
        word = candidate;
        break;
      }
    }
  }
  if (!word) return choices;
  const head = text => text.toLowerCase().match(/^\p{L}+(?:['’-]\p{L}+)*/u)?.[0];
  return [choices.find(s => head(s) === word) ?? word,...choices.filter(s => head(s) !== word)].slice(0,3);
}
