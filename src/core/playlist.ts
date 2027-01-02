import type {
  SpeechItem,
  SpeechPronunciation,
  SpeechVoiceHint,
} from "../../contracts/speech-playback-v1/index";
import { speechLocale, writtenIn } from "./languages";
import { learnedLine } from "./text-language";
import { align, parseMarkup, type Segment } from "./markup";
import type { Dialogue, LanguageCode, Usage, UsageGroup } from "./types";

type Sex = "female" | "male";
const other = { female: "male", male: "female" } as const;

function sex(hint: string): Sex | undefined {
  return hint === "female" || hint === "male" ? hint : undefined;
}

export function cast(
  asker: string,
  answerer: string,
): { question: Sex; answer: Exclude<SpeechVoiceHint, "neutral"> } {
  const requestedAnswer = sex(answerer);
  const question =
    sex(asker) ?? (requestedAnswer ? other[requestedAnswer] : "female");
  const answer = requestedAnswer ?? other[question];
  return { question, answer: answer === question ? `${answer}2` : answer };
}

function pronunciation(
  segments: readonly Segment[],
): SpeechPronunciation | undefined {
  if (!segments.some(({ reading }) => reading)) return undefined;
  return {
    segments: segments.map(({ text, reading }) =>
      reading ? { text, reading } : { text },
    ),
  };
}

export function lineItem(
  id: string,
  text: string,
  language: LanguageCode,
  hint: SpeechVoiceHint,
  pauseAfterMs: number,
): SpeechItem {
  const segments = parseMarkup(text) ?? [{ text }];
  const item: SpeechItem = {
    id,
    text: segments.map((segment) => segment.text).join(""),
    lang: speechLocale(language),
    voiceHint: hint,
    pauseAfterMs,
  };
  const readings = pronunciation(segments);
  if (readings) item.pronunciation = readings;
  return item;
}

function sentences(text: string, language: string): string[] {
  const segmenter = new Intl.Segmenter(language, { granularity: "sentence" });
  // At most 1,000 characters, so that even pairs of code units stay in the limit.
  return Array.from(
    segmenter.segment(text),
    ({ segment }) => segment.match(/[^]{1,1000}(?:\s|$)|[^]{1,1000}/gu) ?? [],
  ).flat();
}

function slice(segments: readonly Segment[], from: number, to: number) {
  let at = 0;
  return segments.flatMap((segment): Segment[] => {
    const text = segment.text.slice(
      Math.max(0, from - at),
      Math.max(0, to - at),
    );
    at += segment.text.length;
    return text ? [text === segment.text ? segment : { text }] : [];
  });
}

/** The text without the lines that are not in the language, as long as before. */
function ownLines(text: string, language: LanguageCode): string {
  const lines = text
    .split("\n")
    .map((line) =>
      learnedLine(line.trim(), true) &&
      /[\p{L}\p{Nd}]/u.test(line) &&
      writtenIn(line, language)
        ? line
        : " ".repeat(line.length),
    );
  // A sentence goes on in the next line, but not across a line left out.
  return lines.reduce(
    (before, line, index) =>
      before + (lines[index - 1]?.trim() && line.trim() ? " " : "\n") + line,
  );
}

/** One item for each sentence of a paragraph. */
export function passageItems(
  paragraph: readonly Segment[],
  language: LanguageCode,
): SpeechItem[] {
  const all = ownLines(paragraph.map(({ text }) => text).join(""), language);
  let at = 0;
  const segments = paragraph.map((segment) => ({
    ...segment,
    text: all.slice(at, (at += segment.text.length)),
  }));
  const items: SpeechItem[] = [];
  let end = 0;
  for (const sentence of sentences(all, language)) {
    end += sentence.length;
    const text = sentence.trim();
    if (!text) continue;
    const from = end - sentence.trimStart().length;
    const item: SpeechItem = {
      id: String(items.length),
      text,
      lang: speechLocale(language),
      pauseAfterMs: 350,
    };
    const readings = pronunciation(slice(segments, from, from + text.length));
    if (readings) item.pronunciation = readings;
    items.push(item);
  }
  const last = items.at(-1);
  if (last) last.pauseAfterMs = 1000;
  return items;
}

export function headwordItem(
  id: string,
  usage: Usage,
  language: LanguageCode,
): SpeechItem {
  const strip = (text: string) => text.replace(/[~〜～…]/g, "").trim();
  const text = strip(usage.word);
  const reading = strip(usage.reading);
  const sayAs = strip(usage.say);
  const item: SpeechItem = {
    id,
    text,
    lang: speechLocale(language),
    kind: "headword",
  };
  const readings =
    language.split("-")[0] === "ja" && /^[ぁ-ゖァ-ヺー]+$/u.test(reading)
      ? pronunciation(align(text, reading))
      : sayAs
        ? { sayAs }
        : undefined;
  if (readings) item.pronunciation = readings;
  return item;
}

export function dialogueItems(
  idPrefix: string,
  dialogue: Dialogue,
  language: LanguageCode,
): SpeechItem[] {
  const voices = cast(dialogue.asker, dialogue.answerer);
  return [
    lineItem(
      `${idPrefix}:question`,
      dialogue.question,
      language,
      voices.question,
      350,
    ),
    lineItem(
      `${idPrefix}:answer`,
      dialogue.answer,
      language,
      voices.answer,
      1000,
    ),
  ];
}

export function groupItems(
  idPrefix: string,
  group: UsageGroup,
  language: LanguageCode,
): SpeechItem[] {
  return [
    headwordItem(`${idPrefix}:headword`, group.usage, language),
    ...group.dialogues.flatMap((dialogue, index) =>
      dialogueItems(`${idPrefix}:${index}`, dialogue, language),
    ),
  ];
}
