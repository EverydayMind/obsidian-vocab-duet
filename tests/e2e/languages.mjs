import { equal, ok, suite } from "./harness.mjs";
import { offerSpeech, played } from "./speech.mjs";

const SELECT = ".vocab-duet-search select";
const PLAY = ".markdown-preview-view .vocab-duet-play[data-play='line']";
const PATH = ".vocab-duet-save input[type='text']";
const NOTE = "Study/French/réserver.md";

const FRENCH = JSON.stringify({
  understood: true,
  message_en: "",
  headwords: [
    {
      number: 1,
      word: "réserver",
      reading: "/ʁe.zɛʁ.ve/",
      say: "",
      pos_en: "transitive verb",
      meaning_en: "to reserve (a table)",
      note_en: "",
    },
  ],
  dialogues: [
    {
      headword: 1,
      scene: "restaurant_cafe",
      situation_en: "a diner calling for a table",
      question: {
        text: "Je peux **réserver** pour deux ?",
        en: "Can I **book** for two?",
      },
      answer: { text: "Oui, pour quelle heure ?", en: "Yes, for what time?" },
      asker: "any",
      answerer: "any",
    },
  ],
});

const button = (app, label) => app.pressText(".vocab-duet-panel button", label);
const languages = (app) =>
  app.run(
    (selector) =>
      [...document.querySelector(selector).options].map(
        (option) => option.value,
      ),
    SELECT,
  );

await suite(
  "languages",
  { files: { "welcome.md": "Study a word." } },
  {
    "adds French from settings, copies a request, saves its answer, and plays the note":
      async (app) => {
        await app.run(() =>
          window.app.commands.executeCommandById("vocab-duet:open"),
        );
        await app.until(
          (selector) => !!document.querySelector(selector),
          [SELECT],
        );
        equal(await languages(app), ["ja"]);
        const settings = await app.settings();
        await settings.pressText("button", "Add language");
        await settings.press(".prompt-input");
        await settings.type("French");
        await settings.pressText(".suggestion-item", "French");
        await settings.until(() =>
          [...document.querySelectorAll(".setting-item-name")].some(
            (name) => name.textContent === "French (fr)",
          ),
        );
        await settings.run(() => {
          const row = [...document.querySelectorAll(".setting-item")].find(
            (row) =>
              row.querySelector(".setting-item-name")?.textContent ===
              "French (fr)",
          );
          const input = row.querySelector("input");
          input.id = "french-folder";
          input.value = "Study/French";
          input.dispatchEvent(new Event("input", { bubbles: true }));
        });
        await settings.press("#french-folder");
        await settings.key("a", { mods: ["Ctrl"] });
        await settings.type("Words #2");
        await settings.until(() =>
          document.body.textContent.includes("A folder cannot have this name."),
        );
        await settings.key("Tab");
        equal(
          await settings.run(
            () => document.querySelector("#french-folder").value,
          ),
          "Study/French",
        );
        await app.closeSettings();
        equal(await languages(app), ["ja", "fr"]);
        await app.run((selector) => {
          const select = document.querySelector(selector);
          select.value = "fr";
          select.dispatchEvent(new Event("change"));
          navigator.clipboard.writeText = async (value) => {
            window.copied = value;
          };
        }, SELECT);
        await app.press(".vocab-duet-search input");
        await app.type("réserver");
        await app.key("Enter");
        await button(app, "Copy request");
        const copied = await app.until(() => window.copied);
        ok(copied.includes("English speakers studying French"), copied);
        ok(copied.includes('"meaning_en"'), copied);
        await button(app, "Paste answer");
        await app.press(".vocab-duet-request textarea");
        await app.type(FRENCH);
        await button(app, "Check answer");
        await app.until(
          (selector, path) => document.querySelector(selector)?.value === path,
          [PATH, NOTE],
        );
        await button(app, "Save 1 dialogue");
        await app.until(
          (path) => window.app.vault.adapter.exists(path),
          [NOTE],
        );
        ok(
          (await app.read(NOTE)).startsWith("> [!vocab-fr] réserver"),
          "French callout",
        );
        await offerSpeech(app, "fr");
        await app.open(NOTE, { mode: "preview", wait: PLAY });
        equal(
          await app.run(() =>
            [...document.querySelectorAll(".markdown-preview-view [lang]")].map(
              ({ lang }) => lang,
            ),
          ),
          ["fr", "fr", "fr", "fr"],
        );
        await app.press(PLAY);
        const [call] = await played(app);
        equal(
          call.items.map(({ text, lang }) => [text, lang]),
          [["Je peux réserver pour deux ?", "fr"]],
        );
        await app.run(() => window.speak({ type: "finished" }));
      },

    "follows a folder rename and keeps a note playable when its language is removed":
      async (app) => {
        await app.run(() =>
          window.app.fileManager.renameFile(
            window.app.vault.getFolderByPath("Study"),
            "Review",
          ),
        );
        const moved = "Review/French/réserver.md";
        await app.until(async () => {
          const data = await window.app.vault.adapter.read(
            ".obsidian/plugins/vocab-duet/data.json",
          );
          return (
            JSON.parse(data).languages.find(({ code }) => code === "fr")
              ?.folder === "Review/French"
          );
        });
        const settings = await app.settings();
        await settings.run(() => {
          const row = [...document.querySelectorAll(".setting-item")].find(
            (row) =>
              row.querySelector(".setting-item-name")?.textContent ===
              "French (fr)",
          );
          row.querySelector("button").click();
        });
        await app.closeSettings();
        equal(await languages(app), ["ja"]);
        equal(
          await app.run(
            (selector) => document.querySelector(selector).value,
            SELECT,
          ),
          "ja",
        );
        equal(
          await app.run(() => !!document.querySelector(".vocab-duet-row")),
          false,
        );
        await app.open(moved, { mode: "preview", wait: PLAY });
        await app.press(PLAY);
        const [call] = await played(app);
        equal(call.items[0].lang, "fr");
      },

    "takes settings that another device synced and keeps them on the next save":
      async (app) => {
        const file = ".obsidian/plugins/vocab-duet/data.json";
        const data = JSON.parse(await app.read(file));
        app.write(file, {
          ...data,
          languages: [...data.languages, { code: "it", folder: "Italian" }],
          connections: [{ id: "ollama", kind: "ollama" }],
        });
        await app.until(
          (selector) =>
            [...document.querySelector(selector).options].some(
              ({ value }) => value === "it",
            ),
          [SELECT],
        );
        await app.run((selector) => {
          const select = document.querySelector(selector);
          select.value = "it";
          select.dispatchEvent(new Event("change"));
        }, SELECT);
        await app.press(".vocab-duet-search input");
        await app.type("prenotare");
        await app.key("Enter");
        await app.until(async () => {
          const text = await window.app.vault.adapter.read(
            ".obsidian/plugins/vocab-duet/data.json",
          );
          const { language, connections } = JSON.parse(text);
          return language === "it" && connections[0]?.kind === "ollama";
        });
      },
  },
);
