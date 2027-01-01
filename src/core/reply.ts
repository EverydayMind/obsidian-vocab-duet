import { groupUsages } from "./compare";
import { primary, scriptCheck } from "./languages";
import { mark, parseMarkup, plain } from "./markup";
import { isScene } from "./scenes";
import type {
  Dialogue,
  LanguageCode,
  Speaker,
  Usage,
  UsageGroup,
} from "./types";

export interface Draft {
  understood: boolean;
  message: string;
  groups: UsageGroup[];
  received: number;
  dropped: number;
  truncated: boolean;
}

export type ReplyProblem = "empty" | "not-json" | "no-dialogues";

function field(value: unknown, key: string): unknown {
  if (
    typeof value !== "object" ||
    value === null ||
    Array.isArray(value) ||
    !Object.prototype.hasOwnProperty.call(value, key)
  )
    return undefined;
  return (value as Record<string, unknown>)[key];
}

function line(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const clean = value
    .replace(/[\s\p{Cc}]+/gu, (space) =>
      /[\p{Cc}\p{Zl}\p{Zp}]/u.test(space) ? " " : space,
    )
    .trim();
  return [...clean].length <= 500 ? clean : undefined;
}

/** Models put braces around words without a reading, or close them twice. */
function foreign(value: unknown): string | undefined {
  return line(value)?.replace(
    /(\{[^{}|*]+\|[^{}|*]+\})|\{([^{}|*]+)\}|\}/gu,
    "$1$2",
  );
}

/** Korean has no readings, yet models add them next to Japanese lines. */
function korean(value: unknown): string | undefined {
  return line(value)?.replace(
    /\{([^{}|*]+)(?:\|[^{}|*\p{Script=Hangul}]+)?\}/gu,
    "$1",
  );
}

function speaker(value: unknown): Speaker {
  return value === "female" || value === "male" ? value : "any";
}

interface ReplyLanguage {
  code: string;
  check: ReturnType<typeof scriptCheck>;
}

function translatedLine(raw: unknown, code: string): string | undefined {
  return code === "ko"
    ? korean(raw)
    : line(raw)?.replace(/\{([^{}|*]+)(?:\|[^{}|*]+)?\}/gu, "$1");
}

function checkHeadword(
  raw: unknown,
  { code, check }: ReplyLanguage,
): Usage | null {
  const word = foreign(field(raw, "word"));
  const say = foreign(field(raw, "say"));
  const reading = line(field(raw, "reading"));
  const pos = line(field(raw, "pos_" + code));
  const meaning = translatedLine(field(raw, "meaning_" + code), code);
  const note = translatedLine(field(raw, "note_" + code), code);
  if (
    word === undefined ||
    say === undefined ||
    reading === undefined ||
    pos === undefined ||
    meaning === undefined ||
    note === undefined ||
    !parseMarkup(word) ||
    !parseMarkup(say)
  )
    return null;
  const head = plain(word);
  const spoken = plain(say);
  if (!head || !check.learned(head)) return null;
  return {
    word: head,
    reading: reading === head ? "" : reading,
    pos,
    meaning,
    note,
    say: spoken === head || !check.learned(spoken) ? "" : spoken,
  };
}

function checkDialogue(
  raw: unknown,
  usage: Usage,
  query: string,
  { code, check }: ReplyLanguage,
): Dialogue | null {
  const questionRaw = field(raw, "question");
  const answerRaw = field(raw, "answer");
  let question = foreign(field(questionRaw, "text"));
  let answer = foreign(field(answerRaw, "text"));
  const questionTranslation = translatedLine(field(questionRaw, code), code);
  const answerTranslation = translatedLine(field(answerRaw, code), code);
  const situation = translatedLine(field(raw, "situation_" + code), code);
  const scene = line(field(raw, "scene"));
  if (
    !question ||
    !answer ||
    !questionTranslation ||
    !answerTranslation ||
    !situation ||
    !scene ||
    !isScene(scene)
  )
    return null;
  if (!parseMarkup(question) || !parseMarkup(answer)) return null;
  if (!(question + answer).includes("**")) {
    const words = [usage.word, query];
    question = mark(question, words);
    answer = mark(answer, words);
  }
  const q = parseMarkup(question);
  const a = parseMarkup(answer);
  if (
    !q?.length ||
    !a?.length ||
    !parseMarkup(questionTranslation)?.length ||
    !parseMarkup(answerTranslation)?.length ||
    !check.learned(question + answer) ||
    !check.translation(questionTranslation) ||
    !check.translation(answerTranslation) ||
    ![...q, ...a].some(({ marked }) => marked)
  )
    return null;
  return {
    scene,
    situation,
    question,
    questionTranslation,
    answer,
    answerTranslation,
    asker: speaker(field(raw, "asker")),
    answerer: speaker(field(raw, "answerer")),
  };
}

interface ReplyParts {
  understood: unknown;
  message: unknown;
  headwords: unknown[];
  dialogues: unknown[];
  received: number;
  truncated: boolean;
}

function valueEnd(text: string, start: number): number {
  const first = text[start];
  if (first !== '"' && first !== "{" && first !== "[") {
    let end = start;
    while (end < text.length && !/[,}\] \t\r\n]/u.test(text[end] ?? "")) end++;
    return end === text.length ? -1 : end;
  }
  let depth = 0;
  let quoted = false;
  for (let index = start; index < text.length; index++) {
    const char = text[index];
    if (quoted) {
      if (char === "\\") index++;
      else if (char === '"') {
        quoted = false;
        if (!depth) return index + 1;
      }
    } else if (char === '"') quoted = true;
    else if (char === "{" || char === "[") depth++;
    else if ((char === "}" || char === "]") && --depth === 0) return index + 1;
  }
  return -1;
}

function hasIntegerNumber(text: string, start: number, end: number): boolean {
  // JSON.parse merges 1, 1.0 and 1e0. Python checks the original integer type.
  const token = /[^ \t\r\n,:]/gu;
  token.lastIndex = start + 1;
  let integer = false;
  for (
    let key = token.exec(text);
    key?.[0] === '"' && key.index < end;
    key = token.exec(text)
  ) {
    const afterKey = valueEnd(text, key.index);
    token.lastIndex = afterKey;
    const value = token.exec(text);
    if (!value) break;
    const afterValue = valueEnd(text, value.index);
    if (JSON.parse(text.slice(key.index, afterKey)) === "number") {
      integer = /^-?[0-9]+$/u.test(text.slice(value.index, afterValue));
    }
    token.lastIndex = afterValue;
  }
  return integer;
}

function readParts(text: string, code: string): ReplyParts | null {
  const start = text.search(/\{(?=[ \t\r\n]*(?:"|\}|$))/u);
  if (start < 0) return null;
  let index = start + 1;
  const result: ReplyParts = {
    understood: undefined,
    message: undefined,
    headwords: [],
    dialogues: [],
    received: 0,
    truncated: true,
  };
  function skipSpace() {
    while (index < text.length && /[ \t\r\n]/u.test(text[index] ?? "")) index++;
  }
  function take(char: string) {
    skipSpace();
    if (text[index] !== char) return false;
    index++;
    return true;
  }
  function value(end: number): unknown {
    const raw: unknown = JSON.parse(text.slice(index, end));
    index = end;
    return raw;
  }
  try {
    if (take("}")) return { ...result, truncated: false };
    while (index < text.length) {
      if (text[index] !== '"') return null;
      const keyEnd = valueEnd(text, index);
      if (keyEnd < 0) break;
      const key = value(keyEnd);
      if (!take(":")) return index === text.length ? result : null;
      skipSpace();
      if (index === text.length) break;
      if ((key === "dialogues" || key === "headwords") && take("[")) {
        const items = key === "dialogues" ? result.dialogues : result.headwords;
        const limit = key === "dialogues" ? 40 : 20;
        if (!take("]")) {
          while (true) {
            const end = valueEnd(text, index);
            if (end < 0) return result;
            const start = index;
            const item = value(end);
            if (key === "dialogues") result.received++;
            if (items.length < limit) {
              const number =
                key === "headwords" ? field(item, "number") : undefined;
              items.push(
                key === "dialogues" ||
                  (typeof number === "number" &&
                    Number.isSafeInteger(number) &&
                    hasIntegerNumber(text, start, end))
                  ? item
                  : null,
              );
            }
            if (take("]")) break;
            if (!take(",")) return index === text.length ? result : null;
            skipSpace();
          }
        }
      } else {
        const end = valueEnd(text, index);
        if (end < 0) break;
        const item = value(end);
        if (key === "understood") result.understood = item;
        if (key === "message_" + code) result.message = item;
      }
      if (take("}")) return { ...result, truncated: false };
      if (!take(",")) return index === text.length ? result : null;
      skipSpace();
    }
  } catch {
    return null;
  }
  return result;
}

export function readReply(
  text: string,
  input: {
    query: string;
    language: LanguageCode;
    translation?: string;
    known?: readonly UsageGroup[];
  },
): { ok: true; draft: Draft } | { ok: false; problem: ReplyProblem } {
  if (!text.trim()) return { ok: false, problem: "empty" };
  const translation = input.translation ?? "ko";
  const code = primary(translation);
  const language = { code, check: scriptCheck(input.language, translation) };
  const parts = readParts(text, code);
  if (!parts) return { ok: false, problem: "not-json" };
  const understood = parts.understood !== false;
  const message = line(parts.message) ?? "";
  const known = input.known ?? [];
  const byNumber = new Map<number, UsageGroup>(
    known.map(({ usage }, index) => [index + 1, { usage, dialogues: [] }]),
  );
  for (const raw of parts.headwords) {
    const number = field(raw, "number");
    if (
      typeof number !== "number" ||
      !Number.isSafeInteger(number) ||
      number <= known.length ||
      byNumber.has(number)
    )
      continue;
    const usage = checkHeadword(raw, language);
    if (usage) byNumber.set(number, { usage, dialogues: [] });
  }
  let kept = 0;
  if (understood) {
    for (const raw of parts.dialogues) {
      const number = field(raw, "headword");
      // Python's dialogue lookup treats true as the numeric key 1.
      const group =
        typeof number === "number"
          ? byNumber.get(number)
          : number === true
            ? byNumber.get(1)
            : undefined;
      if (!group) continue;
      const dialogue = checkDialogue(raw, group.usage, input.query, language);
      if (dialogue) {
        group.dialogues.push(dialogue);
        kept++;
      }
    }
  }
  if (!kept && (understood || !message))
    return { ok: false, problem: "no-dialogues" };
  const groups = groupUsages(
    [...byNumber].sort(([a], [b]) => a - b).map(([, group]) => group),
  ).filter(({ dialogues }) => dialogues.length);
  return {
    ok: true,
    draft: {
      understood,
      message,
      groups,
      received: parts.received,
      dropped: parts.received - kept,
      truncated: parts.truncated,
    },
  };
}
