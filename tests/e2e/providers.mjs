// Making dialogues with the example provider: no Verbex, no change here.
import path from "node:path";
import { build } from "esbuild";
import { CHARGE, KOREAN_TRANSLATION } from "./answers.mjs";
import { equal, ok, sleep, suite } from "./harness.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");
const ID = "example-text-provider";
const button = (app, text) => app.pressText(".vocab-duet-panel button", text);
const modal = (app, text) => app.pressText(".modal button", text);
const set = (app, settings) =>
  app.run(
    (id, settings) =>
      Object.assign(window.app.plugins.plugins[id].settings, settings),
    ID,
    settings,
  );
const rows = (app) =>
  app.run(() => document.querySelectorAll(".vocab-duet-row").length);
const request = (app) =>
  app.run(
    () => document.querySelector(".vocab-duet-request")?.textContent ?? "",
  );
const openWith = async (app, word) => {
  await app.run(() =>
    window.app.commands.executeCommandById("vocab-duet:open"),
  );
  await app.press(".vocab-duet-search input[type='text']");
  await app.key("a", { mods: ["Ctrl"] });
  await app.key("Backspace");
  await app.type(word);
  await app.key("Enter");
};

await suite(
  "providers",
  {
    plugins: [ROOT, path.join(ROOT, "examples/text-provider")],
    files: {
      "Vocabulary/English/fee.md": "My note.\n",
      "secret/notes.md": "We charge.\n",
      "host.md": "They charge too.\n\n![[secret/notes]]\n",
    },
    pluginData: {
      "vocab-duet": KOREAN_TRANSLATION,
      [ID]: { reply: CHARGE, privateFolders: ["secret"] },
    },
  },
  {
    "the example keeps the contract": async (app) => {
      const { outputFiles } = await build({
        entryPoints: [
          path.join(ROOT, "contracts/text-generation-v1/conformance.ts"),
        ],
        bundle: true,
        write: false,
        format: "iife",
        globalName: "conformance",
      });
      await app.run(`${outputFiles[0].text};window.conformance = conformance;`);
      equal(
        await app.run(
          (id) => window.conformance.checkOffer(window.app.plugins.plugins[id]),
          ID,
        ),
        [],
      );
      const provider = `window.app.plugins.plugins["${ID}"][Symbol.for("obsidian-text-generation.v1")]`;
      equal(
        await app.run(
          `window.conformance.checkRefusals(${provider}, "vocab-duet")`,
        ),
        [],
      );
      await app.run(
        `void window.conformance.checkAnswer(${provider}, "vocab-duet").then((r) => (window.answerProblems = r))`,
      );
      await modal(app, "Send");
      equal(await app.until(() => window.answerProblems), []);
    },

    "makes, checks and saves dialogues": async (app) => {
      await openWith(app, "charge");
      ok((await request(app)).includes("Canned answers"), "model name");
      await button(app, "Make dialogues");
      const shown = await app.until(
        () => document.querySelector(".modal")?.textContent,
      );
      ok(shown.includes("Vocabulary item: charge"), "the exact text");
      await modal(app, "Send");
      await app.until(
        () => document.querySelectorAll(".vocab-duet-row").length === 3,
      );
      await button(app, "Save 3 dialogues");
      await app.until(() =>
        window.app.vault.adapter.exists("Vocabulary/English/charge.md"),
      );
    },

    "a second look shows the saved ones and asks nobody": async (app) => {
      await openWith(app, "fee");
      await openWith(app, "charge");
      await app.until(() =>
        document
          .querySelector(".vocab-duet-saved")
          ?.textContent.includes("청구하다"),
      );
      await sleep(200);
      equal(await app.run(() => !!document.querySelector(".modal")), false);
    },

    "a no of the person changes nothing": async (app) => {
      const before = await rows(app);
      await button(app, "Make dialogues");
      await modal(app, "Do not send");
      await sleep(200);
      equal(await rows(app), before);
      equal(await app.run(() => !!document.querySelector(".modal")), false);
    },

    "cancel stops the request and a late answer is not shown": async (app) => {
      const before = await rows(app);
      await set(app, { delayMs: 1200 });
      await button(app, "Make dialogues");
      await modal(app, "Send");
      await button(app, "Cancel");
      await sleep(1500);
      equal(await rows(app), before);
      await set(app, { delayMs: 0 });
    },

    "an answer after the provider was turned off is not shown": async (app) => {
      const before = await rows(app);
      await set(app, { delayMs: 800 });
      await button(app, "Make dialogues");
      await modal(app, "Send");
      await app.run((id) => window.app.plugins.disablePlugin(id), ID);
      await sleep(1000);
      equal(await rows(app), before);
      await app.run((id) => window.app.plugins.enablePlugin(id), ID);
    },

    "an unreadable answer is shown as it came": async (app) => {
      await openWith(app, "charge");
      await set(app, { reply: "I am sorry, I can only chat.", delayMs: 0 });
      await button(app, "Make dialogues");
      await modal(app, "Send");
      await app.until(() =>
        document
          .querySelector(".vocab-duet-panel")
          .textContent.includes("I am sorry, I can only chat."),
      );
      await set(app, { reply: CHARGE });
    },

    "a word in an embedded note belongs to that note": async (app) => {
      await app.open("host.md", {
        mode: "preview",
        wait: ".markdown-embed-content p",
      });
      const use = async (selector) => {
        await app.run((selector) => {
          const text = window.e2e.leaf().querySelector(selector).firstChild;
          const at = text.data.indexOf("charge");
          getSelection().setBaseAndExtent(text, at, text, at + 6);
          window.app.commands.executeCommandById(
            "vocab-duet:use-selected-word",
          );
        }, selector);
        await button(app, "Make dialogues");
      };
      await use(".markdown-embed-content p");
      await app.until(() =>
        /may not be sent/.test(
          document.querySelector(".vocab-duet-request").textContent,
        ),
      );
      equal(await app.run(() => !!document.querySelector(".modal")), false);
      await use(".markdown-preview-section > .el-p > p");
      await modal(app, "Do not send");
    },

    "a word from a note that may not be sent is not sent": async (app) => {
      await app.open("secret/notes.md", {
        mode: "source",
        wait: ".cm-content",
      });
      await app.run(() => {
        window.app.workspace.activeLeaf.view.editor.setSelection(
          { line: 0, ch: 3 },
          { line: 0, ch: 9 },
        );
        window.app.commands.executeCommandById("vocab-duet:use-selected-word");
      });
      await button(app, "Make dialogues");
      await sleep(300);
      equal(await app.run(() => !!document.querySelector(".modal")), false);
      ok(/not be sent|private/i.test(await request(app)), await request(app));
    },
  },
);
