/**
 * Проверяет обучение на вводе и выборе, локальность и изоляцию языков.
 * Тестирует тот же ранжировщик, который вызывает контроллер подсказок.
 */
const {test} = require("node:test");
const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const vm = require("node:vm");
const source = readFileSync(require("node:path").join(__dirname,"../plugin/scripts/personal-model.js"),"utf8");
const model = () => vm.runInNewContext(source+";tiltypePersonalModel");
test("Выбор в списке изменяет следующую первую подсказку только в том же контексте",()=>{
  const m=model(), options=["смету","график работ"];
  m.learn("Просим согласовать ","график работ","ru",true);
  assert.equal(m.rank("Просим согласовать ",options,"ru")[0],"график работ");
  assert.equal(m.rank("Нужно пересчитать ",options,"ru")[0],"смету");
  assert.equal(m.rank("Просим согласовать ",options,"kk")[0],"смету");
  m.configure("off");
  assert.equal(m.rank("Просим согласовать ",options,"ru")[0],"смету");
});
test("Повторный ручной ввод обучает фразу только при соседних словах",()=>{
  const m=model();
  const enter=()=>{m.observe("Бүгін біз ","жұмыс","kk","p");m.observe("Бүгін біз жұмыс ","істейміз","kk","p")};
  enter();assert.equal(m.rank("Бүгін біз ",[],"kk").length,0);
  enter();assert.equal(m.rank("Бүгін біз ",[],"kk")[0],"жұмыс істейміз");
  assert.equal(model().rank("Бүгін біз ",[],"kk").length,0);
});

test("После одного ввода повторяет длинную фразу только в знакомом контексте",()=>{
  for (const [lang,start,phrase] of [
    ["ru","Просим направить ","ответ до конца недели"],
    ["kk","Сізден сұраймыз ","жауапты бүгін жіберіп қойыңыз"],
    ["en","Please send ","the updated project schedule"],
  ]) {
    const m=model(); let before=start;
    for (const word of phrase.split(" ")) {
      m.observe(before,word,lang,"p",before.length+word.length+1);
      before+=word+" ";
    }
    assert.equal(m.rank(start,["alternative"],lang)[0],phrase);
    assert.equal(m.rank("X "+start,["alternative"],lang)[0],"alternative");
  }
});
test("Переносит устойчивый стиль после выбора в двух разных контекстах",()=>{
  const m=model(), options=["вышлите расписание","прошу направить расписание"];
  m.learn("По итогам проверки ","прошу направить отчёт","ru",true);
  assert.equal(m.rank("На следующую неделю ",options,"ru")[0],options[0]);
  m.learn("К началу работ ","прошу направить смету","ru",true);
  assert.equal(m.rank("На следующую неделю ",options,"ru")[0],options[1]);
  assert.equal(m.rank("На следующую неделю ",options,"kk")[0],options[0]);
});
test("Последний явный выбор переопределяет привычный вариант сразу",()=>{
  const m=model(), left="Просим направить ";
  for(let i=0;i<6;i++) m.learn(left,"отчёт за неделю","ru",true);
  m.learn(left,"смету по проекту","ru",true);
  assert.equal(m.rank(left,["отчёт за неделю","смету по проекту"],"ru")[0],"смету по проекту");
});

test("Выбранная словоформа привязана к окружению и доступна при другом префиксе",()=>{
  const m=model();
  m.learnWord("мод","модели","ru","Для новой ");
  assert.equal(m.preferredWord("Для новой ","модел","ru"),"модели");
  assert.equal(m.preferredWord("Хочу выбрать ","модел","ru"),undefined);
  m.configure("off");
  assert.equal(m.preferredWord("Для новой ","модел","ru"),undefined);
});
test("Повторенный вручную ответ вытесняет постороннюю фразу модели",()=>{
  for (const [before, word] of [["Привет ", "коллеги"], ["Сәлем ", "достар"], ["Hello ", "team"]]) {
    const m = model();
    for (let i = 0; i < 2; i++) m.observe(before,word,"auto","paragraph");
    assert.equal(m.rank(before,["alternative phrase"],"auto")[0],word);
  }
});
