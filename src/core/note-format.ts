import { parseMarkup, plain } from "./markup";
import { NoteContext } from "./save-plan";
import { sceneKey, sceneLabel } from "./scenes";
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
    `> [!vocab-${language}-v1] ${text(query)}`,
    `> - 표제어 · ${emphasize(text(usage.word))}`,
  ];
  if (usage.reading) lines.push(`> - 발음 · ${text(usage.reading)}`);
  if (usage.say) lines.push(`> - 음성용 표기 · ${text(usage.say)}`);
  lines.push(
    `> - 품사 · ${text(usage.pos)}`,
    `> - 뜻 · ${text(usage.meaning)}`,
  );
  if (usage.note) lines.push(`> - 설명 · ${text(usage.note)}`);
  for (const dialogue of dialogues) {
    lines.push(`> - 상황 · ${text(dialogue.situation)}`);
    if (dialogue.scene)
      lines.push(`>   - 장면 · ${text(sceneLabel(dialogue.scene))}`);
    lines.push(
      `>   - 화자 · ${dialogue.asker} / ${dialogue.answerer}`,
      `>   - Q. ${escapeMarkup(dialogue.question)}`,
      `>   - 질문 뜻 · ${escapeMarkup(dialogue.questionKo)}`,
      `>   - A. ${escapeMarkup(dialogue.answer)}`,
      `>   - 대답 뜻 · ${escapeMarkup(dialogue.answerKo)}`,
    );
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

interface IndexedDialogue {
  dialogue: Dialogue;
  question: number;
  answer: number;
}

function speaker(value: string | undefined): Speaker {
  return value === "female" || value === "male" ? value : "any";
}

function read(
  entries: readonly Entry[],
  decode: (value: string) => string,
  word: (value: string) => string,
) {
  const usage: Usage = {
    word: "",
    reading: "",
    say: "",
    pos: "",
    meaning: "",
    note: "",
  };
  const dialogues: (IndexedDialogue & { first: number; last: number })[] = [];
  let current: (typeof dialogues)[number] | undefined;
  let unknown = 0;
  for (const [index, entry] of entries.entries()) {
    const separator = entry.text.indexOf(" · ");
    const label = separator < 0 ? entry.text : entry.text.slice(0, separator);
    const raw = separator < 0 ? "" : entry.text.slice(separator + 3);
    const value = decode(raw);
    if (label === "상황" && separator >= 0) {
      current = {
        dialogue: {
          scene: "",
          situation: value,
          question: "",
          questionKo: "",
          answer: "",
          answerKo: "",
          asker: "any",
          answerer: "any",
        },
        first: index,
        last: index,
        question: -1,
        answer: -1,
      };
      dialogues.push(current);
      continue;
    }
    if (current) current.last = index;
    if (
      entry.text.startsWith("Q. ") ||
      entry.text.startsWith("A. ") ||
      label === "Q." ||
      label === "A."
    ) {
      if (!current) {
        unknown++;
      } else if (entry.text.startsWith("Q.")) {
        current.dialogue.question = decode(entry.text.slice(3));
        current.question = index;
      } else {
        current.dialogue.answer = decode(entry.text.slice(3));
        current.answer = index;
      }
      continue;
    }
    if (separator < 0) {
      unknown++;
      continue;
    }
    switch (label) {
      case "표제어":
        usage.word = word(raw);
        break;
      case "발음":
        usage.reading = value;
        break;
      case "음성용 표기":
        usage.say = value;
        break;
      case "품사":
        usage.pos = value;
        break;
      case "뜻":
        usage.meaning = value;
        break;
      case "설명":
        usage.note = value;
        break;
      case "장면":
        if (current) {
          current.dialogue.scene = sceneKey(value);
        } else unknown++;
        break;
      case "화자": {
        if (!current) {
          unknown++;
          break;
        }
        const [asker, answerer] = value.split("/").map((part) => part.trim());
        current.dialogue.asker = speaker(asker);
        current.dialogue.answerer = speaker(answerer);
        break;
      }
      case "질문 뜻":
        if (current) {
          current.dialogue.questionKo = value;
        } else unknown++;
        break;
      case "대답 뜻":
        if (current) {
          current.dialogue.answerKo = value;
        } else unknown++;
        break;
      default:
        unknown++;
    }
  }
  return {
    usage: usage.word ? usage : null,
    dialogues: dialogues.filter(
      ({ question, answer }) => question >= 0 && answer >= 0,
    ),
    unknown,
  };
}

export function readEntries(entries: readonly Entry[]): {
  usage: Usage | null;
  dialogues: IndexedDialogue[];
  unknown: number;
} {
  const { usage, dialogues, unknown } = read(
    entries,
    (value) => value,
    (value) => (parseMarkup(value) ? plain(value) : value),
  );
  return {
    usage,
    dialogues: dialogues.map(({ dialogue, question, answer }) => ({
      dialogue,
      question,
      answer,
    })),
    unknown,
  };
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
    const parsed = read(entries, unescape, noteWord);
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
      const header = /^[ \t]*\[!vocab-(en|ja)-v1\][+-]?(?:[ \t](.*))?$/u.exec(
        quote,
      );
      const language = header?.[1];
      if (language === "en" || language === "ja") {
        block = {
          language,
          query: unescape(header?.[2] ?? ""),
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
      entries.push({ depth: entry[1]?.length ?? 0, text: entry[2] });
      positions.push(index);
    } else if (quote.trim()) {
      entries.push({ depth: 0, text: quote.trim() });
      positions.push(index);
    }
  }
  finish();
  return blocks;
}
