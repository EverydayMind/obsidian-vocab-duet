import { expect, test } from "vitest";
import {
  align,
  joinMarkup,
  mark,
  parseMarkup,
  plain,
} from "../../src/core/markup";

test("keeps aligned ruby only on the runs that need it", () => {
  const line =
    "{明日|あした}の**{予約|よやく}**は{待ち合わせ|まちあわせ}の{前|まえ}に{行きます|いきます}。";
  expect(plain(line)).toBe("明日の予約は待ち合わせの前に行きます。");
  expect(parseMarkup("{7時|7じ}")).toEqual([
    { text: "7" },
    { text: "時", reading: "じ" },
  ]);
  expect(parseMarkup("{3人|さんにん}")).toEqual([
    { text: "3人", reading: "さんにん" },
  ]);
  expect(align("甲あ乙", "かあきあく")).toEqual([
    { text: "甲", reading: "か" },
    { text: "あ" },
    { text: "乙", reading: "きあく" },
  ]);
  expect(align("東京タワー", "とうきょうタワー\n")).toEqual([
    { text: "東京タワー", reading: "とうきょうタワー\n" },
  ]);
  const pieces = [
    { text: "を" },
    { text: "開", reading: "あ", marked: true },
    { text: "けて", marked: true },
    { text: "ね" },
  ];
  expect(joinMarkup(pieces)).toBe("を**{開|あ}けて**ね");
  expect(parseMarkup(joinMarkup(pieces))).toEqual(pieces);
});

test.each(["**열림", "{予約|よやく", "予約|よやく", "a*b", "{|よ}"])(
  "rejects broken markup %s",
  (broken) => {
    expect(parseMarkup(broken)).toBeNull();
    expect(() => plain(broken)).toThrow(RangeError);
  },
);

test("marks whole words with Unicode neighbours and UTF-16 offsets", () => {
  expect(mark("😀한hit hit", ["hit"])).toBe("😀한hit **hit**");
  expect(mark("𠮷hit hit² hit", ["hit"])).toBe("𠮷hit hit² **hit**");
  expect(mark("😀 İ", ["i"])).toBe("😀 **İ**");
  expect(mark("ba-a-a", ["a-a"])).toBe("ba-**a-a**");
  expect(mark("Hit it off, did you?", ["hit it off"])).toBe(
    "**Hit it off**, did you?",
  );
  expect(mark("{出発|しゅっぱつ}は{明日|あした}？", ["〜は"])).toBe(
    "{出発|しゅっぱつ}**は**{明日|あした}？",
  );
});

test("respects word boundaries for accented and Cyrillic words", () => {
  expect(mark("préété été", ["été"])).toBe("préété **été**");
  expect(mark("приветствие, привет", ["привет"])).toBe(
    "приветствие, **привет**",
  );
  expect(mark("caféine café", ["café"])).toBe("caféine **café**");
});
