# Dictionary sources

Russian inflection data in the desktop lexicon is adapted from the
[OpenCorpora dictionary](https://opencorpora.org/dict.php), distributed under
[CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/).
TilType extracts lemmas and grammatical features using pymorphy3 and
pymorphy3-dicts-ru 2.4.417150.4580142. The derived grammar table uses the same license.

The frequency lists are adapted from the Leipzig Corpora Collection, Leipzig
University ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)).
English and Russian also use the 2018 English and Russian 50k lists by Hermit Dave
from [FrequencyWords](https://github.com/hermitdave/FrequencyWords), derived from
OpenSubtitles2018. The resulting English and Russian lists are distributed under
[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).
The Kazakh list is distributed under CC BY 4.0.

- English — [eng_news_2024_300K](https://downloads.wortschatz-leipzig.de/corpora/eng_news_2024_300K.tar.gz), [eng_news_2023_300K](https://downloads.wortschatz-leipzig.de/corpora/eng_news_2023_300K.tar.gz)
- Russian — [rus_news_2024_300K](https://downloads.wortschatz-leipzig.de/corpora/rus_news_2024_300K.tar.gz), [rus_news_2023_300K](https://downloads.wortschatz-leipzig.de/corpora/rus_news_2023_300K.tar.gz)
- Kazakh — [kaz_news_2020_30K](https://downloads.wortschatz-leipzig.de/corpora/kaz_news_2020_30K.tar.gz), [kaz_wikipedia_2021_300K](https://downloads.wortschatz-leipzig.de/corpora/kaz_wikipedia_2021_300K.tar.gz), [kaz_wikipedia_2016_300K](https://downloads.wortschatz-leipzig.de/corpora/kaz_wikipedia_2016_300K.tar.gz)

Adaptations: lowercase, retain single words of at least four letters in the
respective alphabet, merge case variants, combine normalized frequencies,
rank by frequency, and retain up to 150,000 words per language.

## Next-word prediction models

- News and Wikipedia sentences from the Leipzig Corpora Collection archives
  listed above ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)).
  Additional phrases come from
  [eng_wikipedia_2016_300K](https://downloads.wortschatz-leipzig.de/corpora/eng_wikipedia_2016_300K.tar.gz),
  [rus_wikipedia_2021_300K](https://downloads.wortschatz-leipzig.de/corpora/rus_wikipedia_2021_300K.tar.gz),
  [kaz_wikipedia_2014_300K](https://downloads.wortschatz-leipzig.de/corpora/kaz_wikipedia_2014_300K.tar.gz),
  and [kaz_wikipedia_2010_100K](https://downloads.wortschatz-leipzig.de/corpora/kaz_wikipedia_2010_100K.tar.gz).
  The 2014 archive also contributes to the Kazakh sentence-start model.
  Further context entries use
  [eng_news_2024_100K](https://downloads.wortschatz-leipzig.de/corpora/eng_news_2024_100K.tar.gz),
  [rus_news_2024_100K](https://downloads.wortschatz-leipzig.de/corpora/rus_news_2024_100K.tar.gz),
  and [kaz_wikipedia_2021_100K](https://downloads.wortschatz-leipzig.de/corpora/kaz_wikipedia_2021_100K.tar.gz).
- English, Russian, and Kazakh sentences from the [Tatoeba Project and its contributors](https://tatoeba.org/en/downloads)
  ([CC BY 2.0 FR](https://creativecommons.org/licenses/by/2.0/fr/)).
- Kazakh television news from [KazNERD](https://github.com/IS2AI/KazNERD/tree/bd4333d0f5952b9fafb2ef2ac2fefa0ad3c0333f),
  by Rustem Yeshpanov, Yerbolat Khassanov and Huseyin Atakan Varol
  ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)).

TilType deduplicates sentences, counts recurring sequences, and retains one
likely continuation per context of one to six words. Sentence-start contexts
are counted separately. TilType adds a small
set of common written phrases. Separate fallback tables cover weaker contexts,
pairs of words separated by one or two words, and continuations learned from word endings.
The English and Russian fallback tables also use the most recent pair with an
earlier word. The Kazakh table combines the preceding word with the ending
of the most recent word. For all three languages, a separate fallback combines
the ending of the preceding word with the most recent word, using the Tatoeba
sentences and the KazNERD sentences for Kazakh. The installation
ships the resulting prediction tables with this attribution.

Reference: Dirk Goldhahn, Thomas Eckart, and Uwe Quasthoff, *Building Large
Monolingual Dictionaries at the Leipzig Corpora Collection: From 100 to 200
Languages*, LREC 2012. [Paper](https://aclanthology.org/L12-1154/)

## Spelling dictionaries and engine

The unmodified `.aff` and `.dic` files in `dictionaries/hunspell/` are from
ONLYOFFICE Desktop Editors 10.0.0.169. Source files are available in the
[ONLYOFFICE dictionaries repository](https://github.com/ONLYOFFICE/dictionaries).
The English license files and the Russian and Kazakh dictionary notices are
included with each dictionary.

The WebAssembly engine is distributed via
[hunspell-asm 4.0.2](https://github.com/kwonoj/hunspell-asm/tree/v4.0.2).
The [Hunspell source code](https://github.com/hunspell/hunspell) and the
[WebAssembly build sources](https://github.com/kwonoj/docker-hunspell-wasm)
are available upstream. Hunspell is distributed under GNU LGPL v3, using its LGPL 2.1-or-later option.
See `licenses/Hunspell.license` and `3rd-Party.txt`. The JS bindings and
[emscripten-wasm-loader 3.0.3](https://www.npmjs.com/package/emscripten-wasm-loader/v/3.0.3)
use MIT. Nano ID's license is in `licenses/NanoID.license`.

## Thematic phrase tables

The RU, KK and EN topic tables contain aggregate counts of short continuations
from the expanded TilType training corpus (Wikipedia contributors, GNOME user
documentation and translations, Taskmaster, OpenAssistant, Matreshka and ISSAI
Kazakh Speech Corpus 2) and the Leipzig collections credited above. Russian and
English use the 100K news samples from 2024, the 300K news samples from 2023
and 2024, and the 300K Wikipedia samples (Russian 2021, English 2016).
Kazakh uses the 30K news sample from 2020 and the 300K Wikipedia samples from
2014, 2016 and 2021, plus the 100K Wikipedia samples from 2010 and 2021.
The tables also use Tatoeba sentences and additional dialogue and transcript
records from Taskmaster, OpenAssistant, Matreshka and KSC2, as credited above
and in TRAINING-NOTICE.md. Counts are grouped by 58 topics. Identical records count
once and each record contributes at most once to each sequence per topic. See TRAINING-NOTICE.md
for the dialogue and Wikipedia source credits.

The Kazakh phrase index also includes two-word continuations after a one- or
two-word context, counted from the same Kazakh training sources. Each distinct
context and outcome contributes at most once per record. The frequency estimate
includes observations where a segment ended before a full continuation.
