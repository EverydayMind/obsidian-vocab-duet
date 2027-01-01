import { hasScriptLetter, languageName } from "./languages";
import { calloutLanguage, entryMarker, readNote } from "./note-format";
import { NoteContext } from "./save-plan";

const quote = /^[ \t]{0,3}>[ \t]?/u;
const header = /^([ \t]*\[!)([^\]]+)(\][+-]?)([ \t]*)(.*)$/u;
const list = /^([ \t]*)(?:[-+*]|\d{1,9}[.)])[ \t]+(.*)$/u;
const heading = /^ {0,3}#{1,6}(?:[ \t]|$)/u;
const underline = /^ {0,3}(?:=+|-+)[ \t]*$/u;
const tableRule = /^ *\|? *:?-+:? *(?:\| *:?-+:? *)+\|? *$/u;
const rule = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/u;

function noteLines(lines: readonly string[]) {
  const context = new NoteContext();
  return lines.map((line, index) => {
    const before = context.open;
    const visible = context.visible(line, index);
    const body = quote.test(line) ? line.replace(quote, "") : undefined;
    return {
      line,
      body,
      visible,
      frontmatter: context.open === "frontmatter" || before === "frontmatter",
      hidden: !visible || !!context.open,
    };
  });
}

type NoteLines = ReturnType<typeof noteLines>;

function calloutAt(lines: NoteLines, index: number) {
  for (let first = index; first >= 0; first--) {
    const row = lines[first];
    if (row?.body === undefined) return;
    if (!row.visible) continue;
    const match = header.exec(row.body);
    if (!match) continue;
    const language = calloutLanguage(match[2]!);
    if (!language) return;
    let last = index;
    while (
      lines[last + 1]?.body !== undefined &&
      !(lines[last + 1]?.visible && header.test(lines[last + 1]!.body!))
    )
      last++;
    return { first, last, language, match };
  }
}

export function learnedLine(text: string, depth?: number): boolean {
  const { kind } = entryMarker(text.trimStart());
  if (!kind) return depth === undefined || depth === 0;
  return (
    kind === "word" ||
    kind === "person" ||
    kind === "question" ||
    kind === "answer"
  );
}

function paragraph(body: string): boolean {
  return (
    !!body.trim() &&
    !/^(?: {4}|\t|[ \t]*>| *<\/?(?:div|table|pre|details|section|blockquote|ul|ol)(?:\s|>))/iu.test(
      body,
    ) &&
    !list.test(body) &&
    !heading.test(body) &&
    !underline.test(body) &&
    !rule.test(body) &&
    !tableRule.test(body)
  );
}

function paragraphAt(rows: NoteLines, index: number): boolean {
  const row = rows[index];
  if (!row?.visible || row.body === undefined || !paragraph(row.body))
    return false;
  if (
    underline.test(rows[index + 1]?.body ?? "") ||
    tableRule.test(rows[index + 1]?.body ?? "")
  )
    return false;
  for (let previous = index - 1; previous >= 0; previous--) {
    const body = rows[previous]?.body;
    if (body === undefined || !body.trim() || header.test(body)) break;
    if (list.test(body)) return false;
    if (tableRule.test(body)) return !row.body.includes("|");
    if (!rows[previous]?.visible || !paragraph(body)) break;
  }
  return true;
}

function listDepth(rows: NoteLines, index: number, indent: string): number {
  if (!indent) return 0;
  for (let previous = index - 1; previous >= 0; previous--) {
    const body = rows[previous]?.body;
    if (body === undefined || header.test(body)) break;
    const item = list.exec(body);
    if (item && item[1]!.length < indent.length) return 1;
    if (!item && body.trim() && !/^[ \t]/u.test(body)) break;
  }
  return 0;
}

export function selectionLanguage(
  lines: readonly string[],
  first: number,
  last = first,
): string | undefined {
  const rows = noteLines(lines);
  const callout = calloutAt(rows, first);
  if (!callout || last > callout.last) return;
  for (let index = first; index <= last; index++) {
    if (index === callout.first) continue;
    const row = rows[index]!;
    if (row.hidden || row.body === undefined || quote.test(row.body)) return;
    const item = list.exec(row.body);
    const body = item?.[2] ?? row.body;
    if (
      !learnedLine(body, item ? listDepth(rows, index, item[1]!) : undefined) ||
      (!item &&
        (!paragraphAt(rows, index) || !hasScriptLetter(body, callout.language)))
    )
      return;
  }
  return callout.language;
}

function passageIn(rows: NoteLines, first: number, last: number): boolean {
  const range = rows.slice(first, last + 1);
  if (!range.slice(1).some((_, index) => paragraphAt(rows, first + index + 1)))
    return false;
  const [block] = readNote(range.map(({ line }) => line).join("\n"));
  return !block?.usage && !block?.dialogues.length;
}

export function editorPassage(lines: readonly string[], index: number) {
  const rows = noteLines(lines);
  const callout = calloutAt(rows, index);
  if (
    !callout ||
    quote.test(rows[index]?.body ?? "") ||
    !passageIn(rows, callout.first, callout.last)
  )
    return;
  return {
    first: callout.first,
    lines: lines.slice(callout.first, callout.last + 1),
  };
}

type Refusal =
  "markBlank" | "markFrontmatter" | "markBlock" | "markQuote" | "markRemove";
type Range = { first: number; last: number };
type MarkTarget =
  | ({ ok: true; language?: string; removable?: boolean } & Range)
  | { ok: false; reason: Refusal };

export function languageMarkTarget(
  lines: readonly string[],
  first: number,
  last: number,
): MarkTarget {
  const rows = noteLines(lines);
  if (rows.slice(first, last + 1).some((row) => row.frontmatter))
    return { ok: false, reason: "markFrontmatter" };
  if (rows[first]?.hidden || rows[last]?.hidden)
    return { ok: false, reason: "markBlock" };
  while (first <= last && !lines[first]?.trim()) first++;
  while (last >= first && !lines[last]?.trim()) last--;
  if (first > last) return { ok: false, reason: "markBlank" };

  const callout = calloutAt(rows, first);
  const otherQuote = ({ body, visible }: NoteLines[number]) =>
    body !== undefined && visible && (quote.test(body) || header.test(body));
  if (
    callout &&
    last <= callout.last &&
    !rows.slice(Math.max(first, callout.first + 1), last + 1).some(otherQuote)
  ) {
    // Without its header an entry or a dialogue would be a meaningless list.
    const removable = !rows
      .slice(callout.first + 1, callout.last + 1)
      .some(({ body = "" }) => {
        const text = list.exec(body)?.[2] ?? body.trimStart();
        return entryMarker(text).kind;
      });
    return { ok: true, first, last, language: callout.language, removable };
  }

  const boundary = (index: number) => {
    const row = rows[index];
    return (
      !row?.line.trim() ||
      row.frontmatter ||
      row.hidden ||
      heading.test(row.line) ||
      underline.test(row.line) ||
      rule.test(row.line) ||
      underline.test(rows[index + 1]?.line ?? "")
    );
  };
  while (!boundary(first - 1)) first--;
  while (!boundary(last + 1)) last++;
  if (rows.slice(first, last + 1).some(({ body }) => body !== undefined))
    return { ok: false, reason: "markQuote" };
  return { ok: true, first, last };
}

export function planLanguageMark(
  lines: readonly string[],
  first: number,
  last: number,
  tag: string | null,
): ({ ok: true; lines: string[] } & Range) | { ok: false; reason: Refusal } {
  const target = languageMarkTarget(lines, first, last);
  if (!target.ok) return target;
  const selfName = (code: string) => languageName(code, code);
  if (target.language) {
    const rows = noteLines(lines);
    const callout = calloutAt(rows, target.first)!;
    if (!tag) {
      if (!target.removable) return { ok: false, reason: "markRemove" };
      return {
        ok: true,
        first: callout.first,
        last: callout.last,
        lines: rows
          .slice(callout.first + 1, callout.last + 1)
          .map(({ body }) => body!),
      };
    }
    const [, start, , close, gap, title] = callout.match;
    const line = lines[callout.first]!;
    return {
      ok: true,
      first: callout.first,
      last: callout.first,
      lines: [
        line.match(quote)![0] +
          start +
          "vocab-" +
          tag +
          close +
          gap +
          (title?.trimEnd() === selfName(callout.language)
            ? title.replace(title.trimEnd(), selfName(tag))
            : title),
      ],
    };
  }
  if (!tag) return { ok: false, reason: "markQuote" };
  return {
    ok: true,
    first: target.first,
    last: target.last,
    lines: [
      "> [!vocab-" + tag + "] " + selfName(tag),
      ...lines
        .slice(target.first, target.last + 1)
        .map((line) => (line.trim() ? "> " + line : ">")),
    ],
  };
}
