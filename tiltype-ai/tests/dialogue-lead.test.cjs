/**
 * Проверяет выбор первого слова в диалоге и подтверждение отсутствующего
 * в видимой тройке кандидата. Использует модули того же настольного Worker.
 */
const {test} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const read = name => fs.readFileSync(path.join(__dirname, "../tools/continuation/runtime", name + ".js"), "utf8");
const blend = vm.runInNewContext(read("corpus-next-word") + "\nblendNextWords");
const rank = vm.runInNewContext(read("corpus-next-word") + read("dialogue-anchors") + "\nrankDialogueAnchors");

test("Слово вблизи порога получает вес только при подтверждении полного окончания", () => {
  const index = {"келемін":"16 бе 6 деп 4"};
  assert.equal(blend("келемін ", ["деп","де","ғой"], index, () => 2)[0], "бе");
  assert.equal(blend("келемін ", ["деп","де","ғой"], index, () => -1)[0], "деп");
});
test("Опорные слова учитывают расстояние и сохраняют длинную подтверждённую фразу", () => {
  const lex = {dialogueAnchors:{"2/start/the":"engine 12 12"}};
  assert.equal(rank("start up the ", "What should I do?", ["music","engine slowly"], lex)[0], "engine slowly");
  assert.equal(rank("start right up the ", "What should I do?", ["music"], lex)[0], "music");
  assert.equal(rank("start up the ", "", ["music"], lex)[0], "music");
});
test("Английский краткий ответ восстанавливает число и вспомогательный глагол", () => {
  const agree = vm.runInNewContext(read("reply-verb") + "\nagreeReplyVerb");
  assert.equal(agree("Yes, there ", "Are there clean towels?", "en", [])[0], "are");
  assert.equal(agree("No, it ", "Does this lock work?", "en", [])[0], "does not");
  assert.deepEqual(Array.from(agree("Yes, we ", "Does this lock work?", "en", [])), []);
});
test("Место глагола в казахском вопросе сохраняет лицо в ответе", () => {
  const agree = vm.runInNewContext(read("kazakh-turn-choices") + "\nkazakhTurnChoices");
  assert.equal(agree("Біз ертең ", "Қашан қайтасыңдар үйге", [])[0], "қайтамыз");
});
test("Декодер подтверждает окончание и границу, а не только общий первый токен", () => {
  const logits = new Float32Array(10);
  const context = {logits,writerLanguages:["ru","kk","en"],first:[false,false,false,false,false,false,true,true,false,false],
    wordBoundary:[false,false,true,false,false,false,true,true,false,false],reserveContext:true,
    tokenizer:{encode:s=>s===" бөлме" ? [7,8] : s===" бөлмеге" ? [7,9] : [0]},
    forward(ids) {
      logits.fill(-10);
      if (ids.at(-1) === 0) {logits[6]=4;logits[7]=3;}
      else logits[ids.at(-1) === 7 ? 8 : 2]=6;
    }};
  const check = vm.runInNewContext(read("word-support") + "\nsupportedWordRank",context);
  assert.equal(check("үлкен ", "kk", "бөлме"), 1);
  assert.equal(check("үлкен ", "kk", "бөлмеге"), -1);
});
test("Тема не вытесняет финитный вспомогательный глагол казахской реплики", () => {
  const topic = vm.runInNewContext(read("corpus-next-word") + read("dialogue-topics") + "\nrankDialogueTopics");
  const lex = {dialogueTopics:{["мектеп".slice(0,5)]:"тұрға 90"}};
  assert.equal(topic("Мен оқып ", "Мектеп", ["отырмын","тұрған"], lex, "kk")[0], "отырмын");
});

test("Подсказка существительного учитывает предлог и форму прилагательного", () => {
  const agree = vm.runInNewContext(read("russian-agreement") + "\nagreeRussianNouns");
  const grammar = {"новым":["новый",1,["2p","4m"]],"шкафам":["шкаф",0,["2p"]],
    "шкафом":["шкаф",0,["4m"]],"шкаф":["шкаф",0,["0m","3m"]]};
  assert.deepEqual(Array.from(agree("перед новым ", ["шкафам"], {grammar})), ["шкафом"]);
  assert.deepEqual(Array.from(agree("к новым ", ["шкафам"], {grammar})), ["шкафам"]);
});

test("Собирательное подлежащее и английская именная группа согласуются со сказуемым", () => {
  const progressive = vm.runInNewContext(read("kazakh-agreement") + "\nagreeKazakhProgressive");
  assert.equal(progressive("Үшеуміз ән айтып ", ["жүрсің"])[0], "жүрміз");
  const reply = vm.runInNewContext(read("reply-verb") + "\nagreeReplyVerb");
  assert.equal(reply("Our seats are ", "", "en", ["they", "ready"])[0], "ready");
  assert.equal(reply("How are ", "", "en", ["they", "ready"])[0], "they");
});

test("В казахском ответе меняется роль адресата, явное новое подлежащее её отменяет", () => {
  const choose = vm.runInNewContext(read("kazakh-turn-choices") + "\nkazakhTurnChoices");
  assert.equal(choose("Үйде демалып ", "Не істеп жатырсыздар?", ["жатырсыз"])[0], "жатырмыз");
  assert.equal(choose("Ағам демалып ", "Не істеп жатырсың?", ["жатыр"])[0], "жатыр");
  assert.equal(choose("Ағам сізден сұрап ", "", ["тұр"])[0], "тұр");
  assert.equal(choose("Үйде күтіп ", "Қайда тұрсың", ["тұр"])[0], "тұрмын");
  assert.equal(choose("Сізден тағы сұрап ", "", ["тұрсыз"])[0], "тұрмын");
});
test("Краткий ответ на модальный вопрос с именной группой сохраняет модальность", () => {
  const agree = vm.runInNewContext(read("reply-verb") + "\nagreeReplyVerb");
  assert.equal(agree("No, they ", "Should the neighbours drive?", "en", [])[0], "should not");
});

test("Казахский ответ на вопрос о прошлом сохраняет составной глагол и число", () => {
  const choose = vm.runInNewContext(read("kazakh-turn-choices") + "\nkazakhTurnChoices");
  assert.equal(choose("Иә, бірге алып ", "Оны алып кеттіңдер ме?", [])[0], "кеттік");
  assert.deepEqual(Array.from(choose("Иә, Асқар алып ", "Оны алып кеттің бе?", ["кетті"])), ["кетті"]);
});

test("Смена предмета разговора меняет продолжение, несовместимая форма не поднимается", () => {
  const rankHouse = vm.runInNewContext(read("russian-agreement") + read("household-words") + "\nrankHouseholdWords");
  const dictionary = {household:{labels:{"метро":0,"обед":1},
    contexts:[{"закажу":"20 такси 15"},{"закажу":"20 пиццу 16"}]}};
  assert.equal(rankHouse("Я закажу ", "Метро закрыто?", [], dictionary,"ru")[0],"такси");
  assert.equal(rankHouse("Я закажу ", "Какой обед?", [], dictionary,"ru")[0],"пиццу");
  dictionary.household.contexts[0] = {"к новой":"12 дома 11"};
  dictionary.grammar = {"новой":["новый",1,["2f"]],"дома":["дом",0,["1m"]]};
  assert.deepEqual(Array.from(rankHouse("к новой ", "Метро?", ["станции"], dictionary,"ru")),["станции"]);
});
test("Повтор составного сказуемого в ответе сохраняет множественное число", () => {
  const choose = vm.runInNewContext(read("kazakh-turn-choices") + "\nkazakhTurnChoices");
  assert.equal(choose("Осында жұмыс істеп ", "Қайда жұмыс істеп жүрсіңдер?", ["жүр"])[0],"жүрміз");
  assert.equal(choose("Балам жұмыс істеп ", "Қайда жұмыс істеп жүрсіңдер?", ["жүр"])[0],"жүр");
});

test("Омонимичная форма не подменяет род существительного из конструкции", () => {
  const agree = vm.runInNewContext(read("russian-agreement") + "\nagreeRussianNouns");
  const grammar = {"нижнего":["нижний",1,["1m","1n"]],"полка":["полка",0,["0f","1m"]],
    "полки":["полка",0,["1f"]],"ящик":["ящик",0,["0m"]],"ящика":["ящик",0,["1m"]]};
  const nounFrames = {actions:["достан"],contexts:{"@нижний":"12 полка 4 ящик 3"}};
  assert.equal(agree("достань из нижнего ", ["белья"], {grammar,nounFrames})[0],"ящика");
});

test("Количество отсылает к одному названному предмету; два предмета оставляют выбор открытым", () => {
  const select = vm.runInNewContext(read("russian-agreement") + "\ncountedReplyNoun");
  const forms = {"билеты":["билет",0,["0p"]],"билетов":["билет",0,["1p"]],"пакетов":["пакет",0,["1p"]],
    "льготных":["льготный",1,["1p","5p"]]};
  assert.equal(select("хватит двух льготных ", "Сколько нужно билетов?", [], forms)[0],"билетов");
  assert.deepEqual(Array.from(select("хватит двух льготных ", "Сколько нужно билетов и пакетов?", [], forms)),[]);
});

test("Деловой регистр работает в первой строке и учитывает падеж существительного", () => {
  const rankBusiness = vm.runInNewContext(read("russian-agreement") + read("business-words") + "\nrankBusinessWords");
  const dictionary = {business:{signals:["докум"], official:{"перед новым":"17 приказа 9 приказом 8"},contexts:{}},
    grammar:{"новым":["новый",1,["4m","2p"]],"приказа":["приказ",0,["1m"]],"приказом":["приказ",0,["4m"]]}};
  assert.equal(rankBusiness("документ перед новым ", "", ["годом"], dictionary,"ru")[0],"приказом");
  assert.equal(rankBusiness("стоял перед новым ", "", ["домом"], dictionary,"ru")[0],"домом");
});

test("Қол қою требует документа в дательном падеже и названного исполнителя", () => {
  const rankBusiness = vm.runInNewContext(read("business-words") + "\nrankBusinessWords");
  const dictionary = {business:{signals:[],contexts:{},official:{}}};
  assert.equal(rankBusiness("Хатшы хаттамаға қол ", "", ["жеткізді"], dictionary,"kk")[0],"қояды");
  assert.equal(rankBusiness("Хатшы порталға қол ", "", ["жеткізді"], dictionary,"kk")[0],"жеткізді");
});

test("Ссылка на документ согласуется по падежу и допускает только один референт", () => {
  const rank = vm.runInNewContext(read("russian-agreement") + read("document-reference") + "\nrankDocumentReference");
  const grammar = {"договор":["договор",0,["0m"]],"договору":["договор",0,["2m"]],
    "устав":["устав",0,["0m"]],"уставу":["устав",0,["2m"]],"настоящему":["настоящий",1,["2m","2n"]]};
  assert.equal(rank("приложение к настоящему ", "Договор подписан.", ["моменту"], {grammar})[0], "договору");
  assert.equal(rank("приложение к настоящему ", "Устав и договор.", ["моменту"], {grammar})[0], "моменту");
});

test("Казахская подсказка учитывает отправителя при указании канала доставки", () => {
  const rank = vm.runInNewContext(read("business-words") + "\nrankBusinessWords");
  const dictionary = {business:{signals:[]}};
  assert.equal(rank("Мен құжатты пошта арқылы ", "", [], dictionary, "kk")[0], "жіберемін");
  assert.equal(rank("Біз құжатты пошта арқылы ", "", [], dictionary, "kk")[0], "жібереміз");
  assert.deepEqual(Array.from(rank("Ол құжатты пошта арқылы ", "", [], dictionary, "kk")), []);
});

test("Артикль перед деловым термином учитывает частоту нескольких продолжений", () => {
  const rank = vm.runInNewContext(read("business-words") + "\nrankBusinessWords");
  const dictionary = {business:{signals:["invoi"],terms:{purchase:["price","order"]},
    official:{purchase:"12 order 9 price 3"}}};
  assert.equal(rank("invoice against a purchase ", "", ["of"], dictionary, "en")[0], "order");
});

test("Документное действие требует совместимого подлежащего или однозначного управления", () => {
  const rank = vm.runInNewContext(read("russian-agreement") + read("document-terms") + read("contract-payer") + read("contract-phrase") + read("document-actions") + "\nrankDocumentActions");
  const dictionary = {business:{inflected:{"трудовой":{"1":["книжки"],"4":["книжкой"]}}},
    grammar:{"копию":["копия",0,["3f"]],"старой":["старый",1,["1f","4f"]]}};
  assert.equal(rank("Запросили копию старой трудовой ", "", [], dictionary,"ru")[0],"книжки");
  assert.equal(rank("Хаттама мұрағатта ", "", [], dictionary,"kk")[0],"сақталады");
  assert.equal(rank("Біз құжатты мұрағатта ", "", ["сақтаймыз"], dictionary,"kk")[0],"сақтаймыз");
  assert.equal(rank("We need to provide supporting ", "", [], dictionary,"en")[0],"documentation");
  assert.equal(rank("We are supporting ", "", ["them"], dictionary,"en")[0],"them");
});

test("Перенос плательщика учитывает вид затрат, падеж, отрицание и конкурирующие стороны", () => {
  const choose = vm.runInNewContext(read("contract-payer") + "\ncontractPayer");
  const prompt = "Расходы на доставку возлагаются на ";
  assert.equal(choose(prompt,"Доставку оплачивает поставщик.","ru"),"поставщика");
  assert.equal(choose(prompt,"Доставку не оплачивает поставщик.","ru"),"");
  assert.equal(choose(prompt,"Ремонт оплачивает поставщик.","ru"),"");
  assert.equal(choose(prompt,"Доставку оплачивает поставщик?","ru"),"");
  assert.equal(choose(prompt,"Доставку оплачивает поставщик. Доставку оплачивает заказчик.","ru"),"");
  assert.equal(choose("Storage costs are borne by the ","The tenant pays for storage.","en"),"tenant");
});

test("Упомянутый термин сохраняет место частого служебного слова", () => {
  const rank = vm.runInNewContext(read("contract-phrase") + "\ncontractPhrase");
  const dictionary = {business:{signals:["invoi"],official:{"days after":"12 the 8 receipt 3"}}};
  assert.equal(rank("Payment is due ten days after ", "Invoice receipt.", dictionary,"en"),"");
});
