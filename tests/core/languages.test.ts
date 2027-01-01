import { expect, test } from "vitest";
import {
  cleanQuery,
  detect,
  languageName,
  languageInstructions,
  languageTag,
  scriptCheck,
  speechLocale,
  queryKey,
} from "../../src/core/languages";

test("detects from letters alone and keeps the chosen language for Korean or ambiguous input", () => {
  expect(detect("OK 사인", "ja")).toBe("ja");
  expect(detect("予約", "en")).toBe("ja");
  expect(detect("don't", "ja")).toBe("en");
  expect(detect("123", "ja")).toBe("ja");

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

test("canonicalizes only language, script, region and variant tags", () => {
  expect(languageTag(" ZH-hant-tw ")).toBe("zh-Hant-TW");
  expect(languageTag("es-419")).toBe("es-419");
  expect(languageTag("iw")).toBe("he");
  expect(languageTag("CA-Valencia")).toBe("ca-valencia");
  expect(languageTag("de-1996")).toBe("de-1996");
  for (const tag of ["en-v1", "en_US", "en-u-ca-gregory", "x-test", "🇬🇧"]) {
    expect(languageTag(tag)).toBeUndefined();
  }
  expect(languageName("fr", "ko")).toBe("프랑스어");
  expect(speechLocale("en")).toBe("en-US");
  expect(speechLocale("ja")).toBe("ja-JP");
  expect(speechLocale("pt-PT")).toBe("pt-PT");
});

test("detects scripts in order and keeps the current language on shared scripts", () => {
  const languages = ["fr", "en", "zh-TW", "ja", "ru", "ar"];
  expect(detect("école", "ja", languages, "ko")).toBe("fr");
  expect(detect("école", "en", languages, "ko")).toBe("en");
  expect(detect("école", "ja", languages, "en")).toBe("ja");
  expect(detect("預約", "fr", languages, "en")).toBe("zh-TW");
  expect(detect("予約", "ja", languages, "en")).toBe("ja");
  expect(detect("予約する", "fr", languages, "en")).toBe("ja");
  expect(detect("привет", "fr", languages, "en")).toBe("ru");
  expect(detect("كتاب", "fr", languages, "en")).toBe("ar");
});

test.each([
  ["ko", "en", "한글", "English", true, true],
  ["en", "ko", "English 한글", "ᄀ", false, true],
  ["ja", "ko", "漢字かな", "123", true, false],
  ["en", "fr", "Français", "123", true, true],
  ["ja", "zh-Hant", "漢字かな", "123", true, true],
  ["zh-CN", "ja", "漢字かな", "123", false, true],
  ["ru", "fr", "кириллица café", "café", true, true],
  ["fr", "ru", "café кириллица", "café", false, false],
  ["ar", "en", "كتاب en", "English", true, true],
  ["en", "ar", "English كتاب", "كتاب", false, true],
  ["fr", "qaa-Abcd", "café", "123", true, true],
])(
  "checks the scripts of learned %s and translation %s",
  (learned, translation, text, translated, validText, validTranslation) => {
    const check = scriptCheck(learned, translation);
    expect(check.learned(text)).toBe(validText);
    expect(check.translation(translated)).toBe(validTranslation);
  },
);

test("gives a regional tag the instructions of its language only where they fit", () => {
  expect(languageInstructions("ja-JP")).toBe(languageInstructions("ja"));
  expect(languageInstructions("en-US")).toBe(languageInstructions("en"));
  expect(languageInstructions("en-GB").style).toContain("British English");
});
