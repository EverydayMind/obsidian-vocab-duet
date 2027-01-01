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

const charge = `> [!vocab-en-v1] charge
> - 표제어 · **charge**
> - 발음 · /tʃɑːrdʒ/
> - 음성용 표기 · a charge
> - 품사 · 타동사
> - 뜻 · (요금을) 청구하다
> - 설명 · 가격을 말할 때 씁니다.
> - 상황 · 카페에서 우유 변경 요금을 묻는 손님
>   - 장면 · 식당·카페
>   - 화자 · any / any
>   - Q. Do you **charge** extra for oat milk?
>   - 질문 뜻 · 귀리 우유로 바꾸면 **추가 요금을 받나요**?
>   - A. Just fifty cents.
>   - 대답 뜻 · 50센트만 더 받아요.`;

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
      lastLine: 13,
      usage,
      unknown: 0,
      dialogues: [
        {
          dialogue,
          firstLine: 7,
          lastLine: 13,
          questionLine: 10,
          answerLine: 12,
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
    charge.replace("en-v1", "en-v2"),
    charge.replace("vocab-en-v1", "note"),
    "\t>\t[!vocab-ja-v1]- 약속",
    ">\t+ 뜻 · 값 · 뒤",
    "> - 낯선 이름 · 무시",
    "> - 상황 · 장소",
    ">\t\t+ A. 네",
    ">   - 장면 · 새 장면",
    ">   - Q. {깨진",
    "> - 상황 · 미완성",
    ">   - Q. 한 줄",
    "",
    "> [!vocab-en-v1]+ empty",
  ].join("\n");
  const blocks = readNote(text);
  expect(blocks).toHaveLength(2);
  expect(blocks[0]).toMatchObject({
    language: "ja",
    query: "약속",
    usage: null,
    unknown: 1,
    dialogues: [
      { dialogue: { scene: "새 장면", question: "{깨진", answer: "네" } },
    ],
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
      { depth: 0, text: "뜻 · 값 · 뒤" },
      { depth: 0, text: "상황 · 장소" },
      { depth: 1, text: "A. 네" },
      { depth: 0, text: "표제어 · **{予約|よやく}**" },
      { depth: 1, text: "Q. 질문?" },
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
          questionKo: "면 **(추가) 요금**을",
          answer: "a** b **c",
        },
      ],
    },
    "charge",
    "ja",
  );
  expect(text).toContain("の**{予約|よやく}**は、を**{開|あ}けて**ね");
  expect(text).toContain("면 **(추가) 요금**을");
  expect(text).toContain("A. a **b** c");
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
          questionKo: "내가 말 **끊었어**?",
          answer: "No, go ahead.",
          answerKo: "아니, 계속해.",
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
          questionKo: "이 가게 몇 시에 **열어**?",
          answer: "{10時|じゅうじ}だよ。",
          answerKo: "열 시야.",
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
          questionKo: "그거 **약속**한 거야?",
          answer: "Yes, I meant it.",
          answerKo: "응, 진심이었어.",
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
          scene: randomText(),
          situation: randomText(),
          question: randomText(),
          questionKo: randomText(),
          answer: randomText(),
          answerKo: randomText(),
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
  ).toContain("설명 · 1. - + & tea \\&amp; \\{x\\|y\\}");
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
