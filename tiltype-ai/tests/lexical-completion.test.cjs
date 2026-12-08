/**
 * Проверяет отбор словоформ и выдачу подсказок по префиксу рабочего потока.
 * Использует небольшие словари, чтобы проверить контекст, регистр и границы.
 */
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { runInNewContext } = require("node:vm");
const assert = require("node:assert/strict");
const test = require("node:test");

const runtime = name => readFileSync(path.join(__dirname, "../tools/continuation/runtime", name + ".js"), "utf8");

function loadLexicon() {
  return runInNewContext(runtime("document-completion") + "\n" + runtime("russian-agreement") + "\n" + runtime("lexical-completion") + `
    function language() { return 0; }
    const reserveContext = true;
    function candidate() { return ["supporzz"]; }
    function completeWord() { return []; }
    configureLexicalCompletion({
      ru: {words: "документ\\nдокументы\\nдокументация", phrases: {"подготовили техническую": "документацию"}, pairs: {}},
      kk: {words: "құжаттар\\nқұжат", phrases: {}, pairs: {}},
      en: {words: "support\\nsupported", phrases: {}, pairs: {}, frequency:{supported:200}},
    });
    ({writerWordCandidates, lexicalCompletion});
  `);
}

test("Точный контекст добавляет подходящую словоформу за пределами частотного списка", () => {
  const engine = loadLexicon();
  const candidates = engine.writerWordCandidates("подготовили техническую ", "докум", ["ru"], "ru", "");
  assert(candidates.some(candidate => candidate.word === "документацию"));
  assert(candidates.every(candidate => candidate.word.startsWith("докум")));
});

test("Казахская буква выбирает казахский словарь и сохраняет верхний регистр", () => {
  const engine = loadLexicon();
  assert.deepEqual(Array.from(engine.lexicalCompletion("", "", "auto", "ҚҰЖАТ")), ["ҚҰЖАТТАР"]);
});

test("Суффикс из одной буквы и неподходящий язык не перехватывают Tab", () => {
  const engine = loadLexicon();
  assert.deepEqual(Array.from(engine.lexicalCompletion("", "", "auto", "supporte")), []);
  assert.deepEqual(Array.from(engine.lexicalCompletion("", "", "ru", "suppor")), []);
});

test("Без контекста частота меняет первую строку, а выдуманная словоформа исключается", () => {
  const engine = loadLexicon();
  assert.deepEqual(Array.from(engine.lexicalCompletion("", "", "en", "supp")), ["supported", "support"]);
});

test("Термин, введённый ранее в документе, предлагается при совпадении префикса", () => {
  const engine = loadLexicon();
  const result = engine.lexicalCompletion("Включите Zorvex в отчёт. Обсудили ", "Обсудили ", "auto", "Zor");
  assert.deepEqual(Array.from(result), ["Zorvex"]);
});

test("После одного слова нужен явный перевес корпусного продолжения", () => {
  const context = runInNewContext(runtime("next-word-context") + `
    const words = /\\p{L}+/gu;
    const writerLanguages = ["ru","kk","en"];
    const writerLexicons = {
      ru:{contexts:{добрый:"день:300 вечер:25"}},
      kk:{contexts:{сәлем:"беріп:23 берді:13"}},
      en:{contexts:{hello:"assistant:365 there:277"}},
    };
    function suggest() { throw Error("Unexpected ungrounded prediction"); }
    contextualNextWords;
  `);
  assert.deepEqual(Array.from(context("добрый ","добрый ","ru")), ["день"]);
  for (const [lang,word] of [["ru","привет"],["kk","сәлем"],["en","hello"]]) {
    assert.deepEqual(Array.from(context(word+" ",word+" ",lang)), []);
  }
});

test("Подтверждённый термин из истории сохраняет дефис или апостроф", () => {
  const engine = loadLexicon();
  for (const [lang, before, prefix, expected] of [
    ["ru", "Мы открыли ", "муз", "музей-театр"],
    ["kk", "Жобаға жауапты ", "топ", "топ-басшысы"],
    ["en", "They ordered a ", "fol", "follow-up"],
    ["en", "This is the ", "art", "artist’s"],
  ]) {
    const history = before + expected + ".";
    assert.equal(engine.lexicalCompletion(before, before, lang, prefix, history)[0], expected);
  }
});

test("После английского слова кириллический префикс оценивается кириллической моделью", () => {
  const calls = [];
  const complete = runInNewContext(runtime("document-completion") + "\n" + runtime("russian-agreement") +
    "\n" + runtime("lexical-completion") + `
    function language(text) { return /[a-z]/iu.test(text) ? 2 : 0; }
    function candidate(text, active) { calls.push(active); return ["мостик"]; }
    configureLexicalCompletion({ru:{words:"мостик", phrases:{}, pairs:{}}});
    lexicalCompletion;`, {calls});
  const result = complete("Project ", "Project ", "auto", "мост");
  assert.deepEqual(calls, ["ru"]);
  assert.equal(result[0], "мостик");
});
