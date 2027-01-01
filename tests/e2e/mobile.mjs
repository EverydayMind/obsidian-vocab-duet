// Obsidian's own emulation of its mobile app. No phone: a real iPhone or
// Android phone still has to be tried by hand.
import { CHARGE, KOREAN_TRANSLATION } from "./answers.mjs";
import { equal, ok, suite } from "./harness.mjs";

await suite(
  "mobile",
  {
    mobile: true,
    pluginData: { "vocab-duet": KOREAN_TRANSLATION },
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
  },
);
