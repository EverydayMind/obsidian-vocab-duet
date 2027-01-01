import { expect, test } from "vitest";
import { detect, queryKey } from "../../src/core/languages";
import { mark, parseMarkup, plain, type Segment } from "../../src/core/markup";
import { cast, headwordItem, lineItem } from "../../src/core/playlist";
import { buildRequest } from "../../src/core/prompt";
import { readReply } from "../../src/core/reply";
import { SCENES } from "../../src/core/scenes";
import type { Dialogue, LanguageCode, Usage } from "../../src/core/types";
import fixture from "../fixtures/python-golden.json";
import { dialogue, rawDialogue, usage } from "./examples";

type Result<T> = { value: T } | { error: true };
type PythonSegment = { t: string; r?: string; m?: boolean };
const golden = fixture as unknown as {
  parse: [string, Result<PythonSegment[]>][];
  plain: [string, Result<string>][];
  spoken: [string, boolean, Result<string>][];
  mark: [string, string[], Result<string>][];
  headword: [unknown, Usage | null, string | null, string | null][];
  dialogue: [
    LanguageCode,
    unknown,
    (
      | (Omit<Dialogue, "questionTranslation" | "answerTranslation"> & {
          headword_id: number;
          question_ko: string;
          answer_ko: string;
        })
      | null
    ),
  ][];
  cast: [string, string, ReturnType<typeof cast>][];
  queryKey: [string, string][];
  detect: [string, LanguageCode, LanguageCode][];
  scenes: typeof SCENES;
  schema: Record<string, unknown>;
  instructions: Record<LanguageCode, string>;
  request: string;
  more: string;
};

test("golden markup, plain text and emphasis", () => {
  for (const [input, expected] of golden.parse) {
    const actual =
      parseMarkup(input)?.map(({ text, reading, marked }) => ({
        t: text,
        ...(reading ? { r: reading } : {}),
        ...(marked ? { m: marked } : {}),
      })) ?? null;
    expect(actual, input).toEqual("error" in expected ? null : expected.value);
  }
  for (const [input, expected] of golden.plain) {
    if ("error" in expected)
      expect(() => plain(input), input).toThrow(RangeError);
    else expect(plain(input), input).toBe(expected.value);
  }
  for (const [input, words, expected] of golden.mark) {
    if ("error" in expected)
      expect(() => mark(input, words), input).toThrow(RangeError);
    else expect(mark(input, words), input).toBe(expected.value);
  }
});

// Simulate the old speech consumer only here to check every golden spoken case.
function legacyVoice(pieces: readonly Segment[], spaced: boolean): string {
  const kana = /^[ぁ-ゖァ-ヺー]+$/u;
  let result = "";
  for (const { text, reading } of pieces) {
    const previous = [...result].at(-1) ?? "";
    if (!reading || !kana.test(reading) || /[\p{Nd}\p{No}]/u.test(previous)) {
      result += text;
    } else if (!/[はへ]/u.test(previous + reading[0] + reading.at(-1))) {
      result += reading;
    } else {
      if (spaced && kana.test(previous)) result += " ";
      result +=
        spaced && !reading.endsWith("は")
          ? reading
          : reading.replace(/[ぁ-ゖ]/gu, (letter) =>
              String.fromCharCode(letter.charCodeAt(0) + 0x60),
            );
    }
  }
  return result;
}

test("golden speech cases through the playlist contract", () => {
  for (const [input, spaced, expected] of golden.spoken) {
    const item = lineItem("golden", input, "ja", "neutral", 0);
    if ("error" in expected) {
      expect(parseMarkup(input), input).toBeNull();
      expect(item.text, input).toBe(input);
    } else {
      expect(
        legacyVoice(
          item.pronunciation?.segments ?? [{ text: item.text }],
          spaced,
        ),
        input,
      ).toBe(expected.value);
    }
  }
  for (const [asker, answerer, expected] of golden.cast) {
    expect(cast(asker, answerer)).toEqual(expected);
  }
});

test("golden validated headwords, readings and spoken overrides", () => {
  for (const [raw, expected, unspaced, spaced] of golden.headword) {
    const reply = readReply(
      JSON.stringify({ headwords: [raw], dialogues: [rawDialogue()] }),
      { query: "charge", language: "en" },
    );
    const actual = reply.ok ? (reply.draft.groups[0]?.usage ?? null) : null;
    expect(actual, JSON.stringify(raw)).toEqual(expected);
    if (!actual) {
      expect([unspaced, spaced]).toEqual([null, null]);
      continue;
    }
    const item = headwordItem("golden", actual, "ja");
    for (const [isSpaced, said] of [
      [false, unspaced],
      [true, spaced],
    ] as const) {
      expect(
        item.pronunciation?.sayAs ??
          legacyVoice(
            item.pronunciation?.segments ?? [{ text: item.text }],
            isSpaced,
          ),
      ).toBe(said);
    }
  }
});

test("golden dialogue validation", () => {
  for (const [language, raw, expected] of golden.dialogue) {
    const reply = readReply(JSON.stringify({ dialogues: [raw] }), {
      query: "charge",
      language,
      known: [{ usage, dialogues: [] }],
    });
    const actual = reply.ok
      ? (reply.draft.groups[0]?.dialogues[0] ?? null)
      : null;
    // Python drops a first line that is no question. Here the person decides.
    if (JSON.stringify(raw).includes('"You charge it."'))
      expect(actual?.question).toBe("You **charge** it.");
    else if (!expected) expect(actual, JSON.stringify(raw)).toBeNull();
    else {
      const { headword_id, question_ko, answer_ko, ...rest } = expected;
      expect(headword_id).toBe(7);
      expect(actual, JSON.stringify(raw)).toEqual({
        ...rest,
        questionTranslation: question_ko,
        answerTranslation: answer_ko,
      });
    }
  }
});

test("golden languages, scenes, schema and prompts", () => {
  for (const [query, current, expected] of golden.detect) {
    expect(detect(query, current), query).toBe(expected);
  }
  for (const [query, expected] of golden.queryKey) {
    expect(queryKey(query), query).toBe(expected);
  }
  expect(Object.keys(SCENES)).toEqual(Object.keys(golden.scenes));
  for (const language of ["en", "ja"] as const) {
    const request = buildRequest({ query: "charge", language, size: "full" });
    expect(request.systemPrompt).toBe(golden.instructions[language]);
    expect(request.schema).toEqual(golden.schema);
    expect(request.userPrompt).toBe(golden.request);
    expect(request.asked).toBe(10);
  }
  const request = buildRequest({
    query: "charge",
    language: "en",
    size: "full",
    known: [
      {
        usage,
        dialogues: [
          { ...dialogue, scene: "home", situation: "집에서" },
          { ...dialogue, scene: "bank_government", situation: "은행 창구" },
        ],
      },
      { usage: { ...usage, pos: "명사", meaning: "요금" }, dialogues: [] },
    ],
  });
  expect(request.userPrompt).toBe(golden.more);
});
