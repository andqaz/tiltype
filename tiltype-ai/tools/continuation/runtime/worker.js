/** Рабочий поток локального Transformer. Веса загружаются один раз на документ. */
let engine, tokenizer, logits, snippet, cutoff, useLexicon;
let cached = [];
let reserveContext = false;
const words = /\p{L}+(?:[-’']\p{L}+)*/gu;
const stop = /[.!?…]+[»”"') ]*/u;
/** Проверяет контракт с WASM перед созданием представлений памяти. */
function decoderExports(exports) {
  const {memory, weight_count, weight_address, snippet_address, logits_address, step, detect} = exports;
  if (!(memory instanceof WebAssembly.Memory) ||
      typeof weight_count !== "function" || typeof weight_address !== "function" ||
      typeof snippet_address !== "function" || typeof logits_address !== "function" ||
      typeof step !== "function" || typeof detect !== "function") {
    throw Error("Invalid decoder exports");
  }
  return {memory, weight_count, weight_address, snippet_address, logits_address, step, detect,
    dialogue_count:exports.dialogue_count, dialogue_address:exports.dialogue_address, dialogue_scale:exports.dialogue_scale};
}
function guess(ids) {
  const tail=ids.slice(-8);
  snippet.set(tail);
  engine.detect(tail.length);
  const values=Array.from(logits.slice(0,3));
  const max=Math.max(...values);
  return [values.indexOf(max), 1/values.reduce((s,v)=>s+Math.exp(v-max),0)];
}
function language(text) {
  let terms=(text.split(/[.!?…\n]/u).pop().match(words)||[]).slice(-4);
  if (!terms.length) return -1;
  const ascii=w=>/^[\x00-\x7f]+$/.test(w);
  const last=terms[terms.length-1];
  while (terms.some(w=>ascii(w)!==ascii(last))) terms.shift();
  const single=guess(tokenizer.encode(" "+last));
  if (/[әғқңөұүһі]/iu.test(terms.join(" "))) return 1;
  const pred=terms.length === 1 ? single : guess(tokenizer.encode(" "+terms.join(" ")));
  return pred[1]<.80 || terms.length===1 && single[1]<.94 && !ascii(last) && !/[әғқңөұүһі]/iu.test(last) ? -1 : pred[0];
}
function forward(row) {
  let pos=0;
  while(pos < row.length-1 && row[pos]===cached[pos]) pos++;
  const classify = row[0] === 4 && conversationStrength > 0 ? 2 : 1;
  for (;pos<row.length;pos++) engine.step(row[pos], pos, pos === row.length-1 ? classify : 0);
  cached=row;
}
/** Генерирует фразу или останавливается после первого слова при наборе префикса. */
function candidate(text,preferred,typed,excluded,wordOnly=false) {
  const lang=["ru","kk","en"].indexOf(preferred);
  const active=lang<0 ? language(text+typed) : lang;
  if(active<0) return [];
  const partial=typed.toLowerCase();
  const allowed=partial ? first.map((possible,i)=>{
    if(!possible) return false;
    const candidate=initialPieces[i];
    return candidate.length>0 && (partial.startsWith(candidate)||candidate.startsWith(partial));
  }) : first;
  // Оставляем место для генерации, чтобы сдвиг окна на каждом подслове
  // не сбрасывал весь KV-кэш длинного префикса.
  const prefix=[1,...tokenizer.encode(text.trimEnd())];
  const input=reserveContext ? prefix.slice(-96) : prefix, generated=[];
  let ended=false, confident;
  for(let step=0;step<32;step++) {
    forward([3+active,...input.slice(-127)]);
    let best=-Infinity, id=2;
    for(let i=0;i<logits.length;i++){
      if(i<2 || (i>=3 && i<6) || (!step && (!allowed[i] || excluded.has(i)))) continue;
      if(logits[i]>best){best=logits[i];id=i;}
    }
    if(!step) {
      if(!Number.isFinite(best)) return [];
      excluded.add(id);
    }
    let sum=0;
    for(let i=2;i<logits.length;i++) if((i===2||i>=6) && (step||allowed[i])) sum+=Math.exp(logits[i]-best);
    const token=tokenizer.decode([id]), prefix=tokenizer.decode(generated);
    if (wordOnly && step && wordBoundary[id] && /\p{L}$/u.test(prefix)) {
      const word=prefix.trimStart();
      return word.toLowerCase().startsWith(partial) && /^\p{L}+$/u.test(word) ? [word] : [];
    }
    // Запоминаем последнюю уверенную границу, не запуская генератор повторно.
    if(step && confident===undefined && tokenizer.tokens[id].startsWith("Ġ") &&
       1/sum<.30 && /\p{L}/u.test(prefix)) confident=prefix.trim();
    if(id===2 || step && ((tokenizer.tokens[id].startsWith("Ġ") && 1/sum<cutoff && /\p{L}/u.test(prefix)) ||
                           (/^[.!?…]+[»”"')]*$/u.test(token) && 1/sum<.65))){ended=true;break;}
    generated.push(id);input.push(id);
    if(/[.!?…\n]/u.test(tokenizer.decode(generated))){ended=true;break;}
  }
  let value=tokenizer.decode(generated);
  if(!value.startsWith(" ")) return [];
  value=value.trimStart().split("\n")[0];
  const terminal=stop.exec(value);
  if(terminal) value=value.slice(0,terminal.index+terminal[0].length);
  else if(!ended) value=value.slice(0,Math.max(0,value.lastIndexOf(" ")));
  const terms=[...value.matchAll(words)];
  if(!terms.length || (active===2 ? /\p{Script=Cyrillic}/u : /[a-z]/i).test(terms[0][0])) return [];
  if(terms.length>12) value=value.slice(0,terms[12].index);
  if(confident && value.startsWith(confident) && confident.length<value.trim().length) {
    if(terms.length>=3 && (confident.match(words)||[]).length<3) {
      if(terms.length>3) value=value.slice(0,terms[2].index+terms[2][0].length).split(/[,;:]/u)[0].trimEnd();
    } else value=confident;
  }
  return value.toLowerCase().startsWith(partial) && value.trim().length>partial.length ? [value.trim()] : [];
}
function suggest(text,preferred,typed="") {
  const excluded=new Set();
  const choices=candidate(text,preferred,typed,excluded);
  // Неудачное завершение первой ветви ещё допускает другое целое слово.
  // Пустое множество означает, что язык или начальный токен не определён.
  if(!choices.length && (typed || !excluded.size)) return typed ? completeWord(text,preferred,typed) : [];
  if (!typed && preferred === "kk" && useLexicon) {
    const wordHead = option => option.toLowerCase().match(/^\p{L}+/u)?.[0];
    const heads = new Set(choices.map(wordHead));
    for (const option of completeWord(text, preferred, "", 96, true)) {
      if (!heads.has(wordHead(option))) choices.push(option);
      heads.add(wordHead(option));
      if (choices.length === 3) break;
    }
  }
  for(let i=0;i<2 && choices.length<3;i++) {
    const [option]=candidate(text,preferred,typed,excluded);
    if(option && !choices.includes(option)) choices.push(option);
  }
  if(typed) {
    // Пока пользователь набирает слово, однословный вариант заканчивается на букве.
    const cleaned=choices.map(option=>{
      const match=/^(\p{L}+)[\p{P}\s]*$/u.exec(option);
      return match ? match[1] : option;
    }).filter(option=>option.length>typed.length);
    return cleaned.length ? [...new Set(cleaned)] : completeWord(text,preferred,typed);
  }
  return choices;
}
let first, wordBoundary, initialPieces;
onmessage=async ({data})=>{
  try {
    if(data.wasm){
      const module=await WebAssembly.instantiate(data.wasm,{env:{tanhf:Math.tanh,expf:Math.exp}});
      engine=decoderExports(module.instance.exports);
      const raw=new Uint16Array(data.weights);
      if(raw.length!==engine.weight_count()) throw Error("Invalid model size");
      const table=Float32Array.from({length:65536},(_,i)=>{
        const exp=i>>10&31,m=i&1023;
        return (i>>15?-1:1)*(exp===0 ? m*2**-24 : (1+m/1024)*2**(exp-15));
      });
      const memory=engine.memory.buffer;
      const weights=new Float32Array(memory,engine.weight_address(),raw.length);
      for(let i=0;i<raw.length;i++) weights[i]=table[raw[i]];
      snippet=new Uint32Array(memory,engine.snippet_address(),8);
      tokenizer=new WriterTokenizer(data.tokenizer.model);
      logits=new Float32Array(memory,engine.logits_address(),tokenizer.tokens.length);
      first=tokenizer.tokens.map((s,i)=>s.startsWith("Ġ") && /^(?:\p{L}|�|$)/u.test(tokenizer.decode([i]).trimStart()));
      initialPieces=tokenizer.tokens.map((_,i)=>tokenizer.decode([i]).trimStart().toLowerCase());
      wordBoundary=tokenizer.tokens.map((raw,i)=>i===2 || raw.startsWith("Ġ") || /^[\s\p{P}]/u.test(tokenizer.decode([i])));
      cutoff=data.threshold;
      reserveContext=data.reserveContext===true;
      useLexicon=Boolean(data.lexicon);
      if (useLexicon) configureLexicalCompletion(data.lexicon);
      loadConversationAdapter(data.lexicon?.kk?.dialogue);
      postMessage({id:data.id,ready:true});
    }else {
      const typed=data.typed || "";
      conversationStrength = typed || !conversationProfile ? 0 : conversationGain(data.before ?? data.text, conversationProfile);
      if (conversationStrength > 0) engine.dialogue_scale(conversationStrength);
      if (typed && useLexicon) {
        const choices=lexicalCompletion(data.text,data.before ?? data.text,data.language,typed,data.history);
        postMessage({id:data.id,choices});
        return;
      }
      // У короткой реплики могут быть только общие кириллические буквы.
      // Начальное казахское местоимение и язык предыдущей строки дают две опоры.
      const before = data.before ?? data.text;
      const continuedKazakh = !typed && useLexicon && (!data.language || data.language === "auto") &&
        continuesKazakh(before, data.history, writerLexicons);
      const preferred = continuedKazakh ? "kk" : data.language;
      const neural=!typed && useLexicon
        ? contextualNextWords(data.text,before,preferred,data.history)
        : suggest(data.text,data.language,typed);
      let agreePrior;
      if (!typed && (!data.language || data.language === "auto" || data.language === "kk")) {
        if (/(?:^|[.!?…,:;\n])\s*(?:мен|біз|сен|сіз|сендер|сіздер)\s/iu.test(before)) {
          agreePrior = agreeKazakhProgressive;
        } else if (useLexicon && data.history && /п\s+$/u.test(before)) {
          // Копирование сказуемого из вопроса происходит после ранжирования.
          // Та же проверка лица нужна и при вставке из истории.
          const terms = before.toLowerCase().split(/[.!?…,:;\n]/u).at(-1).trim().split(/\s+/u);
          const inferred = impliedKazakhAuxiliary(terms,data.history);
          if (inferred) agreePrior = (_, options) => {
            const stem = /^(?:жатыр|отыр|жүр|тұр)/u.exec(options[0])?.[0];
            return stem && inferred.startsWith(stem) ? [inferred] : options;
          };
        }
      }
      let wordLanguage = typed || !data.compact || !neural.some(value => value.length === 1) ? "" :
        writerLanguages.includes(preferred) ? preferred : writerLanguages[language(before)];
      if (wordLanguage === "ru" && neural.some(value => value.length > 1)) {
        const terms = before.toLowerCase().match(/(?:\p{L}+[ \t]+){1,3}$/u)?.[0].trim().split(/\s+/u) ?? [];
        const evidence = nextWordEvidence(writerLexicons.ru?.nextWords ?? {}, terms);
        const leading = evidence?.options[0];
        if (!data.history || !leading || leading.share < .20 || leading.word.toLowerCase() !== neural[0]) wordLanguage = "";
      }
      const choices=data.compact ? compactChoices(neural,data.history || "",data.before || "",typed,agreePrior,wordLanguage) : neural;
      postMessage({id:data.id,choices});
    }
  } catch(error) {postMessage({id:data.id,error:String(error)});}
};
