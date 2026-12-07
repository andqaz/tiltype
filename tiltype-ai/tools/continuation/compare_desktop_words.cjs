/**
 * Сравнивает два распакованных настольных релиза на одинаковых позициях набора.
 * Запускает упакованные Worker и WASM и считает совпадения первого слова,
 * нажатия, сэкономленные Tab, и время ответа по каждому языку.
 */
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { performance } = require("node:perf_hooks");

const wordPattern = /^\p{L}+(?:(?:[-'’])\p{L}+)*/u;

/** Запускает Worker с ресурсами релиза и возвращает функцию запроса. */
async function loadRelease(root) {
  let reply;
  const read = name => fs.readFileSync(path.join(root, name));
  const context = vm.createContext({
    TextEncoder, TextDecoder, WebAssembly, postMessage: message => { reply = message; },
  });
  vm.runInContext(read("runtime/worker.js").toString(), context);
  const config = JSON.parse(read("models/config.json"));
  const lexicons = Object.fromEntries(["ru", "kk", "en"].flatMap(language => {
    const file = "models/lexicon-" + language + ".json";
    return fs.existsSync(path.join(root, file)) ? [[language, JSON.parse(read(file))]] : [];
  }));
  await context.onmessage({data: {
    wasm: read("runtime/decoder.wasm"), weights: Uint8Array.from(read("models/writer.fp16")).buffer,
    tokenizer: JSON.parse(read("models/tokenizer.json")), threshold: config.threshold,
    reserveContext: config.reserveContext, lexicon: Object.keys(lexicons).length ? lexicons : undefined,
  }});
  if (!reply?.ready) throw Error(reply?.error ?? "Worker did not start");
  return async row => {
    const history = row.history ?? "";
    const start = performance.now();
    await context.onmessage({data: {
      text: (history ? history.slice(-4096) + "\n" : "") + row.before,
      before: row.before, typed: row.typed, language: "auto",
      history, compact: config.documentCompletion,
    }});
    if (reply.error) throw Error(reply.error);
    return {choices: reply.choices, ms: performance.now() - start};
  };
}

/** Считает экономию только за точное окончание первого слова, без пробела. */
function score(row, result) {
  const expected = (row.typed + row.right).match(wordPattern)?.[0];
  const exact = candidate => {
    if (!candidate) return false;
    const word = candidate.match(wordPattern)?.[0] ?? "";
    return word.length >= row.typed.length + 2 && row.typed + word.slice(row.typed.length) === expected;
  };
  const first = exact(result.choices[0]);
  return {
    first: Number(first), top3: Number(result.choices.some(exact)),
    keys: first ? Math.max(0, expected.length - row.typed.length - 1) : 0,
    shown: Number(result.choices.length > 0), ms: result.ms,
  };
}

/** Агрегирует результаты по группам с единым знаменателем. */
function summarize(rows) {
  const fields = ["first", "top3", "keys", "shown"];
  const times = rows.map(row => row.ms).sort((a,b) => a - b);
  return { positions: rows.length,
    ...Object.fromEntries(fields.map(key => [key, rows.reduce((sum,row) => sum + row[key], 0)])),
    p50ms: Math.round(times[Math.floor((times.length - 1) * 0.5)]),
    p95ms: Math.round(times[Math.floor((times.length - 1) * 0.95)]),
  };
}

/** Читает один или несколько наборов курсоров и печатает сравнение в JSON. */
async function main() {
  const [previous, candidate, ...sources] = process.argv.slice(2);
  const rows = sources.flatMap(source => JSON.parse(fs.readFileSync(source, "utf8")))
    .filter(row => row.typed?.length >= 2 && (row.typed + row.right).match(wordPattern)?.[0].length > row.typed.length);
  if (!rows.length) throw Error("No typed-word positions");
  const [baseline, next] = await Promise.all([loadRelease(previous), loadRelease(candidate)]);
  const results = [];
  for (const row of rows) {
    const oldResult = await baseline(row);
    const newResult = await next(row);
    if (process.env.TILTYPE_BENCHMARK_DETAILS) {
      console.error(JSON.stringify({ typed: row.typed, expected: (row.typed + row.right).match(wordPattern)?.[0],
        old: oldResult.choices, next: newResult.choices }));
    }
    results.push({ language: row.lang, old: score(row, oldResult), next: score(row, newResult) });
  }
  const groups = ["all", ...new Set(results.map(r => r.language))];
  console.log(JSON.stringify(Object.fromEntries(groups.map(group => {
    const subset = results.filter(row => group === "all" || row.language === group);
    return [group, { old: summarize(subset.map(row => row.old)), next: summarize(subset.map(row => row.next)) }];
  })), null, 2));
}

if (require.main === module) {
  main().catch(error => { console.error(error); process.exitCode = 1; });
}

module.exports = {loadRelease};
