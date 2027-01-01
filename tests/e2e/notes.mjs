// The saved dialogues in ordinary notes, with a fake speech plugin.
import { equal, ok, sleep, suite } from "./harness.mjs";

const NOTE = `Intro with {not|ruby} and $x^{2}$.

> [!vocab-ja-v1] 予約
> - 표제어 · **{予約|よやく}**
> - 발음 · よやく
> - 품사 · 명사
> - 뜻 · 예약
> - 내가 쓴 줄
> - 상황 · 치과 접수처에서 시간을 묻는 환자
>   - 장면 · 병원·건강
>   - 화자 · any / female
>   - Q. {明日|あした}の**{予約|よやく}**は{何時|なんじ}ですか？
>   - 질문 뜻 · 내일 **예약**은 몇 시인가요?
>   - A. {4時|よじ}です。
>   - 대답 뜻 · 4시예요.

> [!vocab-en-v2] future
> - Q. {a|b}?

> [!note] plain
> - Q. {a|b}?
`;
const PLAY = ".markdown-preview-view .vocab-duet-play";

/** A plugin that offers speech-playback-v1 and only writes down the calls. */
const offerSpeech = (app) =>
  app.run(() => {
    window.played = [];
    const { plugins } = window.app;
    const manifest = { id: "fake-speech", name: "Fake Speech", version: "1" };
    plugins.manifests["fake-speech"] = manifest;
    plugins.enabledPlugins.add("fake-speech");
    plugins.plugins["fake-speech"] = Object.defineProperty(
      { manifest, unload() {}, onunload() {} },
      Symbol.for("obsidian-speech-playback.v1"),
      {
        value: Object.freeze({
          protocol: "obsidian-speech-playback",
          protocolVersion: 1,
          describe: () => ({
            ready: true,
            languages: [{ lang: "ja", location: "local" }],
          }),
          play: (items, options) => {
            const call = {
              items: JSON.parse(JSON.stringify(items)),
              sourcePath: options.sourcePath,
              active: navigator.userActivation.isActive,
              stopped: false,
            };
            window.played.push(call);
            window.speak = options.onEvent;
            return {
              ok: true,
              handle: Object.freeze({
                id: "1",
                stop: () => {
                  call.stopped = true;
                  options.onEvent({ type: "stopped", reason: "caller" });
                },
                skipTo: () => true,
              }),
            };
          },
        }),
        configurable: true,
      },
    );
  });
const played = (app) => app.run(() => window.played.splice(0));
const kind = (play) => `${PLAY}[data-play="${play}"]`;

await suite(
  "notes",
  { files: { "words.md": NOTE, "other.md": "Something else.\n" } },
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
        const ours = root.querySelector('[data-callout="vocab-ja-v1"]');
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
            /A\./.test(e.textContent),
            getComputedStyle(e).backgroundColor !== "rgba(0, 0, 0, 0)",
          ]),
        ),
        [[true, true]],
      );
      await app.press(kind("line"), 1);
      await app.until(() => !document.querySelector(".vocab-duet-playing"));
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
  },
);
