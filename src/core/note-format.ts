import { languageTag } from "./languages";
import { parseMarkup, plain } from "./markup";
import { NoteContext } from "./save-plan";
import { sceneKey, sceneIcon } from "./scenes";
import type {
  Dialogue,
  LanguageCode,
  Speaker,
  Usage,
  UsageGroup,
} from "./types";

const special =
  /[\\*_[\]#$=%^~<>|`{}]|&(?=(?:#[0-9]+|#[xX][0-9a-fA-F]+|[A-Za-z][A-Za-z0-9]*);)/gu;
const escaped = /\\([\\*_[\]#$=%^~<>|`{}&])/gu;
const ruby = /\{([^{}|*]+)\|([^{}|*]+)\}/gu;

function oneLine(value: string): string {
  return value.replace(/[\r\n\p{Zl}\p{Zp}]+/gu, " ");
}

function escapeText(value: string): string {
  return value.replace(special, "\\$&");
}

function allowLeadingQuote(value: string): string {
  return value.replace(/^\\>/u, ">");
}

function escapeRuby(value: string): string {
  let result = "";
  let position = 0;
  for (const match of value.matchAll(ruby)) {
    const [token, base = "", reading = ""] = match;
    result +=
      escapeText(value.slice(position, match.index)) +
      `{${escapeText(base)}|${escapeText(reading)}}`;
    position = match.index + token.length;
  }
  return result + escapeText(value.slice(position));
}

function emphasize(value: string): string {
  const [, before = "", body = "", after = ""] =
    /^(\s*)(.*?)(\s*)$/su.exec(value) ?? [];
  return body ? `${before}**${body}**${after}` : before + after;
}

function escapeMarkup(value: string): string {
  const text = oneLine(value);
  if (!parseMarkup(text)) return allowLeadingQuote(escapeText(text));
  const escaped = text
    .split("**")
    .map((part, index) => {
      const content = escapeRuby(part);
      return index % 2 ? emphasize(content) : content;
    })
    .join("");
  return allowLeadingQuote(escaped);
}

function unescape(value: string): string {
  return value.replace(escaped, "$1");
}

export function formatGroup(
  group: UsageGroup,
  query: string,
  language: LanguageCode,
): string {
  const { usage, dialogues } = group;
  const text = (value: string) => allowLeadingQuote(escapeText(oneLine(value)));
  const lines = [
    `> [!vocab-${language}] ${text(query)}`,
    `> - 📖 ${emphasize(text(usage.word))}`,
  ];
  if (usage.reading) lines.push(`> - 🔊 ${text(usage.reading)}`);
  if (usage.say) lines.push(`> - 📢 ${text(usage.say)}`);
  lines.push(`> - 🧩 ${text(usage.pos)}`, `> - 💡 ${text(usage.meaning)}`);
  if (usage.note) lines.push(`> - 📝 ${text(usage.note)}`);
  for (const dialogue of dialogues) {
    const icon = sceneIcon(dialogue.scene);
    lines.push(`> - 🎬 ${icon ? icon + " " : ""}${text(dialogue.situation)}`);
    for (const [speaker, line, translation] of [
      [dialogue.asker, dialogue.question, dialogue.questionTranslation],
      [dialogue.answerer, dialogue.answer, dialogue.answerTranslation],
    ] as const) {
      lines.push(`>   - ${speakers[speaker]} ${escapeMarkup(line)}`);
      if (translation) lines.push(`>     - 🌐 ${escapeMarkup(translation)}`);
    }
  }
  return lines.join("\n");
}

export function formatGroups(
  groups: readonly UsageGroup[],
  query: string,
  language: LanguageCode,
): string {
  return groups
    .map((group) => formatGroup(group, query, language))
    .join("\n\n");
}

export interface SavedDialogue {
  dialogue: Dialogue;
  firstLine: number;
  lastLine: number;
  questionLine: number;
  answerLine: number;
}

export interface SavedBlock {
  language: LanguageCode;
  query: string;
  firstLine: number;
  lastLine: number;
  usage: Usage | null;
  dialogues: SavedDialogue[];
  unknown: number;
}

export interface Entry {
  depth: number;
  text: string;
}

const speakers = { female: "👩", male: "👨", any: "🧑" } as const;
const marks = {
  "📖": "word",
  "🔊": "reading",
  "📢": "say",
  "🧩": "pos",
  "💡": "meaning",
  "📝": "note",
  "🎬": "situation",
  "🌐": "translation",
} as const;

export function entryMarker(text: string) {
  const emoji =
    /^(📖|🔊|📢|🧩|💡|📝|🎬|🌐|[👩👨🧑]\uFE0F?\p{Emoji_Modifier}?(?:\u200D\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?)*)\uFE0F?[:：]?[ \t]?/u.exec(
      text,
    );
  if (emoji?.[1]) {
    const first = Array.from(emoji[1])[0];
    const speaker: Speaker | undefined =
      first === speakers.female
        ? "female"
        : first === speakers.male
          ? "male"
          : first === speakers.any
            ? "any"
            : undefined;
    const kind = speaker ? "person" : marks[first as keyof typeof marks];
    return { kind, speaker, raw: text.slice(emoji[0].length) };
  }
  const qa = /^([qa])(?:\s*[:：]\s*|\.\s+)/iu.exec(text);
  return {
    kind:
      qa?.[1]?.toLowerCase() === "q" ? "question" : qa ? "answer" : undefined,
    speaker: undefined,
    raw: text.slice(qa?.[0].length ?? 0),
  };
}

export function calloutLanguage(name: string): string | undefined {
  return /^vocab-/iu.test(name) ? languageTag(name.slice(6)) : undefined;
}

interface IndexedDialogue {
  dialogue: Dialogue;
  first: number;
  last: number;
  situation: number;
  question: number;
  answer: number;
  questionTranslation: number;
  answerTranslation: number;
}

function read(
  entries: readonly Entry[],
  decode: (value: string) => string,
  word: (value: string) => string,
  title: string,
) {
  const usage: Usage = {
    word: "",
    reading: "",
    say: "",
    pos: "",
    meaning: "",
    note: "",
  };
  const dialogues: IndexedDialogue[] = [];
  let current: IndexedDialogue | undefined;
  let lastLine: "question" | "answer" | undefined;
  let unknown = 0;
  function begin(index: number, situation = -1) {
    current = {
      dialogue: {
        scene: "",
        situation: "",
        question: "",
        answer: "",
        questionTranslation: "",
        answerTranslation: "",
        asker: "any",
        answerer: "any",
      },
      first: index,
      last: index,
      situation,
      question: -1,
      answer: -1,
      questionTranslation: -1,
      answerTranslation: -1,
    };
    dialogues.push(current);
    lastLine = undefined;
    return current;
  }
  for (const [index, entry] of entries.entries()) {
    const { kind, speaker, raw } = entryMarker(entry.text);
    if (kind === "situation") {
      const block = begin(index, index);
      const icon = /^(\p{Extended_Pictographic})\uFE0F?[ \t]?/u.exec(raw);
      block.dialogue.scene = sceneKey(icon?.[1] ?? "");
      block.dialogue.situation = decode(
        block.dialogue.scene ? raw.slice(icon?.[0].length) : raw,
      );
      continue;
    }
    if (kind && kind in usage) {
      const key = kind as keyof Usage;
      usage[key] = key === "word" ? word(raw) : decode(raw);
      continue;
    }
    if (kind === "person" || kind === "question" || kind === "answer") {
      const line =
        kind === "person"
          ? current && current.question >= 0 && current.answer < 0
            ? "answer"
            : "question"
          : kind;
      if (line === "answer" && (!current || current.answer >= 0)) continue;
      const block =
        line === "question" && (!current || current.question >= 0)
          ? begin(index)
          : current;
      if (!block) continue;
      block[line] = index;
      block.last = index;
      block.dialogue[line] = decode(raw);
      block.dialogue[line === "question" ? "asker" : "answerer"] =
        speaker ?? "any";
      lastLine = line;
      continue;
    }
    if (current && lastLine) {
      const spoken = current[lastLine];
      const field =
        lastLine === "question" ? "questionTranslation" : "answerTranslation";
      if (
        kind === "translation" ||
        (!kind &&
          current[field] < 0 &&
          spoken + 1 === index &&
          entry.depth > (entries[spoken]?.depth ?? 0))
      ) {
        current[field] = index;
        current.last = index;
        current.dialogue[field] = decode(raw);
        continue;
      }
    }
    unknown++;
  }
  const complete = dialogues.filter(
    ({ dialogue }) => dialogue.question && dialogue.answer,
  );
  if (!usage.word && complete.length) usage.word = title;
  return { usage: usage.word ? usage : null, dialogues: complete, unknown };
}

export function readEntries(entries: readonly Entry[], title = "") {
  return read(
    entries,
    (value) => value,
    (value) => (parseMarkup(value) ? plain(value) : value),
    title,
  );
}

function indent(text: string): number {
  let width = 0;
  for (const char of text) width += char === "\t" ? 4 - (width % 4) : 1;
  return width;
}

function noteWord(value: string): string {
  const wrapper = /^(\s*)\*\*([^]*?)\*\*(\s*)$/u.exec(value);
  if (wrapper?.[2]?.includes("\\"))
    return unescape((wrapper[1] ?? "") + wrapper[2] + (wrapper[3] ?? ""));
  const decoded = unescape(value);
  return parseMarkup(decoded) && !value.includes("\\")
    ? plain(decoded)
    : decoded;
}

export function readNote(text: string): SavedBlock[] {
  const lines = text.split(/\r?\n/u);
  const blocks: SavedBlock[] = [];
  const context = new NoteContext();
  let block: SavedBlock | undefined;
  let entries: Entry[] = [];
  let positions: number[] = [];
  function finish() {
    if (!block) return;
    const parsed = read(entries, unescape, noteWord, block.query);
    block.usage = parsed.usage;
    block.unknown = parsed.unknown;
    block.dialogues = parsed.dialogues.map(
      ({ dialogue, first, last, question, answer }) => ({
        dialogue,
        firstLine: positions[first] ?? 0,
        lastLine: positions[last] ?? 0,
        questionLine: positions[question] ?? 0,
        answerLine: positions[answer] ?? 0,
      }),
    );
    blocks.push(block);
    block = undefined;
    entries = [];
    positions = [];
  }

  for (const [index, line] of lines.entries()) {
    const visible = context.visible(line, index);
    const quote = /^[ \t]*>[ \t]?(.*)$/u.exec(line)?.[1];
    if (quote === undefined) {
      finish();
      continue;
    }
    if (!visible) {
      if (block) block.lastLine = index;
      continue;
    }
    if (/^[ \t]*\[!/u.test(quote)) {
      finish();
      const header = /^[ \t]*\[!([^\]]+)\][+-]?(?:[ \t](.*))?$/u.exec(quote);
      const language = calloutLanguage(header?.[1] ?? "");
      if (language) {
        block = {
          language,
          query: unescape(header?.[2]?.trim() ? header[2] : ""),
          firstLine: index,
          lastLine: index,
          usage: null,
          dialogues: [],
          unknown: 0,
        };
      }
      continue;
    }
    if (!block) continue;
    block.lastLine = index;
    const entry = /^([ \t]*)(?:[-+*]|\d+[.)])[ \t]+(.*)$/u.exec(quote);
    if (entry?.[2] !== undefined) {
      entries.push({ depth: indent(entry[1] ?? ""), text: entry[2] });
      positions.push(index);
    } else if (quote.trim()) {
      entries.push({ depth: 0, text: quote.trim() });
      positions.push(index);
    }
  }
  finish();
  return blocks;
}
