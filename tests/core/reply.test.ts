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

test("drops braces that hold no reading, and readings in Korean", () => {
  const result = readReply(
    JSON.stringify({
      headwords: [
        rawHeadword({
          ...usage,
          word: "{すみません}",
          say: "{すみません}",
          meaning: "{실례|しつれい}합니다",
          note: "{부탁}하기 전에 씁니다.",
        }),
      ],
      dialogues: [
        rawDialogue({
          ...dialogue,
          situation: "{식당|しょくどう}에서 점원을 부르는 손님",
          question: "**{すみません}**、{少|すこ}し{時間|じかん}いいですか？",
          questionTranslation: "**{저기요|すみません}**, {잠시}만 시간 되세요?",
          answer: "はい、{何|なん}}でしょうか。",
          answerTranslation: "네, {무슨} {일|こと}이세요?",
        }),
      ],
    }),
    { query: "すみません", language: "ja" },
  );
  const read = result.ok ? result.draft.groups[0] : undefined;
  expect(read?.usage).toMatchObject({
    word: "すみません",
    say: "",
    meaning: "실례합니다",
    note: "부탁하기 전에 씁니다.",
  });
  expect(read?.dialogues[0]).toMatchObject({
    situation: "식당에서 점원을 부르는 손님",
    question: "**すみません**、{少|すこ}し{時間|じかん}いいですか？",
    questionTranslation: "**저기요**, 잠시만 시간 되세요?",
    answer: "はい、{何|なん}でしょうか。",
    answerTranslation: "네, 무슨 일이세요?",
  });
});

test.each([
  ["**{開{あ|あ}けた}**？", undefined, "**열었어**?"],
  ["**{開|あ|ひら}けた**？", undefined, "**열었어**?"],
  ["**{開|あ}けた**？", "**{開|あ}けた**？", "저 {みせ|가게} **열었어**?"],
])("does not guess what an unclear brace means: %s %s %s", (text, read, ko) => {
  const result = readReply(
    JSON.stringify({
      headwords: [rawHeadword({ ...usage, word: "開ける" })],
      dialogues: [
        rawDialogue({ ...dialogue, question: text, questionTranslation: ko }),
      ],
    }),
    { query: "開ける", language: "ja" },
  );
  const pair = result.ok ? result.draft.groups[0]?.dialogues[0] : undefined;
  expect(pair?.question).toBe(read);
  expect(pair?.questionTranslation).toBe(read && ko);
});

test("keeps a dialogue that does not start with a question", () => {
  const result = readReply(
    JSON.stringify({
      headwords: [rawHeadword()],
      dialogues: [
        rawDialogue({ ...dialogue, question: "I forgot to **charge** it." }),
      ],
    }),
    input,
  );
  expect(result).toMatchObject({
    ok: true,
    draft: {
      dropped: 0,
      groups: [{ dialogues: [{ question: "I forgot to **charge** it." }] }],
    },
  });
});

test("auto-marks Japanese questions ending in か。 using the item as a fallback", () => {
  const data = JSON.stringify({
    headwords: [rawHeadword({ ...usage, word: "{約束|やくそく}" })],
    dialogues: [
      rawDialogue({
        ...dialogue,
        question: "{予約|よやく}しましたか。",
        questionTranslation: "예약했습니까?",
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

test.each([
  {
    language: "fr",
    translation: "en",
    word: "réserver",
    reading: "/ʁe.zɛʁ.ve/",
    pos: "transitive verb",
    meaning: "to book",
    situation: "a diner calling for a table",
    question: "Je peux **réserver** pour deux ?",
    answer: "Oui, pour quelle heure ?",
    questionTranslation: "Can I **book** for two?",
    answerTranslation: "Yes, for what time?",
  },
  {
    language: "ko",
    translation: "en",
    word: "예약하다",
    reading: "yeyak hada",
    pos: "transitive verb",
    meaning: "to make a reservation",
    situation: "a diner making a reservation",
    question: "두 명 **예약**할 수 있을까요?",
    answer: "네, 몇 시로 해 드릴까요?",
    questionTranslation: "Could I **book** for two?",
    answerTranslation: "Yes, what time would you like?",
  },
  {
    language: "en",
    translation: "es-419",
    word: "charge",
    reading: "/tʃɑrdʒ/",
    pos: "verbo transitivo",
    meaning: "cobrar",
    situation: "un cliente que pregunta por un recargo",
    question: "Do you **charge** extra for delivery?",
    answer: "It's free on orders over $30.",
    questionTranslation: "¿**Cobran** más por el envío?",
    answerTranslation: "Es gratis en pedidos de más de 30 dólares.",
  },
  {
    language: "zh-CN",
    translation: "ko",
    word: "预约",
    reading: "yùyuē",
    pos: "타동사",
    meaning: "예약하다",
    situation: "진료 시간을 예약하려는 환자",
    question: "可以**预约**明天上午吗？",
    answer: "可以，十点还有空。",
    questionTranslation: "내일 오전으로 **예약**할 수 있을까요?",
    answerTranslation: "네, 열 시가 비어 있어요.",
  },
])(
  "reads a $language dialogue with $translation translation fields",
  (sample) => {
    const code = sample.translation.split("-")[0]!;
    const reply = readReply(
      JSON.stringify({
        understood: true,
        ["message_" + code]: "",
        headwords: [
          {
            number: 1,
            word: sample.word,
            reading: sample.reading,
            say: "",
            ["pos_" + code]: sample.pos,
            ["meaning_" + code]: sample.meaning,
            ["note_" + code]: "",
          },
        ],
        dialogues: [
          {
            headword: 1,
            scene: "phone_text",
            ["situation_" + code]: sample.situation,
            question: {
              text: sample.question,
              [code]: sample.questionTranslation,
            },
            answer: { text: sample.answer, [code]: sample.answerTranslation },
            asker: "any",
            answerer: "any",
          },
        ],
      }),
      {
        query: sample.word,
        language: sample.language,
        translation: sample.translation,
      },
    );
    if (!reply.ok) throw new Error(reply.problem);
    expect(reply.draft.groups[0]).toMatchObject({
      usage: { word: sample.word, meaning: sample.meaning },
      dialogues: [
        {
          questionTranslation: sample.questionTranslation,
          answerTranslation: sample.answerTranslation,
        },
      ],
    });
  },
);

test("drops readings that a model puts into a translation or a note", () => {
  const reply = readReply(
    JSON.stringify({
      understood: true,
      message_en: "",
      headwords: [
        {
          number: 1,
          word: "予約",
          reading: "よやく",
          say: "",
          pos_en: "noun",
          meaning_en: "reservation",
          note_en: "Often with {取|と}る.",
        },
      ],
      dialogues: [
        {
          headword: 1,
          scene: "phone_text",
          situation_en: "a guest calling",
          question: { text: "**{予約|よやく}**は？", en: "A {予約|よやく}?" },
          answer: { text: "はい。", en: "Yes." },
          asker: "any",
          answerer: "any",
        },
      ],
    }),
    { query: "予約", language: "ja", translation: "en" },
  );
  expect(reply.ok && reply.draft.groups[0]).toMatchObject({
    usage: { note: "Often with 取る." },
    dialogues: [
      { question: "**{予約|よやく}**は？", questionTranslation: "A 予約?" },
    ],
  });
});
