/**
 * Сопоставляет возможные разборы русских слов с предлогом и определением
 * перед курсором. Омонимичные формы сохраняют все словарные разборы.
 */
const governedCases = {
  без:"1", для:"1", до:"1", из:"1", от:"1", около:"1", после:"1", возле:"1", у:"1",
  к:"2", ко:"2", благодаря:"2", вопреки:"2", согласно:"2",
  через:"3", перед:"4", над:"4", между:"14", при:"5", об:"35", обо:"35", о:"35",
  в:"35", во:"35", на:"35", с:"134", со:"134", под:"34", за:"34",
};

/** Возвращает оценку совместимости или ноль при недостатке данных. */
function russianAgreement(before, forms) {
  if (!forms) return () => 0;
  const left = before.toLowerCase().match(/(?:[а-яё]+[ \t]+){1,2}$/u)?.[0].trim().split(/\s+/u) ?? [];
  const near = left.at(-1);
  const adjective = forms[near]?.[1] ? forms[near][2] : null;
  const cases = governedCases[adjective ? left.at(-2) : near];
  if (!adjective && !cases) return () => 0;
  const compatible = code => (!cases || cases.includes(code[0])) &&
    (!adjective || adjective.some(other => other[0] === code[0] &&
      (other[1] === code[1] || other[1] === "*" || code[1] === "*")));
  return word => {
    const entry = forms[word];
    if (!entry) return 0;
    return entry[2].some(compatible) ? 1 : -1;
  };
}
