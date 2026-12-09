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

test("Частоты учитывают длину контекста, границы фразы и полное число исходов", () => {
  const blend = runInNewContext(runtime("corpus-next-word") + "\nblendNextWords");
  const index = {
    "на": "100 столе 40",
    "билет на": "100 поезд 32",
    "купили билет на": "25 самолёт 20",
  };
  assert.equal(blend("Купили билет на ", ["завтра"], index)[0], "самолёт");
  assert.equal(blend("Купили. Билет на ", ["завтра"], index)[0], "поезд");
  assert.equal(blend("Купили билет на ", ["завтра"], {"купили билет на":"500 самолёт 4"})[0], "завтра");
});

test("Варианты с общим первым словом сохраняют фразу и занимают одну строку", () => {
  const blend = runInNewContext(runtime("corpus-next-word") + "\nblendNextWords");
  assert.deepEqual(Array.from(blend("Сұраққа жауап ", ["берді бүгін", "берді.", "береді"],
    {"сұраққа жауап":"40 берді 25 беріп 8"})), ["берді бүгін", "беріп", "береді"]);
  assert.deepEqual(Array.from(blend("On the way ", [], {"the way":"40 a 20"})), []);
  assert.equal(blend("On the way ", [], {"the way":"40 a 20","way a":"20 few 18"})[0], "a few");
});

test("Короткая устойчивая пара подтверждается внутри текущей фразы", () => {
  const engine = runInNewContext(runtime("corpus-next-word") + runtime("next-word-context") + `
    const words = /\\p{L}+/gu;
    const writerLanguages = ["ru","kk","en"];
    const writerLexicons = {kk:{contexts:{},nextWords:{"сәлеметсіз":"4 бе 4"}}};
    function suggest(text) { return text.trim() === "Сәлеметсіз" ? ["бе?"] : []; }
    contextualNextWords;
  `);
  assert.deepEqual(Array.from(engine("English document. Сәлеметсіз ", "Сәлеметсіз ", "kk")), ["бе"]);
});

test("Переключение регистра учитывает только текущую реплику и сохраняет границы предложений", () => {
  const gain = runInNewContext(runtime("conversation-adapter") + "\nconversationGain");
  const profile = {gain:1.25,features:{"жеттік":3,"үйге":2,"ауданы":-3,"облысының":-2}};
  assert.equal(gain("Үйге жеттік. Облысының ауданы ", profile),0);
  assert.equal(gain("Облысының ауданы. Үйге жеттік ", profile),1.25);
  assert.equal(gain("Сәлем ", profile),0);
});

test("Подтверждённое окончание казахской реплики может повысить вариант с сохранением пунктуации", () => {
  const rank = runInNewContext(runtime("conversation-choices") + "\nrankConversationChoices");
  const choices = ["деп", "бе?"];
  assert.deepEqual(Array.from(rank("Үйге келдің ",choices,{"~дің":"90 бе 86"},1.25)),["бе?", "деп"]);
  assert.deepEqual(Array.from(rank("Үйге келдің ",choices,{"~дің":"90 бе 86"},0)),choices);
});

test("Длительное настоящее в казахском учитывает лицо и сохраняет вопросительную частицу", () => {
  const agree = runInNewContext(runtime("kazakh-agreement") + "\nagreeKazakhProgressive");
  assert.deepEqual(Array.from(agree("Сіз жаттығып ", ["жүр ме?", "жүрсіз", "жатыр"])),
    ["жүрсіз бе?", "жатырсыз"]);
  assert.deepEqual(Array.from(agree("Сендер күліп ", ["отырсың ба?"])), ["отырсыңдар ма?"]);
  for (const text of ["Біз келгенде ол қарап ", "Үйде шай ішіп ", "Сіз келіп, бала күліп "]) {
    assert.deepEqual(Array.from(agree(text, ["отыр"])), ["отыр"]);
  }
  assert.deepEqual(Array.from(agree("Мен қарап ", ["отырдым", "жүрген"])), ["отырдым", "жүрген"]);
});

test("Русские продолжения учитывают независимые примеры и границы повторов", () => {
  const check = runInNewContext(runtime("russian-usage") + "\ncheckRussianUsage");
  const usage = {"спасибо за":{first:"то",strong:false,outliers:["спрос"]},
    "принять участие в":{first:"конкурсе",strong:true,outliers:[]}};
  assert.deepEqual(Array.from(check("Спасибо за ", ["спрос.", "помощь"], usage)), ["помощь"]);
  assert.equal(check("На рынке вырос ", ["спрос."], usage)[0], "спрос.");
  assert.equal(check("Имею в ", ["виду в виду"], usage)[0], "виду");
  assert.equal(check("Принять участие в ", ["проекте"], usage)[0], "конкурсе");
});

test("Разговорный индекс учитывает разделённые слова, надёжность и границу реплики", () => {
  const blend = runInNewContext(runtime("everyday-words")+"\nblendEverydayWords");
  const counts = {"opened * door":"35 slowly 30", "the door":"40 slowly 25"};
  assert.equal(blend("Opened the door ", ["today", "slowly."], counts)[0],"slowly.");
  assert.equal(blend("Opened. The door ", ["today"], {"opened * door":"35 slowly 30"})[0],"today");
  assert.equal(blend("Opened the door ", ["today"], {"the door":"300 slowly 5"})[0],"today");
});

test("Казахский ответ меняет лицо сказуемого только с опорой на вопрос и подлежащее", () => {
  const choose = runInNewContext(runtime("kazakh-turn-choices")+"\nkazakhTurnChoices");
  assert.equal(choose("Мен қалаға пойызбен ", "Қалаға қалай жеттің?", ["келді"])[0],"жеттім");
  assert.equal(choose("Мен үйге жаяу жолмен ", "Үйге қалай қайтасың?", ["кетеді"])[0],"қайтамын");
  assert.equal(choose("Олар қалаға пойызбен ", "Қалаға қалай жеттің?", ["келді"])[0],"келді");
  assert.equal(choose("Маған ол көмектесе ", "", ["алады"])[0],"алады");
});

test("Бытовой индекс сохраняет сильное совпадение нескольких слов", () => {
  const rank = runInNewContext(runtime("corpus-next-word") + runtime("everyday-words") + "\nblendEverydayWords");
  const a = ["администрация", "музей"];
  assert.equal(rank("Северный округ ", a, {"округ":"45 музей 29"},
    {"северный округ":"178 администрация 174"})[0], "администрация");
});

test("Краткий ответ согласуется с вопросом и не переносит глагол другого лица", () => {
  const kk = runInNewContext(runtime("kazakh-turn-choices")+"\nkazakhTurnChoices");
  assert.equal(kk("Біз стадионға көлікпен ","Қалай келдіңдер?",[])[0],"келдік");
  assert.equal(kk("Біз күнде сегізде ","Нешеде қайтасыздар?",[])[0],"қайтамыз");
  const reply = runInNewContext(runtime("reply-verb")+"\nagreeReplyVerb");
  assert.equal(reply("Yes, I ","Have you been there?","en",[])[0],"have");
  assert.equal(reply("Yes, he ","Have you been there?","en",[]).length,0);
  assert.equal(reply("Мы вечером ","Когда вы вернётесь?","ru",[])[0],"вернёмся");
});

test("Цитата из вопроса учитывает лицо нового казахского ответа", () => {
  const choose = runInNewContext(runtime("document-completion") + runtime("kazakh-agreement") +
    "\n(before,history) => compactChoices([], history, before, '', agreeKazakhProgressive)");
  assert.equal(choose("Мен де кітап оқып ","Сен кітап оқып отырсың ба?")[0],"отырмын");
});
