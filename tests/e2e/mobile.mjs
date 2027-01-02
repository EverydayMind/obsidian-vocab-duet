// Obsidian's own emulation of its mobile app. No phone: a real iPhone or
// Android phone still has to be tried by hand.
import { CHARGE, KOREAN_TRANSLATION } from "./answers.mjs";
import { equal, ok, suite } from "./harness.mjs";

await suite(
  "mobile",
  {
    mobile: true,
    pluginData: {
      "vocab-duet": {
        ...KOREAN_TRANSLATION,
        connections: [{ id: "gemini", kind: "gemini", secret: "test-gemini" }],
      },
    },
    files: { "a.md": "A note.\n" },
  },
  {
    "paste, save and review on a phone": async (app) => {
      await app.open("a.md", { mode: "preview" });
      await app.run(() =>
        window.app.commands.executeCommandById("vocab-duet:open"),
      );
      await app.press(".vocab-duet-search input[type='text']");
      await app.type("charge");
      await app.key("Enter");
      // The synced service has no key on this phone yet.
      await app.atText(".vocab-duet-panel button", "Open settings");
      await app.pressText(".vocab-duet-panel button", "Paste answer");
      await app.press(".vocab-duet-request textarea");
      await app.type(CHARGE);
      await app.pressText(".vocab-duet-panel button", "Check answer");
      await app.until(() => !!document.querySelector(".vocab-duet-row"));
      const layout = await app.run(() => {
        const panel = document.querySelector(".vocab-duet-panel");
        return {
          wide: panel.scrollWidth > panel.clientWidth + 1,
          small: [...panel.querySelectorAll("button")]
            .filter((b) => b.isShown())
            .map((b) => [b.textContent || b.ariaLabel, b.offsetHeight])
            .filter(([, height]) => height < 44),
        };
      });
      equal(layout, { wide: false, small: [] });
      await app.pressText(".vocab-duet-panel button", "Save 3 dialogues");
      await app.until(() =>
        window.app.vault.adapter.exists("Vocabulary/English/charge.md"),
      );
      await app.run(() => window.app.workspace.rightSplit.collapse());
      await app.open("Vocabulary/English/charge.md", {
        mode: "preview",
        wait: ".markdown-preview-view .vocab-duet-play",
      });
      const sizes = await app.run(() =>
        [
          ...document.querySelectorAll(
            ".markdown-preview-view .vocab-duet-play",
          ),
        ].map((b) => [b.offsetWidth, b.offsetHeight]),
      );
      ok(
        sizes.every(([w, h]) => w >= 44 && h >= 44),
        JSON.stringify(sizes.slice(0, 4)),
      );
    },
    "selects an API-key model and generates answers on mobile": async (app) => {
      await app.run((answer) => {
        window.app.secretStorage.setSecret("test-gemini", "mobile-key");
        window.mobileCalls = [];
        window.app.plugins.plugins["vocab-duet"].http = async (request) => {
          window.mobileCalls.push(request);
          if (request.headers.Authorization !== "Bearer mobile-key")
            return { status: 401, text: "{}" };
          const body = request.url.endsWith("/models")
            ? { data: [{ id: "mobile-model" }] }
            : {
                choices: [
                  { finish_reason: "stop", message: { content: answer } },
                ],
              };
          return { status: 200, text: JSON.stringify(body) };
        };
      }, CHARGE);
      const settings = await app.settings();
      await settings.pressText(".setting-item button", "Add AI service");
      await settings.atText(".prompt .suggestion-item", "OpenRouter");
      equal(
        await settings.run(() =>
          [...document.querySelectorAll(".prompt .suggestion-item")].some(
            (item) => item.textContent.includes("ChatGPT"),
          ),
        ),
        false,
      );
      await settings.key("Escape");
      await settings.pressText(".setting-item button", "Choose model");
      await settings.pressText(".prompt .suggestion-item", "mobile-model");
      await app.closeSettings();
      await app.run(() =>
        window.app.commands.executeCommandById("vocab-duet:open"),
      );
      await app.press(".vocab-duet-search input[type=text]");
      await app.key("a", { mods: ["Ctrl"] });
      await app.key("Backspace");
      await app.type("charge");
      await app.key("Enter");
      await app.pressText(".vocab-duet-panel button", "Make dialogues");
      await app.until(() =>
        window.mobileCalls.some((call) =>
          call.url.endsWith("/chat/completions"),
        ),
      );
      await app.until(
        () => document.querySelectorAll(".vocab-duet-row").length === 3,
      );
      const scrolled = () =>
        app.run(
          () =>
            document.querySelector(".vocab-duet-panel").parentElement.scrollTop,
        );
      await app.run(() => {
        const panel = document.querySelector(".vocab-duet-panel");
        panel.parentElement.scrollTop = panel.scrollHeight;
      });
      ok((await scrolled()) > 200, "the results are long");
      await app.pressText(".vocab-duet-panel button", "Back to top");
      equal(await scrolled(), 0);
      equal(
        await app.run(() =>
          window.mobileCalls.every(
            (call) => call.headers.Authorization === "Bearer mobile-key",
          ),
        ),
        true,
      );
    },
  },
);
