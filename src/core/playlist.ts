import type {
  SpeechItem,
  SpeechPronunciation,
  SpeechVoiceHint,
} from "../../contracts/speech-playback-v1/index";
import { speechLocale } from "./languages";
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
