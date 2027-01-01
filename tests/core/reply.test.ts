import { expect, test } from "vitest";
import { readReply } from "../../src/core/reply";
import { dialogue, group, rawDialogue, rawHeadword, usage } from "./examples";

const input = { query: "charge", language: "en" } as const;

test("reads fenced JSON and prose, preserving complete objects from a truncated reply", () => {
  const data = JSON.stringify(
    {
      understood: true,
      message_ko: '"]}, \\ {',
      headwords: [rawHeadword()],
      dialogues: [rawDialogue(), rawDialogue({ ...dialogue, scene: "home" })],
    },
    null,
    2,
  );
  expect(
    readReply(
      `Here is the reply:\n\n\`\`\`json\n${data}\n\`\`\`\nThanks!`,
      input,
    ),
  ).toEqual({
    ok: true,
    draft: {
      understood: true,
      message: '"]}, \\ {',
      groups: [
        { usage, dialogues: [dialogue, { ...dialogue, scene: "home" }] },
      ],
      received: 2,
      dropped: 0,
      truncated: false,
    },
  });
  const cut = data.indexOf('"home"') + 3;
  expect(readReply(data.slice(0, cut), input)).toEqual({
    ok: true,
    draft: {
      understood: true,
      message: '"]}, \\ {',
      groups: [group],
      received: 1,
      dropped: 0,
      truncated: true,
    },
  });
});

test("every cut keeps exactly the dialogues already completed", () => {
  const pairs = [rawDialogue(), rawDialogue({ ...dialogue, scene: "home" })];
  const prefix =
    JSON.stringify({
      understood: true,
      message_ko: "",
      headwords: [rawHeadword()],
    }).slice(0, -1) + ',"dialogues":[';
  const endFirst = prefix.length + JSON.stringify(pairs[0]).length;
  const text =
    prefix + pairs.map((pair) => JSON.stringify(pair)).join(",") + "]}";
  const endSecond = text.length - 2;
  let last = 0;
  for (let offset = 0; offset <= text.length; offset++) {
    const result = readReply(text.slice(0, offset), input);
    const count = result.ok
      ? result.draft.groups.flatMap(({ dialogues }) => dialogues).length
      : 0;
    expect(count).toBeGreaterThanOrEqual(last);
    expect(count).toBe(offset >= endSecond ? 2 : offset >= endFirst ? 1 : 0);
    if (result.ok) expect(result.draft.truncated).toBe(offset < text.length);
    last = count;
  }
});

test("sorts usages by their numbers and merges new usages into exact known usages", () => {
  const other = { ...usage, word: "bill", meaning: "계산서" };
  const known = [{ usage, dialogues: [] }];
  const result = readReply(
    JSON.stringify({
      headwords: [
        rawHeadword(other, 3),
        rawHeadword({ ...usage, word: "CHARGE", note: "different" }, 2),
        rawHeadword(other, 1),
      ],
      dialogues: [
        rawDialogue(dialogue, 3),
        rawDialogue(dialogue, 2),
        rawDialogue(dialogue, 1),
      ],
    }),
    { ...input, known },
  );
  expect(result).toEqual({
    ok: true,
    draft: {
      understood: true,
      message: "",
      received: 3,
      dropped: 0,
      truncated: false,
      groups: [
        { usage, dialogues: [dialogue, dialogue] },
        { usage: other, dialogues: [dialogue] },
      ],
    },
  });
  if (result.ok) expect(result.draft.groups[0]?.usage).toBe(usage);
});

test.each([
  { question: { text: "{何時|なんじ}ですか？", ko: "몇 시예요?" } },
  { question: { text: "**予約**しました。", ko: "**예약**했습니다." } },
  { answer: { text: "네, 大丈夫です。", ko: "네, 괜찮습니다." } },
  { answer: { text: "はい。", ko: "はい。" } },
  { answer: { text: "", ko: "네." } },
  { answer: { text: "{大丈夫|だいじょうぶです。", ko: "괜찮습니다." } },
  { scene: "space" },
  { situation_ko: " " },
  { answer: null },
  { headword: 2 },
  { headword: [1] },
])("rejects invalid Japanese dialogue changes %j", (change) => {
  const result = readReply(
    JSON.stringify({
      headwords: [rawHeadword({ ...usage, word: "予約" })],
      dialogues: [
        {
          ...rawDialogue({
            ...dialogue,
            question: "{7時|7じ}に**{予約|よやく}**できますか？",
            answer: "はい、大丈夫です。",
          }),
          ...change,
        },
      ],
    }),
    { query: "予約", language: "ja" },
  );
  expect(result).toEqual({ ok: false, problem: "no-dialogues" });
});

test("auto-marks Japanese questions ending in か。 using the item as a fallback", () => {
  const data = JSON.stringify({
    headwords: [rawHeadword({ ...usage, word: "{約束|やくそく}" })],
    dialogues: [
      rawDialogue({
        ...dialogue,
        question: "{予約|よやく}しましたか。",
        questionKo: "예약했습니까?",
        answer: "はい、しました。",
      }),
    ],
  });
  const denied = readReply(data, { query: "約束", language: "ja" });
  expect(denied).toEqual({ ok: false, problem: "no-dialogues" });
  const allowed = readReply(data, { query: "予約", language: "ja" });
  expect(allowed.ok && allowed.draft.groups[0]?.dialogues[0]?.question).toBe(
    "**{予約|よやく}**しましたか。",
  );
});

test("allows a refusal with a sanitized message and distinguishes missing input", () => {
  expect(readReply(" ", input)).toEqual({ ok: false, problem: "empty" });
  expect(readReply("죄송합니다", input)).toEqual({
    ok: false,
    problem: "not-json",
  });
  expect(
    readReply(
      '{"understood":false,"message_ko":"다시\\r\\n\\t입력해 주세요."}',
      input,
    ),
  ).toEqual({
    ok: true,
    draft: {
      understood: false,
      message: "다시 입력해 주세요.",
      groups: [],
      received: 0,
      dropped: 0,
      truncated: false,
    },
  });
});

test.each(["true", '"1"', "1.0", "1e0"])(
  "requires a Python integer headword number, refusing %s",
  (number) => {
    const head = JSON.stringify(rawHeadword()).replace(
      '"number":1',
      '"number":' + number,
    );
    const text =
      '{"headwords":[' +
      head +
      '],"dialogues":[' +
      JSON.stringify(rawDialogue()) +
      "]}";
    expect(readReply(text, input)).toEqual({
      ok: false,
      problem: "no-dialogues",
    });
  },
);

test("limits untrusted arrays and values and rejects hostile types quickly", () => {
  const before = Date.now();
  expect(readReply("{".repeat(1_000_000), input).ok).toBe(false);
  expect(Date.now() - before).toBeLessThan(1000);
  const bad = [
    [],
    { ...rawDialogue(), headword: "1" },
    { ...rawDialogue(), scene: "__proto__" },
    { ...rawDialogue(), answer: { text: "x".repeat(501), ko: "네." } },
    { ...rawDialogue(), question: { text: [dialogue.question], ko: "네" } },
  ];
  const headwords = [
    ...Array.from({ length: 20 }, (_, i) => rawHeadword(usage, i + 1)),
    rawHeadword(usage, 21),
  ];
  const dialogues = [
    ...bad,
    { ...rawDialogue(), headword: 21 },
    ...Array.from({ length: 40 }, () => rawDialogue()),
  ];
  const data =
    '{"__proto__":{"headwords":[],"polluted":true},' +
    JSON.stringify({ headwords, dialogues }).slice(1);
  const result = readReply(data, input);
  expect(
    result.ok && [
      result.draft.received,
      result.draft.dropped,
      result.draft.groups[0]?.dialogues.length,
    ],
  ).toEqual([46, 12, 34]);
  expect(Object.prototype).not.toHaveProperty("polluted");
});
