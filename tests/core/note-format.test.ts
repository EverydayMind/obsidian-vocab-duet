import { expect, test } from "vitest";
import {
  formatGroup,
  formatGroups,
  readEntries,
  readNote,
} from "../../src/core/note-format";
import { readReply } from "../../src/core/reply";
import type { LanguageCode, UsageGroup } from "../../src/core/types";
import { dialogue, group, rawDialogue, rawHeadword, usage } from "./examples";

const charge = `> [!vocab-en] charge
> - 📖 **charge**
> - 🔊 /tʃɑːrdʒ/
> - 📢 a charge
> - 🧩 타동사
> - 💡 (요금을) 청구하다
> - 📝 가격을 말할 때 씁니다.
> - 🎬 ☕ 카페에서 우유 변경 요금을 묻는 손님
>   - 🧑 Do you **charge** extra for oat milk?
>     - 🌐 귀리 우유로 바꾸면 **추가 요금을 받나요**?
>   - 🧑 Just fifty cents.
>     - 🌐 50센트만 더 받아요.`;

function groups(text: string) {
  return readNote(text).map(({ usage, dialogues }) => ({
    usage,
    dialogues: dialogues.map(({ dialogue }) => dialogue),
  }));
}

test("writes the exact callout and reports zero-based source lines", () => {
  expect(formatGroup(group, "charge", "en")).toBe(charge);
  expect(formatGroups([group, group], "charge", "en")).toBe(
    charge + "\n\n" + charge,
  );
  expect(readNote(charge.replace(/\n/g, "\r\n"))).toEqual([
    {
      language: "en",
      query: "charge",
      firstLine: 0,
      lastLine: 11,
      usage,
      unknown: 0,
      dialogues: [
        {
          dialogue,
          firstLine: 7,
          lastLine: 11,
          questionLine: 8,
          answerLine: 10,
        },
      ],
    },
  ]);
});

test("reads edited entries and ignores examples hidden in code, comments and frontmatter", () => {
  const text = [
    "---",
    charge,
    "---",
    "```md",
    charge,
    "```",
    "%%",
    charge,
    "%%",
    "<!--",
    charge,
    "-->",
    charge.replace("vocab-en", "vocab-en-v1"),
    charge.replace("vocab-en", "note"),
    "\t>\t[!vocab-JA]- 약속",
    ">\t+ 💡: 값 · 뒤",
    "> - 낯선 이름 · 무시",
    "> - 🎬 장소",
    ">\t\t+ A. 네",
    ">   - Q. {깨진",
    "> - 🎬 미완성",
    ">   - Q. 한 줄",
    "",
    "> [!vocab-en]+ empty",
  ].join("\n");
  const blocks = readNote(text);
  expect(blocks).toHaveLength(2);
  expect(blocks[0]).toMatchObject({
    language: "ja",
    query: "약속",
    usage: { word: "약속", meaning: "값 · 뒤" },
    unknown: 1,
    dialogues: [{ dialogue: { scene: "", question: "{깨진", answer: "네" } }],
  });
  expect(blocks[1]).toMatchObject({
    language: "en",
    query: "empty",
    usage: null,
    dialogues: [],
    unknown: 0,
  });
});

test("reads rendered entries in edited order", () => {
  expect(
    readEntries([
      { depth: 0, text: "💡: 값 · 뒤" },
      { depth: 0, text: "🎬 장소" },
      { depth: 1, text: "A. 네" },
      { depth: 0, text: "📖 **{予約|よやく}**" },
      { depth: 1, text: "Q : 질문?" },
    ]),
  ).toMatchObject({
    usage: { word: "予約", meaning: "값 · 뒤" },
    dialogues: [{ question: 4, answer: 2 }],
    unknown: 0,
  });
});

test("keeps CJK marks and raw ruby syntax and moves inside spaces beyond the mark", () => {
  const text = formatGroup(
    {
      ...group,
      dialogues: [
        {
          ...dialogue,
          question: "の**{予約|よやく}**は、を**{開|あ}けて**ね",
          questionTranslation: "면 **(추가) 요금**을",
          answer: "a** b **c",
        },
      ],
    },
    "charge",
    "ja",
  );
  expect(text).toContain("の**{予約|よやく}**は、を**{開|あ}けて**ね");
  expect(text).toContain("면 **(추가) 요금**을");
  expect(text).toContain("🧑 a **b** c");
});

const lookupCases: [string, LanguageCode, UsageGroup][] = [
  ["charge", "en", group],
  [
    "cut off",
    "en",
    {
      usage: {
        ...usage,
        word: "cut off",
        meaning: "말을 끊다",
        note: "",
        reading: "",
        say: "",
      },
      dialogues: [
        {
          ...dialogue,
          scene: "friends",
          question: "Did I **cut** you **off**?",
          questionTranslation: "내가 말 **끊었어**?",
          answer: "No, go ahead.",
          answerTranslation: "아니, 계속해.",
        },
      ],
    },
  ],
  [
    "開く",
    "ja",
    {
      usage: {
        ...usage,
        word: "開く",
        meaning: "열리다",
        reading: "あく",
        say: "あく",
        note: "",
      },
      dialogues: [
        {
          ...dialogue,
          scene: "shopping",
          question: "この{店|みせ}、{何時|なんじ}に**{開|あ}く**？",
          questionTranslation: "이 가게 몇 시에 **열어**?",
          answer: "{10時|じゅうじ}だよ。",
          answerTranslation: "열 시야.",
        },
      ],
    },
  ],
  [
    "약속",
    "en",
    {
      usage: {
        ...usage,
        word: "promise",
        pos: "명사",
        meaning: "약속",
        reading: "",
        say: "",
        note: "",
      },
      dialogues: [
        {
          ...dialogue,
          scene: "family",
          question: "Was that a **promise**?",
          questionTranslation: "그거 **약속**한 거야?",
          answer: "Yes, I meant it.",
          answerTranslation: "응, 진심이었어.",
        },
      ],
    },
  ],
];

test.each(lookupCases)(
  "round-trips a complete reply for %s",
  (query, language, expected) => {
    const reply = readReply(
      JSON.stringify({
        understood: true,
        message_ko: "",
        headwords: [rawHeadword(expected.usage)],
        dialogues: expected.dialogues.map((item) => rawDialogue(item)),
      }),
      { query, language },
    );
    expect(reply.ok).toBe(true);
    if (!reply.ok) throw new Error("Expected a draft");
    expect(reply.draft.groups).toEqual([expected]);
    const note = formatGroups(reply.draft.groups, query, language);
    expect(groups(note)).toEqual([expected]);
    expect(readNote(note)[0]).toMatchObject({ query, language });
  },
);

test("round-trips Markdown metacharacters in random fields with a fixed seed", () => {
  const alphabet = [
    ..."\\*_[]#$=%^~<>|`{} &;-.+12 abc가字😀",
    "&amp;",
    "&#x42;",
    " · ",
  ];
  let seed = 230947;
  function randomText() {
    return Array.from({ length: 20 }, () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return alphabet[seed % alphabet.length];
    }).join("");
  }
  for (let iteration = 0; iteration < 150; iteration++) {
    const expected = {
      usage: {
        word: randomText(),
        reading: randomText(),
        say: randomText(),
        pos: randomText(),
        meaning: randomText(),
        note: randomText(),
      },
      dialogues: [
        {
          ...dialogue,
          scene: "",
          situation: randomText(),
          question: randomText(),
          questionTranslation: randomText(),
          answer: randomText(),
          answerTranslation: randomText(),
        },
      ],
    };
    const query = randomText();
    const formatted = formatGroup(expected, query, "ja");
    expect(groups(formatted)).toEqual([expected]);
    expect(readNote(formatted)[0]?.query).toBe(query);
  }
  expect(
    formatGroup(
      { ...group, usage: { ...usage, note: "1. - + & tea &amp; {x|y}" } },
      "charge",
      "en",
    ),
  ).toContain("📝 1. - + & tea \\&amp; \\{x\\|y\\}");
  expect(
    groups(
      formatGroup(
        { ...group, usage: { ...usage, word: "{a|b}**" } },
        "charge",
        "en",
      ),
    )[0]?.usage?.word,
  ).toBe("{a|b}**");
});

test("reads short handwritten notes, including case, colons, dots and tab depth", () => {
  const note = [
    "> [!VOCAB-PT-br] cobrar",
    "> - a: stray answer",
    "> - q：Vocês cobram a mais?",
    ">\t\t- Do you charge extra?",
    "> - a. Sim.",
    "> - Same level",
    "> - Q.Not a question marker",
    "> - Q:Outra pergunta?",
    "> - A:Sim.",
  ].join("\n");
  expect(readNote(note)[0]).toMatchObject({
    language: "pt-BR",
    usage: { word: "cobrar" },
    dialogues: [
      {
        dialogue: {
          question: "Vocês cobram a mais?",
          questionTranslation: "Do you charge extra?",
          answer: "Sim.",
          answerTranslation: "",
        },
      },
      { dialogue: { question: "Outra pergunta?", answer: "Sim." } },
    ],
  });
});

test("reads signs that are written without a space", () => {
  const entries = [
    "📖预约",
    "💡예약하다",
    "🎬🏥병원에서",
    "👩请问？",
    "👨好。",
  ].map((text) => ({ depth: 0, text }));
  expect(readEntries(entries)).toMatchObject({
    usage: { word: "预约", meaning: "예약하다" },
    dialogues: [
      {
        dialogue: {
          scene: "health_clinic",
          situation: "병원에서",
          question: "请问？",
          answer: "好。",
        },
      },
    ],
    unknown: 0,
  });
});

test("reads a single sign per entry and starts new pairs after two speakers", () => {
  const entries = [
    "💡 : literal colon",
    "🎬️：🏥️ At the dentist",
    "👩🏻 Q: Really?",
    "🌐: 정말요?",
    "👨‍🏫 Yes.",
    "🧑️ Again?",
    "👩 Sure.",
  ].map((text) => ({ depth: 0, text }));
  expect(readEntries(entries, "word")).toMatchObject({
    usage: { word: "word", meaning: ": literal colon" },
    dialogues: [
      {
        situation: 1,
        dialogue: {
          scene: "health_clinic",
          question: "Q: Really?",
          questionTranslation: "정말요?",
          asker: "female",
          answerer: "male",
        },
      },
      {
        situation: -1,
        dialogue: {
          scene: "",
          question: "Again?",
          answer: "Sure.",
          asker: "any",
          answerer: "female",
        },
      },
    ],
  });
  expect(readEntries(entries).usage).toBeNull();
  expect(readEntries(entries.slice(0, 3), "word").usage).toBeNull();
});

test("ignores 0.1.0 callouts and keeps lines in titleless notes", () => {
  expect(readNote("> [!vocab-en-v1] charge\n> - 표제어 · charge")).toEqual([]);
  expect(
    readNote("> [!vocab-zh-Hant-TW]\n> - Q:好嗎？\n> - A:很好。")[0],
  ).toMatchObject({
    language: "zh-Hant-TW",
    query: "",
    usage: null,
    dialogues: [{ dialogue: { question: "好嗎？", answer: "很好。" } }],
  });
});
