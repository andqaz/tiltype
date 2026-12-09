# Changelog

## 1.9.20

- Use previously mentioned documents and expense payers in business correspondence and contracts. Russian suggestions account for case and Kazakh replies for verb person.
- Rank recurring phrases using Russian, Kazakh and English business lexicons and extended document context.
- See the [multilingual release notes and screenshots](../docs/releases/1.9.20/README.md) for examples, installation and evaluation results.

## 1.9.10

- Rank opening suggestions with utterance-initial counts in all three languages. Preserve strongly supported contextual forms and agree singular and plural Kazakh replies with the speaker.

## 1.9.9

- Rank next-word suggestions using inflected word forms from everyday Russian, Kazakh and English text.

## 1.9.8

- Fit the suggestion popup to visible alternatives and their text.
- Cross-check Russian dialogue suggestions against independent sentence usage.

## 1.9.7

- Restore automatic Russian-English keyboard layout correction after a space in the desktop editor and expose its preference.

## 1.9.6

- Use repeated word pairs from distinct contexts in the current document for Russian, Kazakh and English next-word suggestions.
- Stop a generated suggestion when the same word repeats three times.
- Match Kazakh progressive auxiliary verbs to the explicit subject in conversational suggestions.

## 1.9.5

- Adapt Kazakh word predictions to conversational turns with a small dialogue-trained output layer.

- Rank next words using corpus evidence from up to three preceding words in Kazakh, Russian and English.
- Refine punctuation suggestions and distinguish repeated context-menu entries by position and nearby text.
- List English, Russian and Kazakh in the plugin language metadata and document the paragraph checking limit.

## 1.9.4

- Enable learning from typed words and accepted suggestions in the desktop package, with optional local profile storage.
- Use corpus evidence after short prompts and completed words to stabilize Kazakh and Russian language selection.

## 1.9.3

- Use Russian case, number and gender agreement to select inflected words in context.
- Favor well-supported continuations of the last two words while the prefix is being typed.

## 1.9.2

- Prioritize terms repeated in the document when their surrounding words or repeated usage support the completion.
- Show frequency-ranked word forms directly when typing at the start of a sentence with enough dictionary matches.

## 1.9.1

- Rank word completions using conversational frequencies and transitions learned for Russian, Kazakh and English.
- Normalize sentence-initial case when scoring context. Require a dictionary or document match for generated word endings.

## 1.9.0

- While a word is being typed, match its prefix against offline word forms and rank candidates using the surrounding text.
- Reuse words from the document and preserve the case already typed. Only offer endings that save at least one keystroke with Tab.
- Keep phrase prediction available after a space on Russian, Kazakh, English and mixed-language documents.

## 1.8.1

- Tab accepts one word at a time or the entire suggestion, according to the editor setting.
- Repeated Tab presses retain the selected phrase while the editor confirms each insertion.
- Updated the shared offline Russian, Kazakh and English model using a mix of editorial text and speech.

## 1.7.0

- Unified dictionary and neural predictions in TilType AI. Choose word completion,
  phrase completion or the experimental GRU phrase decoder in settings.
- Added thematic phrase suggestions across 24 topics in Russian, Kazakh and English.
- Added an optional floating formatting toolbar for selected text in Document Editor.

- Added Marketplace metadata, screenshots and third-party license notices.
- Updated the settings dialog to use plugin-local events.

- Changed suggestion acceptance to Tab and synced the key hint with the highlighted option.
- Improved phrase suggestions using local completion context and earlier document text.

- Fixed layout correction losing its result when next-word prediction was enabled.
- Expanded detection of three-letter words typed in the wrong layout.

- Added offline fallback predictions for rare phrases and unseen words.
- Expanded prediction contexts to six preceding words and learned sentence starts separately.
- Added over 137,000 measured sentence-start contexts across all three languages.
- Added 1,174 contexts found by pooling the counts of case variants.
- Added 73,807 fallback contexts based on pairs separated by one word.
- Added 35,635 fallback contexts based on pairs separated by two words.
- Added 79,136 fallback contexts selected separately for English, Russian, and Kazakh.
- Added 71,331 phrases from additional Wikipedia corpora.
- Added 68,869 Wikipedia contexts, including reserve phrases for English and Russian
  and precise phrases from a further Kazakh archive.

## 1.6.0

- Expanded offline next-word prediction to over 500,000 contexts and added
  matching based on up to three previous words.
- Added conversational and educational sentences from Tatoeba and Kazakh
  television news from KazNERD to the training data.

## 1.5.0

- Added optional offline next-word prediction in text documents, with Tab to insert.

## 1.4.1

- Added the Marketplace language manifest, user guide and screenshots.
- Documented third-party dependencies and the LGPL distribution of Hunspell.
- Updated the settings window to use plugin-local events.

## 1.4.0

- Introduced the TilType name and light, dark and Marketplace icons.
- Added a Marketplace description in English, Kazakh and Russian.

## 1.3.3

- Added Escape to skip the current word's autocorrection or revert the latest
  correction at the caret.

## 1.3.0

- Added mixed-language spell-check tagging and optional punctuation fixes in the
  context menu.

## 1.2.0

- Integrated offline Hunspell dictionaries and added keyboard navigation.
- Improved correction of consecutive words typed in the wrong keyboard layout.
