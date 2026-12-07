/** Проверяет ширину списка, сохранение документного приоритета и конкуренцию
 * вариантов с одинаковым первым подсловом в экспериментальном поиске TilType.
 */
const {test} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const beam = fs.readFileSync(path.join(__dirname,"../tools/continuation/phrase_beam.js"),"utf8");
const setup = `
const pieces = ["","","","","",""," a"," red"," blue"," box"," bag","."];
const logits = new Float32Array(pieces.length);
const first = pieces.map((_,i)=>i===6);
const wordBoundary = pieces.map((_,i)=>i>=6 || i===2);
const tokenizer = {encode:()=>[], decode:ids=>ids.map(i=>pieces[i]).join("")};
const words = /[a-z]+/gu;
const language = text => text ? 2 : -1;
function forward(ids) {
  logits.fill(-100);
  const last = ids.at(-1);
  for(const id of ({1:[6],6:[7,8],7:[9,10],8:[9,10],9:[2],10:[2]})[last] ?? [2]) logits[id]=10;
}
`;
const {search,rank} = new Function(setup + beam + ";return {search:searchPhraseBeam,rank:rankPhraseBeam}")();
test("Пути с общим первым токеном дают разные трёхсловные кандидаты",()=>{
  const pool = search("x");
  assert.ok(pool.includes("a red box") && pool.includes("a blue bag"));
  assert.deepEqual(search(""),[]);
});
test("Документ сохраняет приоритет, а список ограничен тремя разными вариантами",()=>{
  assert.deepEqual(rank(["our plan","a"],["a red box","a blue box"],"our plan"),["our plan","a red box","a blue box"]);
  assert.deepEqual(rank(["a","another"],["a red box","a blue bag"],""),["a red box","a","a blue bag"]);
});
