/**
 * Проверяет разговорные продолжения по числу наблюдений и падежно-личным
 * окончаниям. Загружает исходные функции, которые входят в настольный Worker.
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { runInNewContext } = require("node:vm");
const load = name => readFileSync(join(__dirname, "../tools/continuation/runtime", name + ".js"), "utf8");
const rank = runInNewContext(load("corpus-next-word") + "\n" + load("spoken-context") + "\nrankSpokenContext");
test("Разговорная частица требует подходящего окончания и типа вопроса", () => {
  const counts = {"~есің":["бе", 70, 87]};
  assert.equal(rank("Оны білесің ", ["еді"], counts)[0], "бе");
  assert.equal(rank("Қалай білесің ", ["еді"], counts)[0], "еді");
});
test("Пунктуация разделяет одинаковые последние слова", () => {
  const counts = {"well ,":["that", 16, 18]};
  assert.equal(rank("Well, ", ["done"], counts)[0], "that");
  assert.equal(rank("Well ", ["done"], counts)[0], "done");
});
test("Личная форма требует словарного подтверждения", () => {
  const agree = runInNewContext(load("lexical-completion") + "\n" + load("kazakh-agreement") + "\nagreeKazakhFinite");
  const entries = [{word:"білеміз"}];
  assert.equal(agree("Біз не ", ["білемін"], entries)[0], "білеміз");
  assert.equal(agree("Біз не ", ["білемін"], [])[0], "білемін");
});
