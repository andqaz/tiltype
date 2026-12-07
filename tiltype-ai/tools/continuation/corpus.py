"""Готовит раздельные корпусы продолжения RU, KK и EN из локальных источников.

Сохраняет текст, регистр, реплики и пунктуацию. Одиночные новости не сцепляет
в вымышленные документы. Контрольные документы блокируют совпадающие пассажи.
"""
import argparse
import bz2
import gzip
import hashlib
import json
import re
import tarfile
import unicodedata
import zipfile
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
CACHE = ROOT / ".cache"
SPLITS = CACHE / "tiltype-ai-variants/document-context/expanded-training"
DATA = ROOT / "training-data/continuation"
OUTPUT = ROOT / "dist/continuation"
CODES = {"ru":"rus","kk":"kaz","en":"eng"}
WORDS = re.compile(r"[^\W\d_]+", re.UNICODE)


def records(path):
    """Читает сжатые JSONL без распаковки на диск."""
    with gzip.open(path,"rt",encoding="utf8") as stream:
        yield from map(json.loads,stream)


def digest(text):
    """Идентифицирует нормализованный фрагмент без сохранения второй копии текста."""
    return hashlib.blake2b(text.encode(),digest_size=12).digest()


def external(lang):
    """Возвращает предложения, переводы и упорядоченные диалоги с метками источника."""
    code=CODES[lang]
    for archive in sorted(CACHE.glob(code+"_*.tar.gz")):
        with tarfile.open(archive) as pack:
            name=next(m for m in pack if m.name.endswith("-sentences.txt"))
            for line in pack.extractfile(name):
                yield archive.name.split(".tar")[0],line.decode().partition("\t")[2].strip()
    translations=CACHE/(code+"_sentences.tsv.bz2")
    if translations.exists():
        with bz2.open(translations,"rt",encoding="utf8") as stream:
            for line in stream:
                _,label,text=line.rstrip().split("\t",2)
                if label==code:
                    yield "tatoeba",text
    if lang=="en":
        with zipfile.ZipFile(CACHE/"dialogue-corpora/taskmaster.zip") as z:
            for n in z.namelist():
                if "/data/" in n and n.endswith(".json") and any(t in n for t in ("TM-2-","TM-3-")):
                    for doc in json.loads(z.read(n)):
                        turns=[u["text"] for u in doc["utterances"] if u.get("text")]
                        yield "taskmaster-dialogue","\n".join(turns)
    if lang=="ru":
        import pyarrow.parquet as pq
        for batch in pq.ParquetFile(CACHE/"dialogue-corpora/matreshka-train.parquet").iter_batches(columns=["dialog"]):
            for row in batch.to_pylist():
                if isinstance(row["dialog"],list):
                    yield "matreshka-dialogue","\n".join(s for s in row["dialog"] if isinstance(s,str))


def prepare(lang):
    """Убирает дубликаты и пересечения с проверкой, записывает корпус и его состав."""
    DATA.mkdir(parents=True,exist_ok=True)
    blocked=set()
    for split in ("development","test"):
        for d in records(SPLITS/(split+".jsonl.gz")):
            if d["language"]==lang:
                ws=WORDS.findall(d["text"].casefold())
                blocked.update(" ".join(ws[i:i+10]) for i in range(len(ws)-9))
                blocked.update(" ".join(WORDS.findall(s.casefold())) for s in re.split(r"(?<=[.!?])\s+|\n",d["text"]))
    seen=set()
    stats=Counter()
    counts=Counter()
    def inputs():
        for d in records(SPLITS/"train.jsonl.gz"):
            if d["language"]==lang:
                yield d["source"],d["text"]
        yield from external(lang)
    path=DATA/(lang+".jsonl.gz")
    tmp=path.with_suffix(".tmp")
    with gzip.open(tmp,"wt",encoding="utf8",compresslevel=3) as stream:
        for source,raw in inputs():
            text=unicodedata.normalize("NFC",raw).strip()
            ws=WORDS.findall(text.casefold())
            if len(ws)<3 or "\ufffd" in text or len(text)>180000:
                continue
            normal=" ".join(ws)
            key=digest(normal)
            if key in seen or normal in blocked:
                continue
            if any(" ".join(ws[i:i+10]) in blocked for i in range(len(ws)-9)):
                continue
            latin=sum(1 for w in ws if "a"<=w[0]<="z")
            if (lang=="en" and latin<len(ws)*0.7) or (lang!="en" and latin>len(ws)*0.35):
                continue
            seen.add(key)
            stream.write(json.dumps({"source":source,"text":text},ensure_ascii=False)+"\n")
            stats[source]+=len(ws)
            counts[source]+=1
    tmp.replace(path)
    report={"language":lang,"records":sum(counts.values()),"words":sum(stats.values()),"wordsBySource":stats,"recordsBySource":counts}
    (DATA/(lang+"-manifest.json")).write_text(json.dumps(report,indent=2,ensure_ascii=False),"utf8")
    print(lang,report["records"],report["words"],flush=True)


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("language",choices=CODES)
    prepare(parser.parse_args().language)
