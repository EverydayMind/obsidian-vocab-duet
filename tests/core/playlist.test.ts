import { expect, test } from "vitest";
import {
  cast,
  groupItems,
  headwordItem,
  lineItem,
  passageItems,
} from "../../src/core/playlist";
import { align } from "../../src/core/markup";
import { group, usage } from "./examples";

test("splits a passage into sentences and pauses longer between paragraphs", () => {
  const first = passageItems(
    [
      { text: "今日は" },
      ...align("漢字", "かんじ"),
      { text: "です。 また会いました。" },
    ],
    "ja",
  );
  const second = passageItems([{ text: "次です。" }], "ja");
  const items = [...first, ...second];
  expect(
    items.map(({ text, lang, pauseAfterMs }) => [text, lang, pauseAfterMs]),
  ).toEqual([
    ["今日は漢字です。", "ja-JP", 350],
    ["また会いました。", "ja-JP", 1000],
    ["次です。", "ja-JP", 1000],
  ]);
  expect(first[0]?.pronunciation?.segments).toEqual([
    { text: "今日は" },
    { text: "漢字", reading: "かんじ" },
    { text: "です。" },
  ]);
  expect(first[1]?.pronunciation).toBeUndefined();
  expect(passageItems([{ text: "한국어 메모." }], "es")).toEqual([]);
});

test("leaves out lines of a paragraph in another language", () => {
  const spoken = (...lines: string[]) =>
    passageItems([{ text: lines.join("\n") }], "es").map(({ text }) => text);
  expect(spoken("La casa es", "muy grande.")).toEqual([
    "La casa es muy grande.",
  ]);
  expect(
    spoken("La casa", "집이 크다", "Vivo aquí", "🌐 I live here", "¡Hola!"),
  ).toEqual(["La casa", "Vivo aquí", "¡Hola!"]);
  expect(spoken("🌐 The house")).toEqual([]);
});

test("splits long text without cutting surrogate pairs", () => {
  const text = "a" + "𠮷".repeat(2000);
  const items = passageItems([{ text }], "ja");
  expect(items.map((item) => item.text).join("")).toBe(text);
  expect(
    items.every(
      (item) => item.text.length <= 2000 && !/[\uD800-\uDFFF]/u.test(item.text),
    ),
  ).toBe(true);
});

test("casts different voices for the two speakers", () => {
  expect(cast("any", "female")).toEqual({ question: "male", answer: "female" });
  expect(cast("female", "female")).toEqual({
    question: "female",
    answer: "female2",
  });
  expect(cast("", "")).toEqual({ question: "female", answer: "male" });
});

test("hands the provider the whole segmented text only when there is a reading", () => {
  expect(lineItem("one", "を**{開|あ}けて**ね", "ja", "male", 350)).toEqual({
    id: "one",
    text: "を開けてね",
    lang: "ja-JP",
    voiceHint: "male",
    pauseAfterMs: 350,
    pronunciation: {
      segments: [
        { text: "を" },
        { text: "開", reading: "あ" },
        { text: "けて" },
        { text: "ね" },
      ],
    },
  });
  expect(
    headwordItem(
      "two",
      { ...usage, word: "〜開く…", reading: "〜あく", say: "ignore" },
      "ja",
    ),
  ).toEqual({
    id: "two",
    text: "開く",
    lang: "ja-JP",
    kind: "headword",
    pronunciation: {
      segments: [{ text: "開", reading: "あ" }, { text: "く" }],
    },
  });
  const items = groupItems(
    "three",
    { ...group, dialogues: [...group.dialogues, ...group.dialogues] },
    "en",
  );
  expect(items).toHaveLength(5);
  expect(new Set(items.map(({ id }) => id)).size).toBe(5);
  expect(items.map(({ pauseAfterMs }) => pauseAfterMs)).toEqual([
    undefined,
    350,
    1000,
    350,
    1000,
  ]);
  expect(items[0]?.pronunciation).toEqual({ sayAs: "a charge" });
  expect(items[1]?.pronunciation).toBeUndefined();
});
