/** Проверяет, что редакторские правки меняют первую подсказку для той же фразы.
 * История в тестах длиннее окна модели; нейронный список одинаков в обеих ветвях.
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const source = fs.readFileSync(path.join(__dirname,"../tools/continuation/runtime/document-completion.js"),"utf8");
const choose = new Function(source+";return compactChoices;")();
test("Повторение в том же окружении получает приоритет перед случайным совпадением",()=>{
  const lookup = new Function(source+";return priorCompletion;")();
  const evidence = {confirmed:false};
  assert.equal(lookup("Редактор открыл приложение.", "Другой ", "прил", 3, evidence), "приложение");
  assert.equal(evidence.confirmed, false);
  assert.equal(lookup("Редактор открыл приложение.", "Вновь открыл ", "прил", 3, evidence), "приложение");
  assert.equal(evidence.confirmed, true);
});
const cases = [
  ["Срок поставки", "в начале сентября.", "в конце октября.", " решали другие вопросы."],
  ["Delivery date", "the first of May.", "the end of June.", " another subject was discussed."],
  ["Жеткізу мерзімі", "қыркүйек айының басы.", "қазан айының соңы.", " басқа мәселе қаралды."]
];
for (const [label,original,updated,filler] of cases) {
  test(label+" — дальний факт, правка и посторонний контекст",()=>{
    const query=label+" — ", noise=filler.repeat(256), fallback=["variante"];
    const a=query+original+"\n"+noise;
    assert.equal(choose(fallback,a,query,"")[0],original);
    assert.equal(choose(fallback,query+updated+"\n"+noise,query,"")[0],updated);
    assert.equal(choose(fallback,a+"\n"+query+updated+"\n"+noise,query,"")[0],updated);
    assert.equal(choose(fallback,noise,query,"")[0],fallback[0]);
  });
}
test("Однобуквенная вставка скрыта, более длинная альтернатива доступна",()=>{
  assert.deepEqual(choose(["обуви","обуви для детей"],"","размер ","обув"),["обуви для детей"]);
});

test("Два совпавших слова подсказывают слово, три позволяют продолжить фразу",()=>{
  const history="Вчера отдел принял окончательное решение по заявке.";
  assert.equal(choose([],history,"отдел принял ","")[0],"окончательное");
  assert.equal(choose([],history,"Вчера отдел принял ","")[0],"окончательное решение по заявке");
});

test("Повторяющееся продолжение одного слова требует разных окружений и согласных примеров", () => {
  const query = "They carry towels ";
  const fallback = ["today"];
  assert.equal(choose(fallback, "We keep towels upstairs. You store towels upstairs.", query, "")[0], "upstairs");
  for (const history of [
    "We keep towels upstairs. We keep towels upstairs.",
    "We keep towels upstairs. You store towels downstairs.",
    "We keep towels. Upstairs is warm. You store towels. Upstairs is quiet.",
    "We keep towels, upstairs. You store towels, upstairs.",
  ]) assert.deepEqual(choose(fallback, history, query, ""), fallback);
  assert.deepEqual(choose(fallback, "We keep towels upstairs. You store towels upstairs.", "They carry towels, ", ""), fallback);
});

test("После пробела вставка останавливается перед зацикленным прогнозом на каждом языке", () => {
  for (const word of ["сегодня", "бүгін", "online"]) {
    assert.deepEqual(choose([word + " " + word + " " + word], "", "", ""), [word]);
  }
  assert.deepEqual(choose(["very very good"], "", "", ""), ["very very good"]);
});
test("Однобуквенное слово после пробела учитывает язык и регистр", () => {
  assert.deepEqual(choose(["в"], "", "верю ", "", undefined, "ru"), ["в"]);
  assert.deepEqual(choose(["i"], "", "perhaps ", "", undefined, "en"), ["I"]);
  assert.deepEqual(choose(["в", "ма"], "", "болды ", "", undefined, "kk"), ["ма"]);
});
