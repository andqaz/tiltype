## Русский — что нового

TilType AI предлагает продолжения после пробела на русском, казахском и английском. В версии 1.9.20 подсказки учитывают, какой документ обсуждается, кто оплачивает расходы и кто отвечает на вопрос.

- **Русский.** Если ранее написано «Ремонт оплачивает арендатор», после «Затраты на ремонт возлагаются на» плагин предлагает «арендатора». При повторном упоминании документа он также учитывает падеж, например «копию страхового полиса».
- **Қазақша.** На вопрос «Өтінішті жаздыңыз ба?» подсказка продолжает ответ «Иә, бүгін таңертең» формой первого лица «жаздым».
- **English.** После «The buyer covers shipping» плагин может продолжить «Shipping charges are borne by the» словом «buyer».

Со времени публичной версии 1.9.4 окно вариантов стало компактнее, вернулось исправление русско-английской раскладки после пробела, а продолжения учитывают больше примеров из переписки и разговорной речи. **Tab** принимает подсказку. Обработка текста выполняется на компьютере.

В тесте движка с переданным контекстом на 62 новых деловых фразах подходящее слово в нужной форме оказалось первым 40 раз против 19 в 1.9.19. На 276 позициях в опубликованных документах точное следующее слово оказалось первым 66 раз против 67. На 130 бытовых и разговорных примерах число попаданий сохранилось.

**Установка.** Скачайте [tiltype.plugin](https://github.com/andqaz/tiltype/releases/download/v1.9.20/tiltype.plugin), откройте менеджер плагинов ONLYOFFICE Desktop Editors, выберите установку из файла и заново откройте документ.

В редакторе после «При изменении банковских» первым появляется «реквизитов». При вводе через границу абзацев доступность предыдущей реплики зависит от контекста, который передаёт редактор.

![Подсказки «реквизитов», «операций», «счетов»](ru.png)

## Қазақша — жаңалықтар

TilType AI бос орыннан кейін қазақша, орысша және ағылшынша келесі сөзді ұсынады. 1.9.20 нұсқасы іскерлік хат алмасуда сұрақты кім қойғанын және жауапты кім беріп отырғанын ескереді. Мысалы, «Өтінішті жаздыңыз ба?» деген сұраққа «Иә, бүгін таңертең» деп жауап бастағанда, «жаздым» сөзін ұсынады. Орысша мәтінде құжат атауының септігін, ал орысша және ағылшынша шарттарда шығынды қай тарап төлейтінін ескереді.

1.9.4 нұсқасынан бері ұсыныстар терезесі ықшамдалды. Орысша немесе ағылшынша сөзді қате пернетақта жаймасымен тергенде, бос орын басқан соң оны түзету мүмкіндігі қалпына келтірілді. Ұсынысты **Tab** пернесімен қабылдайсыз. Мәтін компьютеріңізде өңделеді.

Үш тілдегі 62 жаңа іскерлік тіркестің 40-ында мағынасы мен тұлғасы сәйкес сөз бірінші шықты. 1.9.19 нұсқасында бұл көрсеткіш 19 болған. Жарияланған құжаттардағы 276 позицияда түпнұсқадағы келесі сөз бірінші орында 66 рет кездесті, ал бұрынғы нұсқада 67 рет болған.

**Орнату.** [tiltype.plugin](https://github.com/andqaz/tiltype/releases/download/v1.9.20/tiltype.plugin) файлын жүктеп, ONLYOFFICE Desktop Editors плагиндер менеджерінен орнатыңыз. Содан кейін құжатты қайта ашыңыз.

Редактордағы мысал. «Шартқа жауапты бөлімнің басшысы қол» дегеннен кейін бірінші ұсыныс — «қояды».

![Қол қою туралы сөйлемдегі ұсыныс](kk.png)

## English — what’s new

TilType AI suggests the next word in English, Kazakh and Russian. Version 1.9.20 uses earlier text to identify who pays a particular expense. For example, after “The buyer covers shipping”, it can complete “Shipping charges are borne by the” with “buyer”. Russian suggestions also account for the case of a referenced document or party. In Kazakh replies, a past-tense verb can change from second person in the question to first person in the answer.

Since the last public release, 1.9.4, the suggestions popup has become more compact, Russian–English keyboard layout correction after a space has returned, and the dictionaries include more conversational and business contexts. Press **Tab** to accept a suggestion. Text is processed locally.

Across 62 new business prompts in the three languages, an accepted word in the correct form ranked first 40 times, up from 19 in 1.9.19. On 276 positions from published documents, exact first-word matches were 66 versus 67. Results on 130 everyday prompts were unchanged.

**Installation.** Download [tiltype.plugin](https://github.com/andqaz/tiltype/releases/download/v1.9.20/tiltype.plugin), install it from a file in the ONLYOFFICE Desktop Editors plugin manager, then reopen the document.

In the editor, “The original is enclosed for your” brings up “records” first. Cross-paragraph suggestions depend on the context supplied by the editor.

![The editor suggests records, help and own](en.png)
