import { expect, test } from "vitest";
import {
  buildRequest,
  requestAsText,
  schemaInstruction,
} from "../../src/core/prompt";
import { group } from "./examples";

test("quick requests put the item's common uses first", () => {
  const request = buildRequest({
    query: "cut off",
    language: "en",
    size: "quick",
  });
  expect(request.asked).toBe(3);
  expect(request.userPrompt).toMatch(
    /^Vocabulary item: cut off\n\nWrite three dialogues/,
  );
  expect(request.userPrompt).toContain("only the uses that get a dialogue");
  expect(requestAsText(request)).toBe(
    [
      request.systemPrompt,
      request.userPrompt,
      schemaInstruction(request.schema),
    ].join("\n\n"),
  );
});

test("quick continuations number new uses and include previously seen situations", () => {
  const request = buildRequest({
    query: "charge",
    language: "en",
    size: "quick",
    known: [group],
  });
  expect(request.schemaName).toBe("vocab_dialogues");
  expect(request.userPrompt).toContain(
    '1. charge 타동사 "(요금을) 청구하다" (1 dialogues)',
  );
  expect(request.userPrompt).toContain("Give priority to missing common uses");
  expect(request.userPrompt).toContain("numbered from 2");
  expect(request.userPrompt).toContain("fewest dialogues");
  expect(request.userPrompt).toContain(
    "- restaurant_cafe: 카페에서 우유 변경 요금을 묻는 손님",
  );
});

test("uses the primary translation tag and shares the common instructions", () => {
  const request = buildRequest({
    query: "réserver",
    language: "fr",
    translation: "pt-BR",
    size: "quick",
  });
  expect(request.systemPrompt).toContain(
    "Brazilian Portuguese speakers studying French",
  );
  expect(request.systemPrompt).toContain("Contemporary spoken French");
  expect(request.systemPrompt).toContain("Do you have a **reservation**?");
  expect(request.systemPrompt).not.toMatch(
    /[\p{Script=Hangul}俺]|\{base\|reading\}/u,
  );
  expect(JSON.stringify(request.schema)).toContain('"meaning_pt"');
  expect(JSON.stringify(request.schema)).not.toContain('"meaning_ko"');
});

test("includes voice and reading examples for the languages that use them", () => {
  const ko = buildRequest({
    query: "예약",
    language: "ko",
    translation: "en",
    size: "quick",
  }).systemPrompt;
  const ja = buildRequest({
    query: "予約",
    language: "ja",
    translation: "en",
    size: "quick",
  }).systemPrompt;
  expect(ko).toContain("언니");
  expect(ko).not.toContain("俺");
  expect(ko).not.toContain("あく");
  expect(ja).not.toContain("언니");
  expect(ja).toContain("俺");
  expect(ja).toContain("あく");
  expect(ja).toContain("{base|reading}");
});

test("uses the common style for a regional English tag", () => {
  const request = buildRequest({
    query: "queue",
    language: "en-GB",
    translation: "fr",
    size: "quick",
  });
  expect(request.systemPrompt).toContain("Contemporary spoken British English");
  expect(request.systemPrompt).not.toContain("American English");
});
