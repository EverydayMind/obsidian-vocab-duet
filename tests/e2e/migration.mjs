import { equal, suite } from "./harness.mjs";

await suite(
  "migration",
  {
    pluginData: { "vocab-duet": { folder: "My vocabulary", language: "ja" } },
    files: { "old.md": "> [!vocab-ja-v1] 予約\n> - 표제어 · **予約**\n" },
  },
  {
    "opens 0.1.0 settings with both legacy folders and the chosen language":
      async (app) => {
        await app.run(() =>
          window.app.commands.executeCommandById("vocab-duet:open"),
        );
        await app.until(
          () => !!document.querySelector(".vocab-duet-search select"),
        );
        equal(
          await app.run(() => {
            const select = document.querySelector(".vocab-duet-search select");
            return [
              [...select.options].map(({ value }) => value),
              select.value,
            ];
          }),
          [["en", "ja"], "ja"],
        );
        const settings = await app.settings();
        equal(
          await settings.until(() => {
            const rows = [...document.querySelectorAll(".setting-item")];
            const folders = rows.filter((row) =>
              /\((en|ja)\)$/.test(
                row.querySelector(".setting-item-name")?.textContent ?? "",
              ),
            );
            return (
              folders.length === 2 &&
              folders.map((row) => row.querySelector("input").value)
            );
          }),
          ["My vocabulary/영어", "My vocabulary/일본어"],
        );
        await app.closeSettings();
        await app.open("old.md", {
          mode: "preview",
          wait: "[data-callout='vocab-ja-v1']",
        });
        equal(
          await app.run(
            () => !!window.e2e.leaf().querySelector(".vocab-duet-play"),
          ),
          false,
        );
      },
  },
);
