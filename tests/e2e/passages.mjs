// Ordinary text in several languages that share their letters, in one note.
import { equal, ok, suite } from "./harness.mjs";
import { offerSpeech, played } from "./speech.mjs";

const NOTE = `한국어 머리말.

> [!vocab-es] español
> La **casa** es [[grande]]. Vivimos aquí.
>
> 이 줄은 내 메모.
>
> Otra línea
> del mismo párrafo.
> 같은 문단에 적은 뜻.
> 🌐 Another **line**.

> [!vocab-fr] français
> Il fait beau ce matin.

> [!vocab-it] La spesa
> ## Al mercato
> - Due mele
>   - {due|tu} pere
> - 🌐 Two apples

> [!vocab-es] casa
> - Q: ¿Dónde está tu casa?
>   - 집이 어디예요?
> - A: Está cerca.
> - 🌐 The house

> [!vocab-ja] 日本語
> {明日|あした}は{休|やす}みです。
`;
const PLAIN = `# Mi día

Hoy es lunes.
Tengo clase.

- uno
- dos

Il pleut.
`;
const PLAY = ".vocab-duet-play";
const SELECT = ".vocab-duet-search select";
const command = (app, id) =>
  app.run(
    (id) => window.app.commands.executeCommandById(`vocab-duet:${id}`),
    id,
  );
const callout = (index) => `.markdown-preview-view .test-${index}`;
/** Gives each callout in the reading view of the open note its own class. */
const number = (app) =>
  app.until(() => {
    const callouts = window.e2e
      .leaf()
      .querySelectorAll(".markdown-preview-view .callout");
    callouts.forEach((element, index) =>
      element.classList.add(`test-${index}`),
    );
    return callouts.length === 5;
  });
const said = async (app) => {
  const [call] = await app.until(
    () => window.played.length > 0 && window.played.splice(0),
  );
  return call.items.map(({ text, lang }) => [lang, text]);
};
const select = (app, from, to = from) =>
  app.run(
    (from, to) => {
      const { workspace } = window.app;
      const leaf = workspace.getMostRecentLeaf();
      workspace.setActiveLeaf(leaf, { focus: true });
      const { editor } = leaf.view;
      editor.setSelection(
        { line: from[0], ch: from[1] },
        { line: to[0], ch: to[1] },
      );
    },
    from,
    to,
  );
const content = (app) =>
  app.run(() => window.app.workspace.activeLeaf.view.editor.getValue());
const choose = async (app, name) => {
  await command(app, "set-language");
  await app.until(() => !!document.querySelector(".prompt-input"));
  await app.type(name);
  await app.until(
    (name) =>
      document
        .querySelector(".suggestion-item.is-selected")
        ?.textContent.includes(name),
    [name],
  );
  await app.key("Enter");
  await app.until(() => !document.querySelector(".prompt-input"));
};
const undo = (app) =>
  app.run(() => window.app.workspace.activeLeaf.view.editor.undo());

await suite(
  "passages",
  {
    files: { "mixed.md": NOTE, "plain.md": PLAIN, "grande.md": "x\n" },
    pluginData: {
      "vocab-duet": {
        translation: "ko",
        languages: ["en", "es", "fr", "ja"].map((code) => ({
          code,
          folder: "",
        })),
      },
    },
  },
  {
    "each passage is read in its own language": async (app) => {
      await offerSpeech(app, "es");
      await app.open("mixed.md", { mode: "preview", wait: PLAY });
      await number(app);
      await app.press(`${callout(0)} .callout-title ${PLAY}`);
      equal(await said(app), [
        ["es", "La casa es grande."],
        ["es", "Vivimos aquí."],
        ["es", "Otra línea del mismo párrafo."],
      ]);
      await app.run(() => window.speak({ type: "finished" }));
      await app.press(`${callout(1)} .callout-title ${PLAY}`);
      equal(await said(app), [["fr", "Il fait beau ce matin."]]);
      await app.run(() => window.speak({ type: "finished" }));
      const buttons = await app.run(
        (play) =>
          [
            ...window.e2e
              .leaf()
              .querySelectorAll(".markdown-preview-view .callout"),
          ].map((element) => element.querySelectorAll(play).length),
        PLAY,
      );
      // The title, and each paragraph, item or line if there is more than one.
      equal(buttons, [3, 1, 4, 3, 1]);
      await app.press(`${callout(2)} .callout-title ${PLAY}`);
      equal(await said(app), [
        ["it", "Al mercato"],
        ["it", "Due mele"],
        ["it", "due pere"],
      ]);
      await app.run(() => window.speak({ type: "finished" }));
    },

    "a translation in a paragraph is not marked as the language of the passage":
      async (app) => {
        const languages = () =>
          app.run(
            (selector) =>
              [
                ...document.querySelector(selector).querySelectorAll("strong"),
              ].map((element) => [
                element.textContent,
                element.closest("[lang]").lang,
              ]),
            callout(0),
          );
        equal(await languages(), [
          ["casa", "es"],
          ["line", ""],
        ]);
      },

    "strict line breaks: a line is still a line": async (app) => {
      const strict = (on) =>
        app.run((on) => {
          window.app.vault.setConfig("strictLineBreaks", on);
          window.app.workspace.activeLeaf.view.previewMode.rerender(true);
        }, on);
      await strict(true);
      await app.until(() => {
        const [first] = window.e2e
          .leaf()
          .querySelectorAll(".markdown-preview-view .callout");
        return first?.querySelector("button") && !first.querySelector("br");
      });
      await number(app);
      await app.press(`${callout(0)} .callout-title ${PLAY}`);
      equal(
        (await said(app)).map(([, text]) => text),
        [
          "La casa es grande.",
          "Vivimos aquí.",
          "Otra línea del mismo párrafo.",
        ],
      );
      await app.run(() => window.speak({ type: "finished" }));
      await strict(false);
      await app.until(() =>
        window.e2e.leaf().querySelector(".markdown-preview-view .callout br"),
      );
      await number(app);
    },

    "one paragraph: it is marked while it is read, and its button stops it":
      async (app) => {
        const paragraph = `${callout(0)} .callout-content ${PLAY}`;
        await app.press(paragraph);
        const call = await app.until(
          () => window.played.length > 0 && window.played[0],
        );
        equal(
          call.items.map(({ text }) => text),
          ["La casa es grande.", "Vivimos aquí."],
        );
        const marked = () =>
          app.run(() =>
            [...document.querySelectorAll(".vocab-duet-playing")].map(
              (element) => element.innerText.trim().slice(0, 12),
            ),
          );
        for (const { id } of call.items) {
          await app.run(
            (itemId) => window.speak({ type: "item-start", itemId }),
            id,
          );
          equal(await marked(), ["La casa es g"]);
        }
        await app.press(paragraph);
        ok(await app.run(() => window.played[0].stopped), "not stopped");
        equal(await marked(), []);
        await app.run(() => window.played.splice(0));
      },

    "readings in a passage are shown and spoken": async (app) => {
      await app.press(`${callout(4)} .callout-title ${PLAY}`);
      const [{ items }] = await played(app);
      equal(items[0].text, "明日は休みです。");
      equal(items[0].lang, "ja-JP");
      equal(items[0].pronunciation.segments[0], {
        text: "明日",
        reading: "あした",
      });
      await app.run(() => window.speak({ type: "finished" }));
    },

    "turned off, the note looks as before": async (app) => {
      const left = await app.run(async (play) => {
        const { plugins } = window.app;
        await plugins.disablePlugin("vocab-duet");
        const leaf = window.e2e.leaf();
        const count = (s) =>
          leaf.querySelectorAll(`.callout ${s}, .callout${s}`).length;
        const seen = [count(play), count("[lang]"), count("[data-vocab-line]")];
        await plugins.enablePlugin("vocab-duet");
        return seen;
      }, PLAY);
      equal(left, [0, 0, 0]);
      await offerSpeech(app, "es");
    },

    "in the editor the command reads the passage at the cursor": async (
      app,
    ) => {
      await app.open("mixed.md", { mode: "live", wait: ".cm-content" });
      await select(app, [13, 3]);
      await command(app, "play-word");
      equal(await said(app), [["fr", "Il fait beau ce matin."]]);
      await app.run(() => window.speak({ type: "finished" }));
      await select(app, [5, 2]);
      await command(app, "play-word");
      equal(
        (await said(app)).map(([lang]) => lang),
        ["es", "es", "es"],
      );
      await app.run(() => window.speak({ type: "finished" }));
      await select(app, [0, 0]);
      await command(app, "play-word");
      equal(await app.run(() => window.played.length), 0);
    },

    "the command puts a paragraph into a passage, and one undo takes it back":
      async (app) => {
        await app.open("plain.md", { mode: "live", wait: ".cm-content" });
        await select(app, [2, 4], [2, 6]);
        await choose(app, "Spanish");
        equal(
          await content(app),
          PLAIN.replace(
            "Hoy es lunes.\nTengo clase.",
            "> [!vocab-es] español\n> Hoy es lunes.\n> Tengo clase.",
          ),
        );
        await undo(app);
        equal(await content(app), PLAIN);
        // A language that is not one of the learning languages.
        await select(app, [8, 0]);
        await choose(app, "Brazilian Portuguese");
        ok(
          (await content(app)).endsWith(
            "> [!vocab-pt-BR] português (Brasil)\n> Il pleut.\n",
          ),
          await content(app),
        );
        await undo(app);
        await select(app, [8, 0]);
        await choose(app, "French");
        ok(
          (await content(app)).endsWith(
            "> [!vocab-fr] français\n> Il pleut.\n",
          ),
          await content(app),
        );
        // Again inside it: another language, and then none.
        await select(app, [9, 4]);
        await choose(app, "Spanish");
        ok(
          (await content(app)).endsWith("> [!vocab-es] español\n> Il pleut.\n"),
          await content(app),
        );
        await select(app, [9, 4]);
        await choose(app, "Remove");
        equal(await content(app), PLAIN);
      },

    "a selected word is looked up in the language of its callout": async (
      app,
    ) => {
      await app.open("mixed.md", { mode: "live", wait: ".cm-content" });
      const language = async () => {
        await command(app, "use-selected-word");
        await app.until((s) => !!document.querySelector(s), [SELECT]);
        return app.run((s) => document.querySelector(s).value, SELECT);
      };
      const at = (line, word) => {
        const ch = NOTE.split("\n")[line].indexOf(word);
        return select(app, [line, ch], [line, ch + word.length]);
      };
      await at(13, "beau");
      equal(await language(), "fr");
      await at(22, "casa");
      equal(await language(), "es");
      await at(3, "casa");
      equal(await language(), "es");
      // Reading view: the same by the rendered text.
      await app.open("mixed.md", { mode: "preview", wait: PLAY });
      await number(app);
      await app.run((selector) => {
        const walker = document.createTreeWalker(
          document.querySelector(`${selector} .callout-content`),
          NodeFilter.SHOW_TEXT,
        );
        let text = walker.nextNode();
        while (!text.data.includes("beau")) text = walker.nextNode();
        const range = document.createRange();
        range.setStart(text, text.data.indexOf("beau"));
        range.setEnd(text, text.data.indexOf("beau") + 4);
        getSelection().removeAllRanges();
        getSelection().addRange(range);
      }, callout(1));
      equal(await language(), "fr");
      const saved = await app.run(
        async () =>
          JSON.parse(
            await window.app.vault.adapter.read(
              ".obsidian/plugins/vocab-duet/data.json",
            ),
          ).language,
      );
      ok(saved !== "fr", `saved ${saved}`);
    },
  },
);
