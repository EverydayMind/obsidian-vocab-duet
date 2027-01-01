import { expectTypeOf, test } from "vitest";
import type {
  Dialogue,
  LanguageCode,
  Speaker,
  Usage,
  UsageGroup,
} from "../../src/core/types";

test("core types expose the vocabulary and speaker fields", () => {
  expectTypeOf<LanguageCode>().toEqualTypeOf<"en" | "ja">();
  expectTypeOf<Speaker>().toEqualTypeOf<"female" | "male" | "any">();
  expectTypeOf<UsageGroup>().toEqualTypeOf<{
    usage: Usage;
    dialogues: Dialogue[];
  }>();
});
