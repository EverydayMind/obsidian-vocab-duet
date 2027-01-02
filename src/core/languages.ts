export interface Language {
  style: string;
  reading: string;
  ruby: string;
}

const instructions = {
  en: {
    style:
      "Contemporary spoken American English: contractions, phrasal verbs, everyday fillers and short natural replies. Never stiff textbook sentences that nobody says out loud.",
    reading:
      "American pronunciation in IPA between slashes, e.g. /ˌrezərˈveɪʃən/",
    ruby: "",
  },
  ja: {
    style:
      "Spoken Japanese as natives really use it: drop subjects and particles where natives do, use sentence-final particles (ね, よ, かな, っけ), and move between です・ます, casual speech and 敬語 to suit the relationship. Avoid あなた and anything that sounds translated.",
    reading: "the reading in hiragana (katakana words: leave empty)",
    ruby: "In `text`, write every word that contains kanji as {base|reading}, with the reading in hiragana that fits the context: {明日|あした}、{行|い}きます、{今日|きょう}. A number goes inside the braces with its counter and is spelled out in the reading: {3人|さんにん}、{4時|よじ}. No kanji may appear outside braces. Leave kana-only and Latin words as they are. The item keeps its asterisks, outside the braces: **{予約|よやく}**.",
  },
};

export function languageTag(text: string): string | undefined {
  const tag = text.trim();
  const shape =
    /^(?:[a-z]{2,3}|[a-z]{5,8})(?:-[a-z]{4})?(?:-(?:[a-z]{2}|[0-9]{3}))?(?:-(?:[a-z0-9]{5,8}|[0-9][a-z0-9]{3}))*$/iu;
  if (!shape.test(tag)) return;
  try {
    const canonical = new Intl.Locale(tag).baseName;
    return shape.test(canonical) ? canonical : undefined;
  } catch {
    return undefined;
  }
}

export function languageName(tag: string, uiLocale: string): string {
  return new Intl.DisplayNames([uiLocale], { type: "language" }).of(tag) ?? tag;
}

export function primary(tag: string): string {
  return new Intl.Locale(tag).language;
}

function scripts(tag: string): string[] {
  const script = new Intl.Locale(tag).maximize().script;
  switch (script) {
    case "Jpan":
      return ["Hira", "Kana", "Hani"];
    case "Kore":
      return ["Hang"];
    case "Hans":
    case "Hant":
      return ["Hani"];
    case undefined:
    case "Zzzz":
      return [];
    default:
      return scriptPattern(script) ? [script] : [];
  }
}

function scriptPattern(
  script: string,
  property = "Script",
): RegExp | undefined {
  try {
    return new RegExp("\\p{" + property + "=" + script + "}", "u");
  } catch {
    return undefined;
  }
}

/** Whether most words of a text have letters of the language. */
export function writtenIn(text: string, tag: string): boolean {
  const patterns = scripts(tag).map((script) =>
    scriptPattern(script, "Script_Extensions"),
  );
  const words = text.match(/\S*\p{L}\S*/gu) ?? [];
  const own = words.filter((word) => patterns.some((re) => re?.test(word)));
  return !patterns.length || own.length * 2 >= words.length;
}

export function learningLanguage(
  tag: string,
  languages: readonly string[],
): string | undefined {
  if (languages.includes(tag)) return tag;
  const { language, script } = new Intl.Locale(tag).maximize();
  const matches = languages.filter((code) => {
    const locale = new Intl.Locale(code).maximize();
    return locale.language === language && locale.script === script;
  });
  return matches.length === 1 ? matches[0] : undefined;
}

export function scriptCheck(language: string, translation: string) {
  const learned = scripts(language);
  const translated = scripts(translation);
  const shared = translated.some((script) => learned.includes(script));
  const required = shared
    ? []
    : translated.map((script) => scriptPattern(script));
  const excluded = translated
    .filter((script) => script !== "Latn" && !learned.includes(script))
    .map((script) => scriptPattern(script));
  return {
    learned: (text: string) => !excluded.some((pattern) => pattern?.test(text)),
    translation: (text: string) =>
      !required.length || required.some((pattern) => pattern?.test(text)),
  };
}

export function detect(
  query: string,
  current: string,
  languages: readonly string[] = ["en", "ja"],
  translation = "ko",
): string {
  const letters = [...query.normalize("NFKC")].filter((char) =>
    /\p{L}/u.test(char),
  );
  const nonLatin = letters.filter((char) => !/\p{Script=Latin}/u.test(char));
  const sample = nonLatin.length ? nonLatin : letters;
  const matches = (tag: string) => {
    const patterns = scripts(tag).map((script) =>
      scriptPattern(script, "Script_Extensions"),
    );
    return (
      sample.length &&
      sample.every((char) => patterns.some((pattern) => pattern?.test(char)))
    );
  };
  if (matches(translation) || matches(current)) return current;
  return languages.find(matches) ?? current;
}

export function speechLocale(tag: string): string {
  return tag === "en" ? "en-US" : tag === "ja" ? "ja-JP" : tag;
}

export function languageInstructions(tag: string): Language {
  if (tag === "en" || tag === "en-US") return instructions.en;
  if (primary(tag) === "ja") return instructions.ja;
  const name = languageName(tag, "en");
  return {
    style: `Contemporary spoken ${name} as natives really use it with each other: the everyday words, contractions, particles and short natural replies of conversation, with the politeness that fits the relationship. Never stiff textbook sentences that nobody says out loud.`,
    reading: `the pronunciation in the notation that learners of ${name} are used to (for example pinyin with tone marks for Chinese, romanization for Korean or Thai, IPA between slashes for most other languages)`,
    ruby: "",
  };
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
