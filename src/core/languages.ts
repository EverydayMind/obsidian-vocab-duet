import type { LanguageCode } from "./types";

export interface Language {
  code: LanguageCode;
  locale: string;
  nameKo: string;
  nameEn: string;
  script: string;
  style: string;
  reading: string;
  rubyName: string;
  ruby: string;
}

export const LANGUAGES: Record<LanguageCode, Language> = {
  en: {
    code: "en",
    locale: "en-US",
    nameKo: "영어",
    nameEn: "English",
    script: "[A-Za-zÀ-ɏ]+",
    style:
      "Contemporary spoken American English: contractions, phrasal verbs, everyday fillers and short natural replies. Never stiff textbook sentences that nobody says out loud.",
    reading:
      "American pronunciation in IPA between slashes, e.g. /ˌrezərˈveɪʃən/",
    rubyName: "",
    ruby: "",
  },
  ja: {
    code: "ja",
    locale: "ja-JP",
    nameKo: "일본어",
    nameEn: "Japanese",
    script: "(?=.*[ぁ-ヿ一-鿿々])[A-Za-zＡ-Ｚａ-ｚぁ-ヿ一-鿿々〆ー]+",
    style:
      "Spoken Japanese as natives really use it: drop subjects and particles where natives do, use sentence-final particles (ね, よ, かな, っけ), and move between です・ます, casual speech and 敬語 to suit the relationship. Avoid あなた and anything that sounds translated.",
    reading: "the reading in hiragana (katakana words: leave empty)",
    rubyName: "후리가나",
    ruby: "In `text`, write every word that contains kanji as {base|reading}, with the reading in hiragana that fits the context: {明日|あした}、{行|い}きます、{今日|きょう}. A number goes inside the braces with its counter and is spelled out in the reading: {3人|さんにん}、{4時|よじ}. No kanji may appear outside braces. Leave kana-only and Latin words as they are. The item keeps its asterisks, outside the braces: **{予約|よやく}**.",
  },
};

export function hasHangul(text: string): boolean {
  return /[ᄀ-ᇿ㄰-㆏가-힯]/u.test(text);
}

export function detect(query: string, current: LanguageCode): LanguageCode {
  if (hasHangul(query)) return current;
  const letters = query.replace(/[^\p{L}]/gu, "");
  return (
    Object.values(LANGUAGES).find(({ script }) =>
      new RegExp(`^(?:${script})$`, "u").test(letters),
    )?.code ?? current
  );
}

// Python also treats the four ASCII information separators as whitespace.
const separators = String.fromCharCode(28, 29, 30, 31);
const whitespace = "[\\p{White_Space}" + separators + "]";
const spaceRun = new RegExp(whitespace + "+", "gu");
const outerSpace = new RegExp(
  "^" + whitespace + "+|" + whitespace + "+$",
  "gu",
);
const lineBreak = new RegExp(
  "[\\r\\n\\v\\f\\p{Zl}\\p{Zp}" +
    separators.slice(0, 3) +
    String.fromCharCode(133) +
    "]",
  "u",
);

export function collapseSpaces(text: string): string {
  return text.replace(spaceRun, " ").replace(/^ | $/g, "");
}

export function queryKey(query: string): string {
  return collapseSpaces(
    query
      .normalize("NFKC")
      .toLowerCase()
      .replace(/ß/g, "ss")
      .replace(/ς/g, "σ"),
  );
}

export function cleanQuery(
  text: string,
):
  | { ok: true; query: string }
  | { ok: false; reason: "empty" | "lines" | "long" } {
  const trimmed = text.replace(outerSpace, "");
  if (!trimmed) return { ok: false, reason: "empty" };
  if (lineBreak.test(trimmed)) return { ok: false, reason: "lines" };
  const query = collapseSpaces(trimmed);
  return !query
    ? { ok: false, reason: "empty" }
    : [...query].length > 80
      ? { ok: false, reason: "long" }
      : { ok: true, query };
}
