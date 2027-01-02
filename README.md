# Vocab Duet

[한국어 설명서](README.ko.md)

For language learners who want to see how words are used in conversation. Look up a word and get short dialogues that use it the way people really talk. Keep the good ones in your notes, then review them by reading and listening.

- One word, each of its uses on its own: _charge_ as "to bill", as "to recharge" and as "a fee".
- Every dialogue has two lines, usually a question and an answer, a translation of both, the situation and, for Japanese, furigana.
- What you keep is plain Markdown in your vault. It stays readable without the plugin.
- Choose an AI service and model, or copy the request into an AI chat.

## Install

Requires Obsidian 1.11.5 or later.

1. Download `main.js`, `manifest.json` and `styles.css` from the latest release, or build them as described in [Development](#development).
2. Copy the three files to `<Vault>/.obsidian/plugins/vocab-duet/`.
3. Restart Obsidian and turn on **Vocab Duet** in **Settings → Community plugins**.

## Use

1. Select a word in a note and run the command **Use selected word**, or open the panel and type one. You can also type a word in your translation language to find equivalent expressions.
2. Dialogues that you already saved appear first. Looking up a word never asks an AI.
3. Choose 3 or about 10 new dialogues and get them in one of two ways:
   - **Make dialogues** sends the request directly to the selected AI service and model. To see the request and confirm it each time, turn off **Send without asking** in the settings.
   - **Copy request** puts the request on the clipboard. Paste it into any AI chat, then bring the answer back with **Paste answer**.
4. Check the draft. Edit a line, or clear the ones you do not want. Dialogues that you already have are marked.
5. Choose a new note, the end of the open note or the end of another note. The panel shows the exact text that will be added. **Save** writes it, and **Undo** takes it back as long as the note has not been changed since.

## Settings

Use **Add language** to pick a language by name or enter a tag such as `pt-BR`. Each learning language has its own save folder. Leave a folder blank to save at the vault root and search the whole vault. Removing a language leaves its notes available for playback. To find saved dialogues in notes outside these folders too, use **Look through all notes again**.

**Translation language** controls the translations, meanings, parts of speech and situations in new dialogues. It follows Obsidian’s language by default. Voice availability depends on your speech plugin.

## Notes

Vocab Duet saves plain Markdown callouts with a language tag, such as `vocab-en` or `vocab-pt-BR`.

| Sign     | Meaning                                                                               |
| -------- | ------------------------------------------------------------------------------------- |
| 📖       | Headword                                                                              |
| 🔊       | Pronunciation for the reader                                                          |
| 📢       | Text for the speech plugin to say                                                     |
| 🧩       | Part of speech                                                                        |
| 💡       | Meaning                                                                               |
| 📝       | Usage note                                                                            |
| 🎬       | Situation and start of a dialogue, with an optional scene icon such as ☕             |
| 👩 👨 🧑 | Speaker and line. 🧑 leaves the choice of voice open. The first line is the question. |
| 🌐       | Translation of the preceding line                                                     |

You can also type a note without emoji. The callout title is the headword. Questions, answers and translations are list items that start with `-`, and a translation is indented under its line.

```markdown
> [!vocab-en] charge
>
> - Q: Do you charge extra?
>   - 추가 요금이 있나요?
> - A: Yes, it's fifty cents.
```

### Passages

Many languages share the same letters, so a speech plugin cannot always tell them apart. Put text that is not a dialogue into a Vocab Duet callout to give it a language. Each callout has its own, so one note can hold several languages.

In the editor, place the cursor in a paragraph or select several paragraphs, run the command **Set language of selected text** and choose the language. Your learning languages come first, but you can choose any other. To change or remove the language of a whole callout, run the command again inside it. You can also type the callout yourself:

```markdown
> [!vocab-es] español
> La casa es grande. Vivimos aquí desde 2019.

> [!vocab-fr] français
> Il fait beau ce matin.
```

In reading view, use ▶ to play a paragraph, a list item or the whole passage. In the editor, run **Play word or passage**. Text mostly in other letters, such as your own remark in Korean in a Spanish callout, is left out. **Use selected word** looks up the word in the language of the callout if that is one of your learning languages.

### Review

In the note, ▶ plays one line, one dialogue or everything for the word. Commands hide the translations and the furigana; a click shows a single hidden translation.

Listening needs a speech plugin, such as [Selection Aloud](https://github.com/everydaymind/obsidian-selection-aloud) or, on Windows and Android, [Voices via Edge](https://github.com/everydaymind/obsidian-voices-via-edge). Everything else works without one.

## Connect to an AI service

In **Vocab Duet → AI**, choose **Add AI service**. For a service that uses an API key, follow the link in its settings row, then create or select a secret with Obsidian’s secret picker. When you have a connection, choose a **Model** in settings or in the panel. The picker searches all connected services and puts recently used models first. For compatible servers you can enter the model ID by hand.

| AI service               | What you need                                    | Where requests go                                                              |
| ------------------------ | ------------------------------------------------ | ------------------------------------------------------------------------------ |
| ChatGPT plan             | Sign in to ChatGPT on desktop and allow plan use | `api.openai.com`. Sign-in uses `auth.openai.com` and returns to this computer. |
| OpenRouter               | API key                                          | `openrouter.ai`                                                                |
| OpenAI                   | API key                                          | `api.openai.com`                                                               |
| Anthropic (Claude)       | API key                                          | `api.anthropic.com`                                                            |
| Google Gemini            | API key                                          | `generativelanguage.googleapis.com`                                            |
| Ollama                   | Server address                                   | `http://localhost:11434/v1` by default                                         |
| LM Studio                | Server address, and an API key if required       | `http://localhost:1234/v1` by default                                          |
| OpenAI-compatible server | Server address and an API key if required        | The address you enter                                                          |

Obsidian Keychain stores API keys and ChatGPT account details and tokens on the device. Vocab Duet saves AI service names, addresses and secret names in its synced settings. On another device, create a secret with the same name. The model, recent models and the speech plugin are chosen per device. Removing the ChatGPT plan also deletes its account details from this device. Use copy and paste if you have no AI service connected.

A ChatGPT plan request uses your plan’s allowance. **Manage usage** opens your usage settings. API-key calls use the account and billing terms for that key. **Cancel** stops Vocab Duet from waiting for the answer. The AI service may still process the request and count or charge for it.

**Reasoning effort** in the settings is **Low** at first. Models that reason before they answer are faster this way. If the dialogues contain too many mistakes, choose **Medium** or **High**, or **Model default** to leave it to the model. The setting applies to the ChatGPT plan, OpenAI, Claude and Gemini, and to models on OpenRouter, but only if the model reasons by default. For Ollama, LM Studio and your own server, set the effort there. The panel shows how long you have been waiting.

### On a phone

API-key services work on phones and tablets. The ChatGPT plan works only on a computer. To use Ollama, LM Studio or another server on your computer, add an **OpenAI-compatible server** with the computer’s network address, such as `http://192.168.0.2:11434/v1`, and let that server accept connections from your network. A speech plugin must support mobile to play dialogues on a phone.

## What goes where

The panel shows which service or address gets the request. When you choose **Make dialogues**, Vocab Duet sends the word and its instructions at once, or after you confirm if **Send without asking** is off. It also sends the usages and situations that you saved for this word, so that you get new ones. The panel lists them under **Tell the AI what I already have**, which is on until you turn it off. Nothing else from your notes is sent. Opening the model list asks each connected service for its models. With a **Reasoning effort** other than **Model default**, Vocab Duet also reads OpenRouter’s list before the request if it does not know yet whether your model reasons by default. Requests to an `http` address on another device are not encrypted.

AI answers can contain mistakes. Check a dialogue before you learn it.

## For plugin developers

Text in the learned language has a `lang` attribute in rendered notes, and the callout type carries the same tag in Markdown.

- [`contracts/speech-playback-v1`](contracts/speech-playback-v1/README.md): offer your speech plugin.

## Development

```
npm ci
npm run check      # types, lint, format, tests, build
npm run test:e2e   # real Obsidian with its own vault and profile (Windows)
```

## License

[MIT](LICENSE)
