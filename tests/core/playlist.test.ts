import { expect, test } from "vitest";
import {
  cast,
  groupItems,
  headwordItem,
  lineItem,
} from "../../src/core/playlist";
import { group, usage } from "./examples";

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
