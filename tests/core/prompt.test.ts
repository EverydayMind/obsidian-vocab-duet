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
