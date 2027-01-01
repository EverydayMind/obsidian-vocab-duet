// Everything that has to work with this plugin alone.
import { AKU, CHARGE, KOREAN_TRANSLATION } from "./answers.mjs";
import { equal, ok, sleep, suite } from "./harness.mjs";

const PANEL = ".vocab-duet-panel";
const command = (app, id) =>
  app.run(
    (id) => window.app.commands.executeCommandById(`vocab-duet:${id}`),
    id,
  );
const button = (app, text) => app.pressText(`${PANEL} button`, text);
const clear = async (app, selector) => {
  await app.press(selector);
  await app.key("a", { mods: ["Ctrl"] });
  await app.key("Backspace");
};
const find = async (app, word) => {
  await clear(app, ".vocab-duet-search input[type='text']");
  await app.type(word);
  await app.key("Enter");
};
const paste = async (app, answer) => {
  await button(app, "Paste answer");
  await app.press(".vocab-duet-request textarea");
  await app.type(answer);
  await button(app, "Check answer");
  await app.until(() => !!document.querySelector(".vocab-duet-row"));
};
const choose = (app, target) =>
  app.press(`.vocab-duet-save input[type="radio"][value="${target}"]`);
const text = (app, selector) =>
  app.run((s) => document.querySelector(s)?.textContent ?? null, selector);
const exists = (app, path) =>
  app.run((p) => window.app.vault.adapter.exists(p), path);

/** Takes the saved dialogues out of a note, so that they are new again. */
const forget = async (app, path) => {
  await app.run(
    (p) =>
      window.app.vault.process(window.app.vault.getFileByPath(p), () => "-"),
    path,
  );
  await find(app, "charge");
};

await suite(
  "without-ai",
  {
    pluginData: { "vocab-duet": KOREAN_TRANSLATION },
    files: {
      "diary.md":
        "# Diary\n\nA line of mine that stays.\n\n- a list\n- without an end",
      "crlf.md": "# Windows\r\n\r\nOld lines.\r\n",
      "open-code.md": "```js\nconst open = true;\n",
      "words.md": "We charge a small fee.\n",
    },
  },
  {
    "a selected word opens the panel and sends nothing": async (app) => {
      await app.open("words.md", { mode: "source", wait: ".cm-content" });
      await app.run(() => {
        const { editor } = window.app.workspace.activeLeaf.view;
        editor.setSelection({ line: 0, ch: 3 }, { line: 0, ch: 9 });
      });
      await command(app, "use-selected-word");
      await app.until((p) => !!document.querySelector(p), [PANEL]);
      equal(
        await app.run(
          () =>
            document.querySelector(".vocab-duet-search input[type='text']")
              .value,
        ),
        "charge",
      );
      const buttons = await app.run(() =>
        [...document.querySelectorAll(".vocab-duet-request button")].map(
          (b) => b.textContent,
        ),
      );
      ok(!buttons.includes("Make dialogues"), buttons.join());
      ok(buttons.includes("Copy request"), buttons.join());
    },

    "copies a request that has the word and the format": async (app) => {
      await app.run(() => {
        window.copied = null;
        navigator.clipboard.writeText = async (text) => {
          window.copied = text;
        };
      });
      await button(app, "Copy request");
      const copied = await app.until(() => window.copied);
      ok(copied.includes("Vocabulary item: charge"), "word");
      ok(copied.includes('"headwords"'), "format");
      ok(!copied.includes("small fee"), "text around the word was sent");
    },

    "a pasted answer becomes a new note": async (app) => {
      await paste(app, CHARGE);
      equal(
        await app.run(
          () => document.querySelectorAll(".vocab-duet-row").length,
        ),
        3,
      );
      await app.press(".vocab-duet-row input[type='checkbox']", 1);
      await choose(app, "new");
      const path = await app.run(
        () =>
          document.querySelector(".vocab-duet-save input[type='text']").value,
      );
      equal(path, "Vocabulary/English/charge.md");
      await button(app, "Save 2 dialogues");
      await app.until((p) => window.app.vault.adapter.exists(p), [path]);
      const note = await app.read(path);
      ok(note.startsWith("> [!vocab-en] charge\n"), note.slice(0, 80));
      ok(note.includes("> - 💡 (배터리를) 충전하다"), "second usage");
      ok(!note.includes("new screen"), "an unselected dialogue was saved");
    },

    "undo of a new note asks, then moves it to the trash": async (app) => {
      await button(app, "Undo");
      await app.until(() => !!document.querySelector(".modal"));
      await app.press(".modal .mod-cta, .modal .mod-warning");
      await app.until(
        async (p) => !(await window.app.vault.adapter.exists(p)),
        ["Vocabulary/English/charge.md"],
      );
    },

    "adds to the open note and keeps what is there": async (app) => {
      await app.open("diary.md", { mode: "source", wait: ".cm-content" });
      const before = await app.read("diary.md");
      const cursor = () =>
        app.run(() => {
          const { view } = window.app.workspace
            .getLeavesOfType("markdown")
            .find((l) => l.view.file?.path === "diary.md");
          return view.editor.getCursor();
        });
      await app.run(() =>
        window.app.workspace
          .getLeavesOfType("markdown")[0]
          .view.editor.setCursor({ line: 2, ch: 3 }),
      );
      const place = await cursor();
      await find(app, "charge");
      await paste(app, CHARGE);
      await choose(app, "current");
      await button(app, "Save 3 dialogues");
      await app.until(async () =>
        (await window.app.vault.adapter.read("diary.md")).includes("[!vocab"),
      );
      const after = await app.read("diary.md");
      ok(after.startsWith(`${before}\n\n> [!vocab-en] charge\n`), after);
      equal(
        await app.run(() =>
          window.app.workspace
            .getLeavesOfType("markdown")
            .find((l) => l.view.file?.path === "diary.md")
            .view.editor.getValue(),
        ),
        after,
      );
      equal(await cursor(), place, "cursor after the save");
      await button(app, "Undo");
      await app.until(
        async (b) => (await window.app.vault.adapter.read("diary.md")) === b,
        [before],
      );
      equal(await cursor(), place, "cursor after the undo");
    },

    "does not undo after the note was edited": async (app) => {
      await paste(app, CHARGE);
      await choose(app, "current");
      await button(app, "Save 3 dialogues");
      await app.until(async () =>
        (await window.app.vault.adapter.read("diary.md")).includes("[!vocab"),
      );
      await app.run(async () => {
        const { view } = window.app.workspace
          .getLeavesOfType("markdown")
          .find((l) => l.view.file?.path === "diary.md");
        view.editor.replaceRange("My own words. ", { line: 2, ch: 0 });
        await view.save();
      });
      const edited = await app.read("diary.md");
      await button(app, "Undo");
      await app.until(() => !!document.querySelector(".notice"));
      equal(await app.read("diary.md"), edited);
      // The notice slides over the panel, where the next case presses.
      await app.until(() => {
        const notice = document.querySelector(".notice");
        notice?.click();
        return !notice;
      });
    },

    "a note that changed after the preview is not written": async (app) => {
      await forget(app, "diary.md");
      await app.open("words.md", {
        mode: "preview",
        wait: ".markdown-preview-view p",
      });
      await paste(app, CHARGE);
      await choose(app, "current");
      await app.at(`${PANEL} .vocab-duet-save button`);
      await app.run(() =>
        window.app.vault.adapter.write(
          "words.md",
          "Changed by another device.\n",
        ),
      );
      await sleep(600);
      // Whether the plan was made again or the save is refused, the text of
      // the other device has to be there afterwards.
      await button(app, "Save 3 dialogues");
      await sleep(600);
      const note = await app.read("words.md");
      ok(note.startsWith("Changed by another device.\n"), note.slice(0, 60));
    },

    "keeps the line ends of a closed Windows note": async (app) => {
      await forget(app, "words.md");
      await app.run(async () => {
        await window.app.workspace
          .getLeaf(false)
          .openFile(window.app.vault.getFileByPath("crlf.md"), {
            state: { mode: "preview" },
          });
      });
      await paste(app, CHARGE);
      await choose(app, "current");
      await button(app, "Save 3 dialogues");
      await app.until(async () =>
        (await window.app.vault.adapter.read("crlf.md")).includes("[!vocab"),
      );
      const note = await app.read("crlf.md");
      ok(!/[^\r]\n/.test(note), "a line ends without CR");
    },

    "what is saved is not offered again": async (app) => {
      await paste(app, CHARGE);
      equal(
        await app.run(() =>
          [
            ...document.querySelectorAll(
              ".vocab-duet-row input[type='checkbox']",
            ),
          ].map((box) => box.checked),
        ),
        [false, false, false],
      );
    },

    "refuses a note that ends inside a code block": async (app) => {
      await forget(app, "crlf.md");
      await app.open("open-code.md", { mode: "source", wait: ".cm-content" });
      const before = await app.read("open-code.md");
      await paste(app, CHARGE);
      await choose(app, "current");
      await sleep(200);
      const said = await text(app, ".vocab-duet-save");
      ok(/code/i.test(said), said);
      equal(await app.read("open-code.md"), before);
    },

    "a saved word is found again without a request, in Japanese too": async (
      app,
    ) => {
      await find(app, "開く");
      await paste(app, AKU);
      await choose(app, "new");
      await button(app, "Save 1 dialogue");
      await app.until(
        (p) => window.app.vault.adapter.exists(p),
        ["Vocabulary/Japanese/開く.md"],
      );
      await find(app, "charge");
      await find(app, "開く");
      await app.until(() =>
        document
          .querySelector(".vocab-duet-saved")
          ?.textContent.includes("열리다"),
      );
      ok(
        await app.run(
          () => !!document.querySelector(".vocab-duet-saved ruby rt"),
        ),
        "no furigana",
      );
      await paste(app, AKU);
      equal(
        await app.run(
          () =>
            document.querySelector(".vocab-duet-row input[type='checkbox']")
              .checked,
        ),
        false,
        "a dialogue that is already saved",
      );
    },

    "an answer that is cut off keeps the whole dialogues": async (app) => {
      await find(app, "charge");
      await paste(app, CHARGE.slice(0, CHARGE.indexOf("Did you")));
      equal(
        await app.run(
          () => document.querySelectorAll(".vocab-duet-row").length,
        ),
        2,
      );
    },

    "leaves nothing behind when it is turned off": async (app) => {
      equal(await exists(app, "Vocabulary/Japanese/開く.md"), true);
      const left = await app.run(async () => {
        const { plugins } = window.app;
        for (let i = 0; i < 20; i++) {
          await plugins.disablePlugin("vocab-duet");
          await plugins.enablePlugin("vocab-duet");
        }
        await plugins.disablePlugin("vocab-duet");
        return [
          document.querySelectorAll(
            '[class*="vocab-duet"]:not(.markdown-rendered *)',
          ).length,
          Object.keys(window.app.commands.commands).filter((id) =>
            id.startsWith("vocab-duet:"),
          ).length,
        ];
      });
      equal(left, [0, 0]);
    },
  },
);
