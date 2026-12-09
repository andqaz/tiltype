/**
 * Определяет плательщика только по тексту договора. Сопоставляет вид расходов
 * и явно указанную сторону, прежде чем выбрать форму для нового предложения.
 */

/** Возвращает участника для повторного описания тех же расходов. */
function contractPayer(before, history, language) {
  const clauses = before.toLowerCase().split(/[.!?;:\n]/u);
  const current = clauses.pop().trim();
  const previous = ((history || "").slice(-1600)+"."+before.trimEnd().slice(0,-current.length)).toLowerCase().replace(/[^.!?;\n]*\?/gu,".");
  if (!previous.trim()) return "";
  if (language === "ru") {
    if (!/(?:^|\s)(?:расходы|издержки|затраты)\s/u.test(current)) return "";
    const accusative = /(?:возлагаются|возложены) на$/u.test(current);
    if (!accusative && !/(?:нес[её]т|оплачивает|покрывает)$/u.test(current)) return "";
    const parties = {покупатель:"покупателя",заказчик:"заказчика",исполнитель:"исполнителя",подрядчик:"подрядчика",арендатор:"арендатора",арендодатель:"арендодателя",продавец:"продавца",поставщик:"поставщика",перевозчик:"перевозчика"};
    const topics = /(?:доставк|перевозк|хранени|возврат|страховани|ремонт|погрузк|разгрузк|транспортировк|пересылк|упаковк)/gu;
    const cited = new Set(current.match(topics) ?? []);
    if (cited.size !== 1) return "";
    const [topic] = cited;
    const candidates = new Set();
    for (const statement of previous.split(/[.!?,;:\n]/u)) {
      if (!statement.includes(topic) || new Set(statement.match(topics)).size !== 1 ||
          /(?:^|\s)(?:не|если|либо|или)(?:\s|$)/u.test(statement) ||
          !/(?:оплачивает|покрывает|нес[её]т)(?:\s|$)/u.test(statement)) continue;
      const roles = statement.match(/[а-яё-]+/gu).filter(w=>Object.hasOwn(parties,w));
      for (const role of roles) {
        const words = statement.trim().split(/\s+/u);
        const position = words.indexOf(role);
        const adjacent = [words[position-1],words[position+1]].some(w=>/^(?:оплачивает|покрывает|нес[её]т)$/u.test(w));
        if (adjacent) candidates.add(role);
      }
    }
    if (candidates.size !== 1) return "";
    const [role] = candidates;
    return accusative ? parties[role] : role;
  }
  if (language === "en" && /\b(?:costs|expenses|charges)\b.*\b(?:borne|paid|covered) by the$/u.test(current)) {
    const types = /\b(?:storage|shipping|delivery|insurance|transport|return|repair|handling)\b/gu;
    const topics = new Set(current.match(types) ?? []);
    if (topics.size !== 1) return "";
    const [topic] = topics;
    const parties = new Set();
    for (const s of previous.split(/[.!?,;:\n]/u)) {
      if (!s.includes(topic) || new Set(s.match(types)).size !== 1 || /\b(?:not|unless|if|or)\b/u.test(s)) continue;
      const payer = /\b(?:the )?(supplier|buyer|seller|contractor|tenant|landlord|customer|carrier)\s+(?:shall |must |will )?(?:pays?|covers?|bears?)\b/u.exec(s);
      if (payer) parties.add(payer[1]);
    }
    if (parties.size === 1) return [...parties][0];
  }
  return "";
}
