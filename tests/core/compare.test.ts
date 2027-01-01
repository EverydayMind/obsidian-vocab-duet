import { expect, test } from "vitest";
import { compareDraft, groupUsages, sameUsage } from "../../src/core/compare";
import { dialogue, group, usage } from "./examples";

test("groups equivalent uses in first-seen order without changing their data", () => {
  const equivalent = {
    ...usage,
    word: " ＣＨＡＲＧＥ ",
    meaning: " (요금을)  청구하다 ",
    say: "different",
  };
  const other = { ...usage, reading: "different" };
  expect(sameUsage(usage, equivalent)).toBe(true);
  expect(sameUsage(usage, other)).toBe(false);
  expect(
    groupUsages([
      group,
      { usage: other, dialogues: [] },
      { usage: equivalent, dialogues: [dialogue] },
    ]),
  ).toEqual([
    { usage, dialogues: [dialogue, dialogue] },
    { usage: other, dialogues: [] },
  ]);
  expect(group.dialogues).toEqual([dialogue]);
});

test("matches questions across uses and scenes only against known dialogues of the same use", () => {
  const same = { ...dialogue, question: "DO YOU CHARGE   EXTRA FOR OAT MILK?" };
  const sameQuestion = { ...same, answer: "Nothing." };
  const sameScene = { ...dialogue, question: "Does a larger cup cost more?" };
  const newScene = { ...dialogue, scene: "home", question: "Any extra fees?" };
  const draft = {
    understood: true,
    message: "",
    received: 6,
    dropped: 0,
    truncated: false,
    groups: [
      {
        usage: { ...usage, meaning: "다른 뜻" },
        dialogues: [same, sameQuestion],
      },
      {
        usage,
        dialogues: [
          sameScene,
          newScene,
          { ...newScene, question: "How much?" },
          sameQuestion,
        ],
      },
    ],
  };
  expect(compareDraft(draft, [group])).toEqual([
    { group: 0, dialogue: 0, status: "same", selected: false },
    { group: 0, dialogue: 1, status: "same-question", selected: true },
    { group: 1, dialogue: 0, status: "same-scene", selected: true },
    { group: 1, dialogue: 1, status: "new", selected: true },
    { group: 1, dialogue: 2, status: "new", selected: true },
    { group: 1, dialogue: 3, status: "same", selected: false },
  ]);
});
