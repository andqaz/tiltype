# Additional corpora for TilType AI Phrases

Candidate packages use the corpora below for additional training or
to extract evidence for multiword suggestions.
The importer splits turns into sentences, filters formatting and contact
details, removes duplicates, and excludes normalized sentences found in
the existing held-out test partitions. The package includes quantized
model weights. The corpus archives, transcripts, and audio stay outside
the package.

- **English** — Taskmaster 1–4, Google LLC. The authors include Bill
  Byrne, Karthik Krishnamoorthi, Chinnadhurai Sankar, Saravanan Ganesh,
  Arvind Neelakantan, Amit Dubey, Kyu-Young Kim and Andy Cedilnik.
  Each release is under the [Creative Commons Attribution 4.0
  International License](https://creativecommons.org/licenses/by/4.0/).
  [Taskmaster release](https://github.com/google-research-datasets/Taskmaster/tree/d92cb6af3005f1dc09c39e75e7daf4a04905e00b).
- **Russian and English** — OpenAssistant Conversations, LAION and
  contributors. We use the reviewed, non-synthetic messages. Licensed
  under the [Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0).
  [OpenAssistant release](https://huggingface.co/datasets/OpenAssistant/oasst1/tree/fdf72ae0827c1cda404aff25b6603abec9e3399b).
- **Russian** — Matreshka by zjkarina, synthetic dialogues from the
  training split. Licensed under the [Creative Commons Attribution 4.0
  International License](https://creativecommons.org/licenses/by/4.0/).
  [Matreshka release](https://huggingface.co/datasets/zjkarina/matreshka/tree/13ca8409e2750e77fc249c0fa07a79d85089834b).
- **Kazakh** — Our product uses ISSAI Kazakh Speech Corpus 2
  (https://doi.org/10.48342/m90y-aj02), which is available under a Creative
  Commons Attribution 4.0 International License. Saida Mussakhojayeva,
  Yerbolat Khassanov and Huseyin Atakan Varol, Interspeech 2022.
  Text is read from the [Parquet mirror](https://huggingface.co/datasets/diaslmb/KSC2/tree/916e65e49f4659c144c618c479fb9f035ea82b89).

## Profiles for document suggestions

The language profiles store counts of endings after a preceding word. The
document-type profiles also store term weights and counts of short
continuations. Both use separate training documents from the following cached
sources.

- **Russian, Kazakh and English** — Wikipedia contributors, 2023-11-01
  dumps. The dataset card lists CC BY-SA 3.0 and GFDL.
  [Wikimedia dataset release](https://huggingface.co/datasets/wikimedia/wikipedia/tree/b04c8d1ceb2f5cd4588862100d08de323dccfbaa).
- **Russian and Kazakh** — Kazakhstan Legal Corpus by kurumikz, listed under
  ODC Attribution. [Parallel corpus release](https://huggingface.co/datasets/kurumikz/kazakhstan_legal_corpus/tree/0af10cc914303272ce482c32a8e04673269c77a5).
- **English** — EUR-Lex subset of LexGLUE by the CoAStaL NLP Group, listed
  under CC BY 4.0. [LexGLUE release](https://huggingface.co/datasets/coastalcph/lex_glue/tree/c23fdff1a6bf74e0e1a71cb86f1e781d37da888c).
- **Conversation and transcripts** — The sampled Taskmaster, Matreshka and
  KSC2 releases listed above. For these profiles the source documents retain
  their original turn order and are split by document before training.

## Next-word frequency tables

The desktop runtime combines its shared Transformer with continuation counts for
one to three preceding words. Each language table uses the local training split
of the 2023-11-01 Wikimedia data credited above and approximately two million
additional words from existing training records. The Kazakh table uses KSC2
utterances. English uses ordered dialogue turns and OpenAssistant. Russian
uses ordered dialogue turns, OpenAssistant and Tatoeba sentences. Source
attributions are listed above and in DICTIONARY-NOTICE.md. The tables retain
counts and the most frequent next words. Development and test article splits
are excluded when building these tables.

## Kazakh conversational adapter

The local desktop candidate includes a rank-32 output adapter trained on
9,027 lines from the training movies of the Kazakh portion of OPUS
OpenSubtitles v2024, 4,089 Tatoeba sentences and 74 lines from the project's
authored conversations. The dialogue transition table also uses deduplicated
KSC2 utterances. The style profile contrasts dialogue with the Kazakh training
split of the Wikimedia corpus described above. The shared Transformer weights
are frozen. The adapter is linked to their SHA-256 digest.
[OPUS OpenSubtitles v2024](https://opus.nlpl.eu/OpenSubtitles/v2024/)
· [Kazakh source archive](https://object.pouta.csc.fi/OPUS-OpenSubtitles/v2024/raw/kk.zip).

## Everyday next-word counts

The Russian and English tables use distinct clauses from Tatoeba. The English
table also includes Taskmaster dialogue, and the Kazakh table uses Tatoeba,
KSC2 and the training movies of OPUS OpenSubtitles. The learner counts complete
word forms after adjacent and separated context words. The shared Transformer
weights are unchanged. See the source and licence notices above.

## Opening words in dialogue

The turn-opening table counts utterance-initial sequences in distinct Tatoeba
sentences, KSC2 utterances, Taskmaster dialogue, OpenAssistant training
threads and the Kazakh OpenSubtitles training movies. Entries retain the
sample size and counts for the most frequent alternatives. The wording of
evaluation dialogues is not supplied to the trainer.

## Spoken word forms

The punctuation-aware tables use reviewed Russian OpenAssistant replies,
English Taskmaster-1 Wizard-of-Oz turns and Kazakh OpenSubtitles training
movies. Each entry requires occurrences in at least three distinct threads,
dialogues or films. The trainer reserves whole threads and dialogues by ID
and uses the previously reserved movie split for Kazakh.

## Alternative spoken word forms

The spoken-options tables count full word forms across distinct utterances.
They use the OpenAssistant, Taskmaster and OpenSubtitles sources above. For
Kazakh, additional short utterances with conversational markers are selected
from the existing KSC2 training data, alongside Kazakh Tatoeba training
sentences. The MCSKL evaluation transcripts are excluded from training and
from this package.

## Dialogue anchor counts

The context tables combine training dialogues from OpenAssistant, Taskmaster
and OpenSubtitles with Tatoeba training sentences and conversational Kazakh
KSC2 utterances. They count inflected words across distinct clauses. MCSKL
is used for evaluation only.

The clause-leader and topic tables use the full training sentences from
Tatoeba, and for Kazakh also KSC2 utterances and training films. Topic
statistics link word families within a five-word window. No token from the
MCSKL evaluation material is included in these tables.

Household continuation tables count inflected words and short contexts in the existing training split. Russian noun frames combine attested adjective and noun lemmas with their governing preposition. Topic labels are shared between the trainer and the desktop Worker.

Business continuation tables combine counts from the existing language corpora with Russian and Kazakh official texts from Adilet (Civil Code, Labour Code and records management rules) and English FAR parts 4, 32, 43 and 46 from Acquisition.gov. The training manifest lists the source URLs and checksums.

Office topic and skip-context counts also use Adilet V1900018889 (Russian and Kazakh) and FAR parts 42 and 49. Russian terminology is inflected at training time with pymorphy3 and the OpenCorpora dictionary. The desktop engine uses the resulting form tables.
