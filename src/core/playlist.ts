import type {
  SpeechItem,
  SpeechPronunciation,
  SpeechVoiceHint,
} from "../../contracts/speech-playback-v1/index";
import { speechLocale, writtenIn } from "./languages";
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

/** One item for each sentence of a paragraph. */
export function passageItems(
  segments: readonly Segment[],
  language: LanguageCode,
): SpeechItem[] {
  const all = segments.map(({ text }) => text).join("");
  if (!/[\p{L}\p{Nd}]/u.test(all) || !writtenIn(all, language)) return [];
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
