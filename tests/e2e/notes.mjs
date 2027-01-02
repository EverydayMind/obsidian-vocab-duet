// The saved dialogues in ordinary notes, with a fake speech plugin.
import { equal, ok, sleep, suite } from "./harness.mjs";
import { offerSpeech, played } from "./speech.mjs";

const NOTE = `Intro with {not|ruby} and $x^{2}$.

> [!vocab-ja] 予約
> - 📖 **{予約|よやく}**
> - 🔊 よやく
> - 🧩 명사
> - 💡 예약
> - 내가 쓴 줄
> - 🎬 🏥 치과 접수처에서 시간을 묻는 환자
>   - 🧑 {明日|あした}の**{予約|よやく}**は{何時|なんじ}ですか？
>     - 🌐 내일 **예약**은 몇 시인가요?
>   - 👩 {4時|よじ}です。
>     - 🌐 4시예요.

> [!vocab-en-v1] old
> - Q. {a|b}?

> [!note] plain
> - Q. {a|b}?
`;
const SHORT = `> [!vocab-en] charge
> - Q: Do you charge extra?
>   - 추가 요금이 있나요?
> - A: Yes, it's fifty cents.
`;

const PLAY = ".markdown-preview-view .vocab-duet-play";

const kind = (play) => `${PLAY}[data-play="${play}"]`;

await suite(
  "notes",
  {
    files: {
      "words.md": NOTE,
      "other.md": "Something else.\n",
      "short.md": SHORT,
    },
  },
  {
    "without a speech plugin a button explains what is missing": async (
      app,
    ) => {
      await app.open("words.md", { mode: "preview", wait: PLAY });
      await app.press(kind("line"));
      await app.until(() => !!document.querySelector(".notice"));
      await app.run(() =>
        document.querySelectorAll(".notice").forEach((n) => n.click()),
      );
    },

    "only our callouts get furigana and buttons": async (app) => {
      const seen = await app.run(() => {
        const root = document.querySelector(".markdown-preview-view");
        const ours = root.querySelector('[data-callout="vocab-ja"]');
        return {
          ruby: [...ours.querySelectorAll("ruby")].map((r) => r.outerHTML),
          bold: ours.querySelectorAll("strong").length,
          own: ours.textContent.includes("내가 쓴 줄"),
          outside:
            root.querySelectorAll("ruby").length -
            ours.querySelectorAll("ruby").length,
          buttonsOutside:
            root.querySelectorAll(".vocab-duet-play").length -
            ours.querySelectorAll(".vocab-duet-play").length,
          braces: ours.textContent.includes("{"),
        };
      });
      equal(seen.outside, 0);
      equal(seen.buttonsOutside, 0);
      equal(seen.braces, false);
      equal(seen.own, true);
      ok(seen.bold >= 3, `bold ${seen.bold}`);
      ok(
        seen.ruby.some((html) => /予約<rt>よやく<\/rt>/.test(html)),
        seen.ruby.join(),
      );
    },

    "a line, a dialogue and the word are read as they are written": async (
      app,
    ) => {
      await offerSpeech(app);
      await app.press(kind("line"));
      const [line] = await played(app);
      equal(line.items.length, 1);
      equal(line.active, true, "user activation");
      equal(line.sourcePath, "words.md");
      const [question] = line.items;
      equal(question.text, "明日の予約は何時ですか？");
      equal(question.lang, "ja-JP");
      ok(
        question.pronunciation.segments.some(
          (s) => s.text === "予約" && s.reading === "よやく",
        ),
        JSON.stringify(question),
      );
      await app.run(() => window.speak({ type: "finished" }));

      await app.press(kind("dialogue"));
      const [dialogue] = await played(app);
      equal(
        dialogue.items.map((i) => i.text),
        ["明日の予約は何時ですか？", "4時です。"],
      );
      ok(
        dialogue.items[0].voiceHint !== dialogue.items[1].voiceHint,
        "one voice for two people",
      );
      await app.run(() => window.speak({ type: "finished" }));

      await app.press(kind("word"));
      const [word] = await app.until(
        () => window.played.length > 0 && window.played.splice(0),
      );
      equal(
        word.items.map((i) => i.text),
        ["予約", "明日の予約は何時ですか？", "4時です。"],
      );
      await app.run(() => window.speak({ type: "finished" }));
    },

    "the line that is read is marked, and its button stops it": async (app) => {
      await app.press(kind("dialogue"));
      const [call] = await played(app);
      await app.run(
        (id) => window.speak({ type: "item-start", itemId: id }),
        call.items[1].id,
      );
      // Obsidian keeps a hidden Live Preview of the same note.
      equal(
        await app.run(() =>
          [
            ...document.querySelectorAll(
              ".markdown-preview-view .vocab-duet-playing",
            ),
          ].map((e) => [
            e.textContent.includes("👩") && !e.textContent.includes("4시예요."),
            getComputedStyle(e).backgroundColor !== "rgba(0, 0, 0, 0)",
          ]),
        ),
        [[true, true]],
      );
      await app.press(kind("line"), 1);
      await app.until(() => !document.querySelector(".vocab-duet-playing"));
    },

    "the same button plays again in the pause after the last line": async (
      app,
    ) => {
      await app.press(kind("dialogue"));
      const [call] = await played(app);
      await app.run((id) => {
        window.speak({ type: "item-start", itemId: id });
        window.speak({ type: "item-end", itemId: id });
      }, call.items.at(-1).id);
      await app.press(kind("dialogue"));
      equal((await played(app)).length, 1);
      await app.run(() => window.speak({ type: "finished" }));
    },

    "playing stops when its tab shows another note": async (app) => {
      await app.press(kind("dialogue"));
      await app.open("other.md", { mode: "preview" });
      const [call] = await app.until(
        () => window.played[0]?.stopped && window.played.splice(0),
      );
      equal(call.stopped, true);
    },

    "translations and readings can be hidden without a change of the note":
      async (app) => {
        await app.open("words.md", { mode: "preview", wait: PLAY });
        const toggle = (id) =>
          app.run(
            (id) => window.app.commands.executeCommandById(`vocab-duet:${id}`),
            id,
          );
        await toggle("toggle-translations");
        await toggle("toggle-readings");
        equal(
          await app.run(() => [
            document.body.classList.contains("vocab-duet-hide-translations"),
            document.body.classList.contains("vocab-duet-hide-readings"),
            getComputedStyle(document.querySelector("ruby rt")).display,
          ]),
          [true, true, "none"],
        );
        equal(await app.read("words.md"), NOTE);
        await toggle("toggle-translations");
        await toggle("toggle-readings");
      },

    "Live Preview: the callout stays rendered when its button is pressed":
      async (app) => {
        const live = ".markdown-source-view .vocab-duet-play";
        await app.open("words.md", { mode: "live", wait: live });
        await app.press(`${live}[data-play="line"]`);
        equal((await played(app)).length, 1);
        await sleep(200);
        equal(await app.run((s) => !!document.querySelector(s), live), true);
        equal(await app.read("words.md"), NOTE);
      },
    "a short handwritten note plays its word and two lines": async (app) => {
      await offerSpeech(app, "en");
      await app.open("short.md", { mode: "preview", wait: PLAY });
      equal(
        await app.run(
          (selector) =>
            [...window.e2e.leaf().querySelectorAll(selector)].map(
              (button) => button.dataset.play,
            ),
          PLAY,
        ),
        ["word", "line", "line"],
      );
      equal(
        await app.run(
          () =>
            window.e2e.leaf().querySelector(".vocab-duet-translation")
              .textContent,
        ),
        "추가 요금이 있나요?",
      );
      await app.press(kind("word"));
      const [call] = await played(app);
      equal(
        call.items.map(({ text, lang }) => [text, lang]),
        [
          ["charge", "en-US"],
          ["Do you charge extra?", "en-US"],
          ["Yes, it's fifty cents.", "en-US"],
        ],
      );
    },
  },
);
