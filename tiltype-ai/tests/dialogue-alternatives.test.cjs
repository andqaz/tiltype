/**
 * Проверяет восстановление альтернатив и согласование казахских частиц.
 * Загружает функции настольного Worker без весов, используя малые таблицы.
 */
const {test} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const runtime = name => fs.readFileSync(path.join(__dirname, "../tools/continuation/runtime", name + ".js"), "utf8");
const alternatives = vm.runInNewContext(runtime("lexical-completion") + "\n" +
  runtime("dialogue-alternatives") + "\ndialogueAlternatives");
const particles = vm.runInNewContext(runtime("kazakh-particles") + "\nkazakhQuestionParticles");
const finite = vm.runInNewContext(runtime("kazakh-agreement") + "\nagreeKazakhFinite");

test("Таблица возвращает конкурирующие словоформы и сохраняет текст готовой фразы", () => {
  const data = {spokenOptions:{"about the":"18 schedule 9 meeting 8"}};
  const choices = alternatives("about the ", ["day after tomorrow"], data, "en");
  assert.deepEqual(Array.from(choices), ["day after tomorrow", "schedule", "meeting"]);
});
test("Частица согласуется с последним словом и учитывает вложенный вопрос", () => {
  assert.deepEqual(Array.from(particles("Сен қайда келесің ", ["ба", "енді"])), ["енді", "бе"]);
  assert.deepEqual(Array.from(particles("Оның кім екенін білесің ", ["ба?", "енді"])), ["бе?", "енді"]);
  assert.deepEqual(Array.from(particles("Саған керек ", ["ма?", "пе?"])), ["пе?"]);
  assert.deepEqual(Array.from(particles("Барасың, ", ["ме"])), ["ме"]);
});
test("Форма речевого действия учитывает говорящего в придаточном причины", () => {
  assert.equal(finite("Күткенім үшін сенен кешірім ", ["сұрайды"], [])[0], "сұраймын");
  assert.equal(finite("Ол сізден кешірім ", ["сұрайды"], [])[0], "сұрайды");
});
test("Поиск после пробела возвращает разные целые слова с одним первым токеном", () => {
  const tokens = ["","","","","","","Ġgo","ne","es","Ġa"];
  const logits = new Float32Array(tokens.length);
  const context = {
    first:tokens.map(token => token.startsWith("Ġ")), logits,
    wordBoundary:tokens.map((token,id) => id === 2 || token.startsWith("Ġ")),
    reserveContext:true, tokenizer:{tokens, encode:() => [1], decoder:new TextDecoder(),
      inverse:new Map([..."gones"].map(c=>[c,c.charCodeAt(0)]))},
    forward(ids) {
      logits.fill(-50);
      const last = ids.at(-1);
      if (last === 6) { logits[7] = 4; logits[8] = 3.8; logits[2] = 3; }
      else logits[last === 1 ? 6 : 2] = 5;
    },
  };
  const complete = vm.runInNewContext(runtime("word-completion") + "\ncompleteWord",context);
  assert.deepEqual(Array.from(complete("go", "en", "", 96, true)), ["gone","goes","go"]);
});
