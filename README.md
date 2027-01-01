# Vocab Duet

[한국어 설명서](README.ko.md)

For language learners who want to see how words are used in conversation. Look up a word and get short dialogues that use it the way people really talk. Keep the good ones in your notes, then review them by reading and listening.

- One word, each of its uses on its own: _charge_ as "to bill", as "to recharge" and as "a fee".
- Every dialogue has two lines, usually a question and an answer, a translation of both, the situation and, for Japanese, furigana.
- What you keep is plain Markdown in your vault. It stays readable without the plugin.
- You choose the AI: another plugin of yours, or any chat that you copy the request into.

## Install

Requires Obsidian 1.8.7 or later.

1. Download `main.js`, `manifest.json` and `styles.css` from the latest release, or build them as described in [Development](#development).
2. Copy the three files to `<Vault>/.obsidian/plugins/vocab-duet/`.
3. Restart Obsidian and turn on **Vocab Duet** in **Settings → Community plugins**.

## Use

1. Select a word in a note and run the command **Use selected word**, or open the panel and type one. You can also type a word in your translation language to find equivalent expressions.
2. Dialogues that you already saved appear first. Looking up a word never asks an AI.
3. Choose 3 or about 10 new dialogues and get them in one of two ways:
   - **Make dialogues** sends the request to the AI plugin that is shown there.
   - **Copy request** puts the request on the clipboard. Paste it into any AI chat, then bring the answer back with **Paste answer**.
4. Check the draft. Edit a line, or clear the ones you do not want. Dialogues that you already have are marked.
5. Choose a new note, the end of the open note or the end of another note. The panel shows the exact text that will be added. **Save** writes it, and **Undo** takes it back as long as the note has not been changed since.

## Settings

Use **Add language** to pick a language by name or enter a tag such as `pt-BR`. Each learning language has its own save folder. Leave a folder blank to save at the vault root and search the whole vault. Removing a language leaves its notes available for playback.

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

You can also type a note without emoji. The callout title supplies the headword, and an indented line under a question or answer supplies its translation.

```markdown
> [!vocab-en] charge
>
> - Q: Do you charge extra?
>   - 추가 요금이 있나요?
> - A: Yes, it's fifty cents.
```

### Review

In the note, ▶ plays one line, one dialogue or everything for the word. Commands hide the translations and the furigana; a click shows a single hidden translation.

Listening needs a speech plugin, such as [Selection Aloud](https://github.com/everydaymind/obsidian-selection-aloud). Everything else works without one.

### Which AI plugins work

The ones that offer [`text-generation-v1`](contracts/text-generation-v1/README.md). One of them is [Verbex](https://github.com/everydaymind/obsidian-verbex) from version 0.20.0 (desktop only), which shows you every request and asks before it sends it. The plugin finds them by itself and lists them in its settings. The login, the key and the model stay with the AI plugin.

If you have none, copy and paste works with every AI service.

### On a phone

The panel, copying and pasting, saving, reviewing and hiding work on phones and tablets. An AI plugin or a speech plugin has to support mobile itself. This has been tested with the mobile mode of the desktop app, not on a real phone.

## What is sent

Nothing is sent without your click. A request contains the word, the instructions for the dialogues and, if you leave it on, the uses and situations that you already saved for this word. The panel lists them before you send. Your notes are not sent.

AI answers can contain mistakes. Check a dialogue before you learn it.

## For plugin developers

- [`contracts/text-generation-v1`](contracts/text-generation-v1/README.md): offer your AI plugin to this one and to others. [`examples/text-provider`](examples/text-provider/README.md) is a small provider to start from, and `conformance.ts` checks yours.
- [`contracts/speech-playback-v1`](contracts/speech-playback-v1/README.md): offer your speech plugin.

## Development

```
npm ci
npm run check      # types, lint, format, tests, build
npm run test:e2e   # real Obsidian with its own vault and profile (Windows)
```

## License

[MIT](LICENSE)
