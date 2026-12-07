/**
 * Проверяет выбор окончания по реальному словарю, корпусным частотам и тексту у курсора.
 */
const {test} = require("node:test");
const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const resource = name => readFileSync(path.join(__dirname,"../plugin",name),"utf8");
class LocalContextRequest {
  open(method,url) { this.url=url; }
  overrideMimeType() {}
  send() { this.status=200; this.responseText=resource(this.url); this.onload(); }
}
test("Контекст различает винительный и родительный падеж при одинаковом префиксе",async()=>{
  const api = vm.runInNewContext(resource("scripts/completion.js")+resource("scripts/word-history.js")+resource("scripts/word-context.js")+
    ";({completion,tiltypeWordContext})",{XMLHttpRequest:LocalContextRequest});
  const ru = api.completion.indexDictionary(resource("dictionaries/ru.txt"));
  await api.tiltypeWordContext.load();
  for (const [left,typed,wanted] of [
    ["Какой у тебя размер ","обув","обуви"],["Хочу надеть ","обув","обувь"],
    ["Ширина ","двер","двери"],["Нужно открыть ","двер","дверь"],
    ["Стоимость ","модел","модели"],["Хочу выбрать ","модел","модель"],
  ]) {
    const words=api.completion.suggest(typed,{ru});
    assert.equal(api.tiltypeWordContext.choose(left,typed,words,ru,"auto"),wanted);
    assert.equal(api.tiltypeWordContext.choose(left,typed,words,ru,"kk"),undefined);
  }
});

test("Список, бледный суффикс и вставка по Tab используют одну контекстную форму",async()=>{
  const events = new Map();
  let items = [], suffix = "", inserted;
  let before = "Какой у тебя размер обув";
  const helper = {isVisible:false,createWindow(){},setItems(list){items=list;},
    getSelectedItem(){return items[0];},getItemsHeight(){return 20;},
    show(){this.isVisible=true;},unShow(){this.isVisible=false;}};
  const plugin = {info:{editorType:"word"},createInputHelper(){},getInputHelper:()=>helper,
    attachEditorEvent:(k,f)=>events.set(k,f),
    callCommand(command,_close,_recalc,done){
      if (command.name==="canPreviewAtCaret") done({before,visible:true});
    },
    executeMethod(method,args){if(method==="InputText")inserted=args;}};
  const ctx = vm.createContext({window:{Asc:{plugin}},console,XMLHttpRequest:LocalContextRequest,
    tiltypePredictionEngine:{prepare:async()=>({})},localStorage:{getItem:()=>null},setTimeout,clearTimeout,
    dictionaryLanguages:["ru"],loadDictionary:async()=>vm.runInContext("completion",ctx).indexDictionary(resource("dictionaries/ru.txt")),
    canPreviewAtCaret(){},installEditorCommandQueue(){},installProofing(){},
    installFormatToolbar:()=>({configure(){},dismiss(){}}),addSettingsButton(){},
    createInlinePreview:()=>({show(s){suffix=s;},hide(){}}),spellcheck:{start:async()=>{}}});
  for(const name of ["completion","word-history","word-context","settings","plugin"])vm.runInContext(resource("scripts/"+name+".js"),ctx);
  plugin.init(); await new Promise(resolve=>setImmediate(resolve));
  events.get("onInputHelperInput")({text:"обув"});
  assert.equal(items[0].text,"обуви");assert.equal(suffix,"и");
  events.get("onKeyDown")({keyCode:9});
  assert.equal(inserted[0].trimEnd(),"обуви");assert.equal(inserted[1],"обув");
  before = "Екі рет шертіңі";
  events.get("onInputHelperInput")({text:"шертіңі"});
  assert.equal(items[0].text,"шертіңіз");assert.equal(suffix,"з");
  events.get("onKeyDown")({keyCode:9});
  assert.equal(inserted[0].trimEnd(),"шертіңіз");
});

test("Две опоры выбирают окончание, а точка и перенос разрывают сочетание",()=>{
  const model=vm.runInNewContext(resource("scripts/word-history.js")+";tiltypeWordHistory");
  model.configure("ru",{"доку":JSON.stringify({"составили список":{"документов":7}})},{});
  const choose=before=>model.choose(before,"документ","ru","документы",["документы","документов"],true);
  assert.equal(choose("Мы составили список "),"документов");
  assert.equal(choose("составили. список "),undefined);
  assert.equal(choose("составили\nсписок "),undefined);
  assert.equal(choose("список "),undefined);
});
