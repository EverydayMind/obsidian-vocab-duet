import { expect, test } from "vitest";
import {
  cleanQuery,
  detect,
  hasHangul,
  queryKey,
} from "../../src/core/languages";

test("detects from letters alone and keeps the chosen language for Korean or ambiguous input", () => {
  expect(detect("OK 사인", "ja")).toBe("ja");
  expect(detect("予約", "en")).toBe("ja");
  expect(detect("don't", "ja")).toBe("en");
  expect(detect("123", "ja")).toBe("ja");
  expect(hasHangul("ᄀ")).toBe(true);
  expect(queryKey("  ＣＵＴ　 Straße ΣΑΣ  İ ")).toBe("cut strasse σασ i̇");
});

test("cleans a one-line query and counts code points", () => {
  expect(cleanQuery("\n cut\t  off  \r\n")).toEqual({
    ok: true,
    query: "cut off",
  });
  expect(cleanQuery("cut off")).toEqual({ ok: false, reason: "lines" });
  expect(cleanQuery("cut\r\noff")).toEqual({ ok: false, reason: "lines" });
  expect(cleanQuery(" \t ")).toEqual({ ok: false, reason: "empty" });
  expect(cleanQuery("🦉".repeat(80))).toEqual({
    ok: true,
    query: "🦉".repeat(80),
  });
  expect(cleanQuery("🦉".repeat(81))).toEqual({ ok: false, reason: "long" });
});
