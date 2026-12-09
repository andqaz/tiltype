# TilType AI 1.9.20

## Русский

[Что нового в 1.9.20 — примеры и скриншоты](docs/releases/1.9.20/README.md)

TilType AI 1.9.20 дополняет слова и фразы в ONLYOFFICE на русском, казахском и английском. Подсказку можно принять клавишей **Tab**. Текст обрабатывается на вашем компьютере.

- **Окончания по контексту.** После «на моем сто…» плагин предлагает «столе». Одно и то же начало «поез…» даёт разные формы в сочетаниях «к дальней поездке» и «отменили дальнюю поездку».
- **Подсказки запоминают ваш выбор.** Если дважды набрать «Сәлем достар», в следующий раз после «Сәлем» плагин предложит «достар». Он также учитывает варианты, принятые по Tab. По умолчанию обучение действует в открытом документе. Выберите «На этом компьютере» в настройках, чтобы использовать привычные выражения в других документах.
- **Меньше случайных продолжений.** После короткого «Привет» плагин больше не подставляет «бот». Если однозначного продолжения нет, он ждёт следующего слова. Для выбора между русским и казахским учитываются и соседние слова.

Проверка пунктуации в контекстном меню пропускает абзацы длиннее 8 000 символов. Ограничение относится только к проверке абзаца.

**Установка.** Скачайте файл `tiltype.plugin` из этого релиза, откройте менеджер плагинов ONLYOFFICE Desktop Editors и выберите установку из файла. После обновления заново откройте документ.

## Қазақша

[1.9.20 нұсқасындағы жаңалықтар мен скриншоттар](docs/releases/1.9.20/README.md#қазақша--жаңалықтар)

TilType AI 1.9.20 ONLYOFFICE редакторында қазақша, орысша және ағылшынша сөздер мен тіркестерді толықтырады. Ұсынысты енгізу үшін **Tab** пернесін басыңыз. Мәтін компьютеріңізде өңделеді.

- **Мәтінге сай сөз тұлғасы.** Орысша «поез…» деп тергенде алдыңғы сөздерге қарай «к дальней поездке» немесе «отменили дальнюю поездку» деген нұсқа ұсынылады.
- **Өзіңіз жиі қолданатын тіркестер.** «Сәлем достар» деп екі рет терсеңіз, келесі жолы «Сәлем» сөзінен кейін плагин «достар» сөзін ұсынады. Tab арқылы таңдаған сөздеріңіз де ескеріледі. Әдепкіде плагин ашық құжатта ғана үйренеді. Үйренген тіркестерді басқа құжаттарда қолдану үшін баптаулардан «Осы компьютерде» режимін таңдаңыз.
- **Орынсыз ұсыныстар азайды.** «Привет» сөзінен кейін «бот» ұсынылмайды. Қысқа сәлемдесуден кейін қай сөздің келуі ықтимал екені белгісіз болса, плагин келесі сөзді теруіңізді күтеді. Қазақша мен орысшаны ажырату үшін көршілес сөздер де ескеріледі.

Мәтінмәндік мәзірдегі тыныс белгілерін тексеру ұзындығы 8 000 таңбадан асатын абзацтарды өткізіп жібереді. Бұл шек абзацты тексеруге ғана қатысты.

**Орнату.** Осы шығарылымнан `tiltype.plugin` файлын жүктеп алыңыз. ONLYOFFICE Desktop Editors плагиндер менеджерінен файлдан орнатуды таңдап, жүктелген файлды көрсетіңіз. Жаңартқаннан кейін құжатты қайта ашыңыз.

## English

[What’s new in 1.9.20, with screenshots](docs/releases/1.9.20/README.md#english--whats-new)

TilType AI 1.9.20 completes words and phrases in English, Kazakh and Russian in ONLYOFFICE. Press **Tab** to accept a suggestion. Text is processed on your computer.

- **Word endings follow the surrounding text.** In Russian, typing the same prefix yields different forms in “к дальней поездке” and “отменили дальнюю поездку”.
- **Suggestions learn from your writing.** Type “Hello team” twice and the next time you type “Hello”, the plugin suggests “team”. It also learns from suggestions you accept with Tab. By default, learning applies to the open document. Select “On this computer” in settings to reuse familiar expressions across documents.
- **Fewer guesses after greetings.** After a short greeting such as “Hello”, the plugin waits for more input when there is no clear continuation. Nearby words also help it distinguish Russian from Kazakh.

The context menu skips punctuation checks for paragraphs longer than 8,000 characters. This limit applies only to paragraph checking.

**Installation.** Download `tiltype.plugin` from this release. Open the plugin manager in ONLYOFFICE Desktop Editors, choose installation from a file and select the package. Reopen your document after updating.

## Build

Run `python tools/package_desktop.py` to package [desktop](desktop) as `dist/tiltype.plugin`. See the [dictionary sources](desktop/DICTIONARY-NOTICE.md) and [training notices](desktop/TRAINING-NOTICE.md).
