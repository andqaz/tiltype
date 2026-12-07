/**
 * Проверяет миграцию настроек и общий список подсказок TilType AI.
 * Имитирует команды редактора, включая повторную вставку и переключение движка.
 */
"use strict";

const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");
const { setImmediate: settle } = require("node:timers/promises");
const { createContext, runInContext } = require("node:vm");

test("Стрелки перемещают выделение, а Tab вставляет выбранную фразу и показывает продолжение", async () => {
  const events = new Map();
  const text = { before: "Please send ", position: 12, paragraphId: "p1", history: "Earlier text." };
  const inserted = [];
  let ghost = "";
  const requests = [];
  let items = [];
  let selected = 0;
  let renders = 0;
  let onSave;
  let delayInsert = false;
  const helper = {
    isVisible: false,
    createWindow() {
      plugin.event_onKeyDown = ({ keyCode }) => {
        if (keyCode === 40) selected = Math.min(selected + 1, items.length - 1);
        if (keyCode === 38) selected = Math.max(selected - 1, 0);
        assert.notEqual(keyCode, 13);
      };
    },
    setItems(next) { items = Array.from(next); selected = 0; renders += 1; },
    getSelectedItem() { return items[selected]; },
    getItemsHeight: count => count * 20,
    show() { this.isVisible = true; },
    unShow() { this.isVisible = false; },
  };
  const plugin = {
    info: { editorType: "word" },
    createInputHelper() {},
    getInputHelper: () => helper,
    attachEditorEvent: (name, receive) => events.set(name, receive),
    callCommand(command, _close, _recalculate, done) {
      if (command.name === "canPreviewAtCaret") { done(true); return; }
      if (command.name === "readPredictionCaret") {
        requests.push(sdk.scope.tiltypeReadDocumentHistory);
        done({ ...text });
        return;
      }
      assert.equal(command.name, "applyPredictionAtCaret");
      const continuation = sdk.scope.tiltypePrediction.text;
      inserted.push(continuation || "\n");
      text.before += continuation;
      text.position += continuation.length;
      if (delayInsert) queueMicrotask(() => done(true));
      else done(true);
    },
  };
  const sdk = { plugin, scope: {} };
  const saved = { tabByWord: false, spelling: false, layout: false, language: "auto", nextWord: true };
  let preferences = JSON.stringify(saved);
  const context = createContext({
    window: { Asc: sdk },
    localStorage: { getItem: () => preferences, setItem: (_key, value) => { preferences = value; } },
    setTimeout: callback => { queueMicrotask(callback); return 1; },
    clearTimeout() {},
    completion: { getPrefix: value => value.match(/\p{L}+$/u)?.[0] ?? "", suggest: () => [] },
    dictionaryLanguages: [],
    installEditorCommandQueue() {},
    installProofing() {},
    installFormatToolbar() { return {configure() {}, dismiss() {}, close() {}}; },
    addSettingsButton(_plugin, _window, apply) { onSave = apply; },
    spellcheck: { start: async () => {} },
    createInlinePreview: () => ({show(text) { ghost = text; }, hide() { ghost = ""; }}),
    canPreviewAtCaret() {},
    readPredictionCaret() {},
    applyPredictionAtCaret() {},
    tiltypePredictionEngine: {
      prepare: async () => {},
      suggest: async (caret, settings) => settings.predictionMode === "dictionary" ? ["it"] :
        caret.before === "If needed, " ? ["please call, then write."] :
        caret.before.endsWith("report ") ? ["today"] : ["the draft", "the report"],
    },
  });
  for (const script of ["settings.js", "plugin.js"]) {
    runInContext(readFileSync(join(__dirname, "../plugin/scripts", script), "utf8"), context);
  }
  assert.equal(runInContext("correctionSettings.read().predictionMode", context), "phrases");
  preferences = JSON.stringify({ ...saved, predictionMode: "dictionary" });
  plugin.init();
  const show = async () => {
    events.get("onInputHelperInput")({ text: "send " });
    events.get("onInputHelperClear")();
    await settle();
  };
  const press = keyCode => events.get("onKeyDown")({ keyCode });
  await show();
  assert.equal(items[0].text, "it");
  assert.equal(ghost, "it");
  assert.deepEqual(inserted, []);
  assert.equal(requests.at(-1), false);
  const update = history => {
    preferences = JSON.stringify({ ...saved, predictionMode: "gru", predictionHistory: history });
    onSave(runInContext("correctionSettings.read()", context));
  };
  update(true);
  assert.equal(helper.isVisible, false);
  await show();
  assert.equal(requests.at(-1), true);
  press(13);
  assert.deepEqual(inserted, ["\n"]);
  await show();
  const renderCount = renders;
  press(40);
  assert.equal(helper.getSelectedItem().text, "the report");
  assert.equal(ghost, "the report");
  press(38);
  assert.equal(helper.getSelectedItem().text, "the draft");
  press(40);
  assert.equal(renders, renderCount);
  assert.match(readFileSync(join(__dirname, "../plugin/resources/input-helper.css"), "utf8"),
    /\.li_selected::after\s*\{\s*content:\s*"\s+\[Tab\]"/);
  press(9);
  await settle();
  assert.equal(helper.getSelectedItem().text, "today");
  press(9);
  await settle();
  assert.deepEqual(inserted, ["\n", "the report ", "today "]);
  update(false);
  await show();
  assert.equal(requests.at(-1), false);
  text.before = "If needed, pl";
  text.position = text.before.length;
  events.get("onInputHelperInput")({ text: "pl" });
  await settle();
  assert.equal(helper.getSelectedItem().text, "please call, then write.");
  assert.equal(ghost, "ease call, then write.");
  press(9);
  await settle();
  assert.equal(text.before, "If needed, please call, then write.");
  // Включаем пошаговую вставку через сохраняемую настройку профиля.
  const stepOptions = runInContext("correctionSettings.read()", context);
  stepOptions.tabByWord = true;
  runInContext("correctionSettings",context).save(stepOptions);
  onSave(stepOptions);
  text.before = "If needed, pl";
  text.position = text.before.length;
  events.get("onInputHelperInput")({ text: "pl" });
  await settle();
  for (const [suffix, remaining] of [
    ["ease ", "call, then write."], ["call, ", "then write."], ["then ", "write."]
  ]) {
    press(9);
    await settle();
    assert.equal(inserted.at(-1), suffix);
    assert.equal(ghost, remaining);
  }
  press(9);
  await settle();
  assert.equal(text.before, "If needed, please call, then write.");

  text.before = "Please send ";
  text.position = text.before.length;
  await show();
  press(40);
  press(9);
  await settle();
  assert.equal(inserted.at(-1), "the ");
  assert.equal(ghost, "report");
  text.before += "invoice";
  text.position += 7;
  events.get("onInputHelperInput")({ text: "invoice" });
  await settle();
  assert.notEqual(ghost, "report");
  assert.equal(text.before, "Please send the invoice");

  text.before = "If needed, pl";
  text.position = text.before.length;
  events.get("onInputHelperInput")({ text: "pl" });
  await settle();
  delayInsert = true;
  press(9);
  press(9);
  await settle();
  assert.equal(text.before, "If needed, please call, ");
  assert.equal(ghost, "then write.");

});

test("Фразовая подсказка учитывает первое слово и сохраняет короткий вариант", () => {
  const calls = [];
  let probability = 0.2;
  const context = createContext({
    neuralEngine: { rankWords: (_model, prefix) => {
      calls.push(Array.from(prefix));
      return [{ word: "мәтін", probability: 0.7 }, { word: "draft", probability }];
    } },
  });
  runInContext(readFileSync(join(__dirname, "../plugin/scripts/phrase-extension.js"), "utf8"), context);
  const { add } = runInContext("tiltypePhraseExtension", context);
  const selected = { context: ["please", "send"], model: { contextSize: 2 } };
  const english = option => /^[a-z]+$/u.test(option);
  const options = ["the", "me", "it"];
  assert.deepEqual([...add(options, selected, english)], ["the", "the draft", "me"]);
  assert.deepEqual(calls, [["send", "the"]]);
  probability = 0.46;
  assert.deepEqual([...add(options, selected, english)], ["the draft", "the", "me"]);
  probability = 0.06;
  assert.equal(add(options, selected, english), options);
  const phrases = ["the earlier draft", "me"];
  assert.equal(add(phrases, selected, english), phrases);
});

test("Тема за длинным окном меняет продолжение того же начала", () => {
  const older = "контракт ".repeat(52);
  const previous = " ".repeat(4096);
  const prefix = "Стороны решили ";
  const source = older + previous + prefix;
  const officeReads = [];
  const scope = { tiltypeReadDocumentHistory: true };
  const context = createContext({
    Asc: { scope },
    Api: { GetDocument: () => ({
      GetRangeBySelect: () => ({ GetStartPos: () => source.length, GetEndPos: () => source.length }),
      GetCurrentParagraph: () => ({ GetInternalId: () => "paragraph" }),
      GetCurrentSentence: direction => direction === "before" ? prefix : "",
      GetRange(start, end) {
        officeReads.push(start);
        return { GetText: () => source.slice(start, end) };
      },
    }) },
    neuralEngine: { rankWords: () => [{ word: "решение", probability: 0.21 }, { word: "контракт", probability: 0.2 }] },
    neuralDocumentVectorRank: { topicAffinity: () => () => 0 },
  });
  for (const script of ["next-word.js", "phrase-extension.js", "prediction-topic.js"]) {
    runInContext(readFileSync(join(__dirname, "../plugin/scripts", script), "utf8"), context);
  }
  const caret = runInContext("readPredictionCaret()", context);
  assert.equal(caret.documentTopic[0][0], "контракт");
  assert.deepEqual(officeReads, [older.length, 0]);
  scope.tiltypeDocumentTopicParagraph = "paragraph";
  assert.equal(runInContext("readPredictionCaret()", context).documentTopic, undefined);
  const { add } = runInContext("tiltypePhraseExtension", context);
  const { score } = runInContext("tiltypePredictionTopic", context);
  const selected = { model: { vocabulary: new Map(), contextSize: 24 }, context: ["стороны", "решили"] };
  const options = ["подписать"];
  assert.deepEqual([...add(options, selected, () => true)], ["подписать", "подписать решение"]);
  assert.deepEqual([...add(options, selected, () => true, score(caret, selected.model, () => true))],
    ["подписать", "подписать контракт"]);
});
test("Тематические фразы различают одинаковое начало по истории и сохраняют лимит списка", () => {
  const ctx = createContext({});
  runInContext(readFileSync(join(__dirname, "../plugin/scripts/prediction-topic.js"), "utf8"),ctx);
  const {extend} = runInContext("tiltypePredictionTopic",ctx);
  const tables = {roots:[["учеб"],["склад"]],entries:{"составили новый":[[0,"учебный план",4],[1,"график поставок",7]]}};
  const options = ["график","отчёт","проект"];
  const suggest = (history,prefix="Мы составили новый ") => [...extend(options,prefix,history,tables,()=>true)];
  assert.deepEqual(suggest("Работа на складе."),["график поставок","график","отчёт"]);
  assert.deepEqual(suggest("Вышел учебник."),["график","учебный план","отчёт"]);
  assert.deepEqual(suggest(""),options);
  assert.deepEqual(suggest("","the constructor "),options);
});

test("После первого слова тематический запасной вариант занимает третью строку", () => {
  const ctx = createContext({});
  runInContext(readFileSync(join(__dirname, "../plugin/scripts/prediction-topic.js"), "utf8"), ctx);
  const { extend } = runInContext("tiltypePredictionTopic", ctx);
  const tables = { roots: [["постав"]], entries: { "после": [
    [0, "оплаты заказа", 6], [0, "получения товара", 4],
  ] } };
  const suggest = options => [...extend(options, "После ", "Срок поставки", tables, () => true)];
  assert.deepEqual(suggest(["этого", "того"]), ["этого", "оплаты заказа", "получения товара"]);
  assert.deepEqual(suggest(["этого", "подписания договора"]),
    ["этого", "оплаты заказа", "подписания договора"]);
});

test("Контекстная пара учитывает границу предложения и сохраняет порядок слабых подсказок", () => {
  const ctx = createContext({});
  runInContext(readFileSync(join(__dirname, "../plugin/scripts/phrase-extension.js"), "utf8"), ctx);
  const { addContextPair, completeWords } = runInContext("tiltypePhraseExtension", ctx);
  const evidence = new Map([["^план на", "следующий год|80"], ["^итоги за", "прошлый год|38"],
    ["+на следующий", "год"]]);
  const model = { phraseEvidence: key => evidence.get(key) };
  const choices = ["месяц", "квартал"];
  const suggest = text => [...addContextPair(choices, text, model, () => true)];
  assert.deepEqual(suggest("План на "), ["следующий год", ...choices]);
  assert.deepEqual(suggest("Итоги за "), ["месяц", "прошлый год", "квартал"]);
  assert.deepEqual(suggest("План. На "), choices);
  assert.deepEqual([...completeWords(["месяц", "следующий"], { model, context: ["на"] }, () => true)],
    ["месяц", "следующий год"]);
});

test("Казахский резерв учитывает точный контекст перед переходом к одному слову", () => {
  const ctx = createContext({});
  runInContext(readFileSync(join(__dirname, "../plugin/scripts/phrase-extension.js"), "utf8"), ctx);
  const { addContextPair } = runInContext("tiltypePhraseExtension", ctx);
  const evidence = new Map([["^оқу жылы", "қыркүйекте басталады|80"],
    ["&оқу жылы", "мамырда аяқталады|70"], ["&жылы", "іске қосылды|35"]]);
  const model = { phraseEvidence: key => evidence.get(key) };
  const suggest = (before, lang) => [...addContextPair(["жаңа"], before, model, () => true, lang)];
  assert.deepEqual(suggest("Оқу жылы ", "kk"), ["қыркүйекте басталады", "жаңа"]);
  assert.deepEqual(suggest("Сол жылы ", "kk"), ["жаңа", "іске қосылды"]);
  assert.deepEqual(suggest("Жылы ", "ru"), ["жаңа"]);
});

test("После запятой и года редактор передаёт модели позицию, а модель учитывает границу", async () => {
  let before = "";
  const range = { GetStartPos: () => before.length, GetEndPos: () => before.length };
  const evidence = new Map([["%например,", "в городе|at home"], ["%в#", "году во"]]);
  const model = { phraseEvidence: key => evidence.get(key) };
  const ctx = createContext({
    Api: { GetDocument: () => ({
      GetRangeBySelect: () => range, GetCurrentParagraph: () => ({ GetInternalId: () => "p" }),
      GetCurrentSentence: side => side === "before" ? before : "",
    }) },
    Asc: { scope: {} },
    neuralEngine: { LANGUAGES: ["ru"], selectSentence: text =>
      /\p{L} $/u.test(text) ? { model, language: "ru" } : undefined },
    loadNeuralModel: async () => model,
  });
  for (const name of ["next-word.js", "prediction-topic.js", "paragraph-ending.js", "long-lead.js", "ending-bridge.js", "ending-frame.js", "terminal-prediction.js", "sentence-ending.js", "prediction-engine.js"])
    runInContext(readFileSync(join(__dirname, "../plugin/scripts", name), "utf8"), ctx);
  const read = runInContext("readPredictionCaret", ctx);
  const engine = runInContext("tiltypePredictionEngine", ctx);
  for (const [text, expected] of [["Например, ", ["в городе"]], ["В 2020 ", ["году во"]], ["Другой, ", []]]) {
    before = text;
    const caret = read();
    assert.equal(caret.before, text);
    assert.deepEqual([...await engine.suggest(caret, { predictionMode: "phrases", language: "ru" })], expected);
  }
  before = "Пример,";
  assert.equal(read(), null);
});

test("Тематический индекс учитывает расположение темы и сохраняет сильный вариант", () => {
  const ctx = createContext({});
  runInContext(readFileSync(join(__dirname, "../plugin/scripts/prediction-topic.js"), "utf8"), ctx);
  const { addDomainOptions } = runInContext("tiltypePredictionTopic", ctx);
  const data = new Map([[":domain:sport", "спорт турнир"], [":domain:geography", "остров"],
    [":domain:sport:в финале", "90|этого турнира"], [":domain:geography:в финале", "45|на острове"]]);
  const suggest = before => [...addDomainOptions(["ранее"], before, { phraseEvidence: key => data.get(key) }, () => true)];
  assert.deepEqual(suggest("Турнир завершился в финале "), ["этого турнира", "ранее"]);
  assert.deepEqual(suggest("Турнир на острове в финале "), ["ранее", "на острове"]);
  assert.deepEqual(suggest("Турнир. В финале "), ["ранее"]);
});

test("Первая фраза составляется по корпусу без истории документа", () => {
  const ctx = createContext({});
  for (const file of ["tiltype-ai/plugin/scripts/phrase-alternative-index.js", "plugin/scripts/prediction-topic.js"])
    runInContext(readFileSync(join(__dirname, "..", file), "utf8"), ctx);
  const { open } = runInContext("neuralPhraseAlternativeIndex", ctx);
  const { preferSectorPhrase } = runInContext("tiltypePredictionTopic", ctx);
  const model = {
    phraseEvidence: key => key === ":sector:rail" ? "поезд" : undefined,
    alternativePriors: open("на станцию\t10\tприбыл,7\nстанцию прибыл\t10\tпоезд,8\n"),
  };
  const predict = options => [...preferSectorPhrase(options, "На станцию ", model, "ru", () => true)];
  assert.deepEqual(predict([]), ["прибыл поезд"]);
  assert.deepEqual(predict(["прибыл"]), ["прибыл поезд", "прибыл"]);
  assert.deepEqual(predict(["пригородный поезд"]), ["пригородный поезд"]);
});

test("Локальные модели сохраняют пунктуацию в окончаниях трёх языков", () => {
  const ctx = createContext({});
  runInContext(readFileSync(join(__dirname, "../plugin/scripts/sentence-ending.js"), "utf8"), ctx);
  const { offer } = runInContext("tiltypeSentenceEnding", ctx);
  for (const [language, before, tail] of [
    ["ru", "Если у вас возникнут ", "вопросы, пожалуйста, свяжитесь с нами."],
    ["kk", "Егер сұрақтарыңыз болса, ", "бізге хабарласыңыз."],
    ["en", "Could you please confirm ", "when the meeting will take place?"],
    ["ru", "Чтобы сохранить изменения, ", "нажмите кнопку «Сохранить»."],
    ["ru", "В повестке два вопроса: ", "сроки проекта и распределение задач."],
  ]) {
    const rows = readFileSync(join(__dirname, "../plugin/models", language + "-phrases.txt"), "utf8")
      .split("\n").filter(s => s.startsWith(":finish:"));
    const index = new Map(rows.map(s => s.split("\t")));
    assert.equal(offer([], before, {phraseEvidence: key => index.get(key)}, () => true)[0], tail);
  }
});

test("Окончание первой фразы выбирается с учётом знака из корпуса", () => {
  const ctx = createContext({});
  runInContext(readFileSync(join(__dirname, "../plugin/scripts/terminal-prediction.js"), "utf8"), ctx);
  const { rank } = runInContext("tiltypeTerminalPrediction", ctx);
  const rows = new Map([[":terminal:0:мынадай қорытынды", "75|:"],
    [":terminal:1:вопрос в рабочем", "70|порядке."]]);
  const model = {phraseEvidence: key => rows.get(key)};
  const predict = (before, choices) => [...rank(choices, before, model, () => true)];
  assert.deepEqual(predict("Осыдан біз шығаратын ", ["мынадай қорытынды"]),
    ["мынадай қорытынды:", "мынадай қорытынды"]);
  assert.deepEqual(predict("Мы решим вопрос ", ["в рабочем"]), ["в рабочем порядке.", "в рабочем"]);
  assert.deepEqual(predict("Мы решим вопрос ", ["в рабочем порядке!"]), ["в рабочем порядке!"]);
  rows.set(":terminal:0:мынадай қорытынды", "12|:");
  assert.deepEqual(predict("Осыдан біз шығаратын ", ["мынадай қорытынды"]), ["мынадай қорытынды"]);
  rows.set(":terminal:0:мынадай қорытынды", "90|.");
  assert.deepEqual(predict("Осыдан біз шығаратын ", ["мынадай қорытынды"]), ["мынадай қорытынды"]);
});

test("Редкое окончание требует связного левого контекста того же предложения", () => {
  const ctx = createContext({});
  runInContext(readFileSync(join(__dirname, "../plugin/scripts/ending-frame.js"), "utf8"), ctx);
  const { suggest } = runInContext("tiltypeEndingFrame", ctx);
  const rows = new Map([[":pattern:панел настр редак", "3"],
    [":pattern:3", JSON.stringify(["откро панел настр редак", "для изменения параметров."])]]);
  const predict = before => suggest(before, [], {phraseEvidence: k => rows.get(k)}, () => true, "ru");
  assert.equal(predict("Откройте панель настроек редактора "), "для изменения параметров.");
  assert.equal(predict("Откройте панель настроек. Редактора "), undefined);
  rows.set(":pattern:панел настр редак", "3 4");
  rows.set(":pattern:4", JSON.stringify(["откро панел настр редак", "для проверки документа."]));
  assert.equal(predict("Откройте панель настроек редактора "), undefined);
});

test("Окончание по двум переходам учитывает словосочетание из истории", () => {
  const ctx = createContext({});
  runInContext(readFileSync(join(__dirname, "../plugin/scripts/ending-bridge.js"), "utf8"), ctx);
  const { suggest } = runInContext("tiltypeEndingBridge", ctx);
  const rows = new Map([[":terminal:1:научных", "40|публикаций."]]);
  const predict = history => suggest("При подсчёте статей ", ["и научных"],
    {phraseEvidence: key => rows.get(key)}, () => true, history);
  assert.equal(predict("Перечень научных публикаций приложен."), "и научных публикаций.");
  assert.equal(predict("Приложен перечень документов."), undefined);
  rows.set(":terminal:0:и научных публикаций", "80|.");
  assert.equal(predict("Приложен перечень документов."), "и научных публикаций.");
});

test("Казахская подсказка учитывает время двух действий, соединённых союзом", () => {
  const ctx = createContext({});
  runInContext(readFileSync(join(__dirname, "../plugin/scripts/ending-frame.js"), "utf8"), ctx);
  const { suggest } = runInContext("tiltypeEndingFrame", ctx);
  const entries = [["зертхананың жұмысын", "қайта қарап шығады.", 2, 13],
    ["зертхананың жұмысын", "қайта қарап шыққан.", 2, 13]];
  const model = {phraseEvidence: k => k === ":frame:@жұмысы" ? JSON.stringify(entries) : undefined};
  const predict = before => suggest(before, ["қайта қарап"], model, () => true, "kk");
  assert.equal(predict("Ол материалды жинайды және жұмысын "), "қайта қарап шығады.");
  assert.equal(predict("Ол материалды жинайды. Зертхананың жұмысын "), undefined);
});

test("Корпусное третье слово дополняет пару без автоматической точки", () => {
  const ctx = createContext({});
  runInContext(readFileSync(join(__dirname, "../plugin/scripts/long-lead.js"), "utf8"), ctx);
  const {rank} = runInContext("tiltypeLongLead", ctx);
  const rows = new Map([[":longlead:для проверки", JSON.stringify([["для проверки документов.",90,{}]])],
    [":longlead:+для проверки", JSON.stringify([["документов",690],["связи",130]])]]);
  const model = {phraseEvidence:k=>rows.get(k)};
  assert.equal(rank(["для проверки"],["для проверки"],"Нужен файл ",model,()=>true)[0],"для проверки документов");
  rows.set(":longlead:+для проверки", JSON.stringify([["документов",320],["связи",300]]));
  assert.equal(rank(["для проверки"],["для проверки"],"Нужен файл ",model,()=>true)[0],"для проверки");
});

test("Поиск окончания использует ближайший непустой предыдущий абзац", () => {
  const ctx = createContext({});
  runInContext(readFileSync(join(__dirname, "../plugin/scripts/paragraph-ending.js"), "utf8"), ctx);
  const {rank} = runInContext("tiltypeParagraphEnding", ctx);
  const phrase = "по расписанию движения.";
  const training = JSON.stringify([[phrase, ["поезда"], ["прибыт"], 8, {"вокзал": 5}]]);
  const model = {phraseEvidence: key => key === ":paragraph:поезда" ? training : undefined};
  const choices = ["в ближайшее время."];
  const predict = history => Array.from(rank(choices, "Прибытие поезда ", history, model, () => true));
  assert.equal(predict("Открытие вокзала.\n\n")[0], phrase);
  assert.deepEqual(predict("Открытие вокзала. "), choices);
  assert.deepEqual(predict("Открытие вокзала.\nВечер встречи.\n"), choices);
  assert.deepEqual(predict(""), choices);
});

test("Два согласных поиска поддерживают фразу с названием переменной длины", () => {
  const ctx = createContext({});
  runInContext(readFileSync(join(__dirname, "../plugin/scripts/paragraph-ending.js"), "utf8"), ctx);
  const {rank} = runInContext("tiltypeParagraphEnding", ctx);
  const phrase = "в списке настроек.";
  const cues = {"параме": 3.5};
  const rows = new Map([
    [":paragraph:@параме", [[phrase, ["экран"], ["найдит", "кнопку", "выбора"], 8, cues]]],
    [":paragraph:#найдит кнопку выбора", [[phrase, 1, 5, cues]]],
  ]);
  const model = {phraseEvidence: key => rows.has(key) ? JSON.stringify(rows.get(key)) : undefined};
  const predict = () => Array.from(rank(["и"], "Найдите кнопку выбора цвета шрифта ",
    "Параметры интерфейса.\n", model, () => true));
  assert.equal(predict()[0], phrase);
  rows.delete(":paragraph:#найдит кнопку выбора");
  assert.equal(predict()[0], "и");
});
