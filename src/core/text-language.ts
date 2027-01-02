import { languageName } from "./languages";
import { calloutLanguage, entryMarker, readNote } from "./note-format";
import { NoteContext } from "./save-plan";

const quote = /^ {0,3}>[ \t]?/u;
const header = /^([ \t]*\[!)([^\]]+)(\][+-]?)([ \t]*)(.*)$/u;
const list = /^[ \t]*(?:[-+*]|\d{1,9}[.)])[ \t]+(.*)$/u;
const heading = /^ {0,3}#{1,6}(?:[ \t]|$)/u;
const underline = /^ {0,3}(?:=+|-+)[ \t]*$/u;
const rule = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/u;
const indented = /^[ \t]+\S/u;
const codeIndent = /^(?: {4}|\t)/u;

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

function calloutAt(rows: NoteLines, index: number) {
  for (let first = index; first >= 0; first--) {
    const row = rows[first];
    if (row?.body === undefined) return;
    if (!row.visible) continue;
    const match = header.exec(row.body);
    if (!match) continue;
    const language = calloutLanguage(match[2]!);
    if (!language) return;
    let last = index;
    while (
      rows[last + 1]?.body !== undefined &&
      !(rows[last + 1]?.visible && header.test(rows[last + 1]!.body!))
    )
      last++;
    const source = rows.slice(first, last + 1).map(({ line }) => line);
    const [block] = readNote(source.join("\n"));
    /** Without a word or a dialogue, all its text is in the language. */
    const passage = !block?.usage && !block?.dialogues.length;
    return { first, last, language, match, source, passage };
  }
}

/** Whether a line is in the language of its callout, going by its sign. */
export function learnedLine(text: string, passage: boolean): boolean {
  const { kind } = entryMarker(text);
  return kind
    ? ["word", "person", "question", "answer"].includes(kind)
    : passage;
}

/** The language of the callout that all these lines are in. */
export function selectionLanguage(
  lines: readonly string[],
  first: number,
  last = first,
): string | undefined {
  const rows = noteLines(lines);
  const callout = calloutAt(rows, first);
  if (!callout || last > callout.last) return;
  const learned = rows.slice(first, last + 1).every(({ body, hidden }, at) => {
    if (first + at === callout.first) return true;
    const text = list.exec(body!)?.[1] ?? body!.trimStart();
    return !hidden && learnedLine(text, callout.passage);
  });
  return learned ? callout.language : undefined;
}

export function editorPassage(lines: readonly string[], index: number) {
  const callout = calloutAt(noteLines(lines), index);
  return callout?.passage
    ? { first: callout.first, lines: callout.source }
    : undefined;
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
  )
    return {
      ok: true,
      first,
      last,
      language: callout.language,
      removable: callout.passage,
    };

  const line = (index: number) => lines[index] ?? "";
  const boundary = (index: number) =>
    !line(index).trim() ||
    !!rows[index]?.hidden ||
    [heading, underline, rule].some((re) => re.test(line(index)));
  /** A line of === or --- that makes the text above it a heading. */
  const underlines = (index: number) =>
    underline.test(line(index)) && !boundary(index - 1);
  if (underlines(first)) first--;
  if (!boundary(first)) while (!boundary(first - 1)) first--;
  if (!boundary(last)) while (!boundary(last + 1)) last++;
  if (underlines(last + 1)) last++;

  // A paragraph in a list item stays in the item.
  while (indented.test(line(first))) {
    let item = first - 1;
    while (item >= 0 && !line(item).trim()) item--;
    if (!list.test(line(item)) && !indented.test(line(item))) break;
    first = item;
    while (!boundary(first - 1)) first--;
  }
  if (codeIndent.test(line(first))) return { ok: false, reason: "markBlock" };
  if (lines.slice(first, last + 1).some((text) => list.test(text)))
    for (let next = last + 1; next < lines.length; next++) {
      if (indented.test(line(next))) last = next;
      else if (line(next).trim()) break;
    }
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
  if (!target.language) {
    if (!tag) return { ok: false, reason: "markQuote" };
    return {
      ok: true,
      first: target.first,
      last: target.last,
      lines: [
        "> [!vocab-" + tag + "] " + selfName(tag),
        ...lines
          .slice(target.first, target.last + 1)
          .map((line) => (line ? "> " + line : ">")),
      ],
    };
  }
  const callout = calloutAt(noteLines(lines), target.first)!;
  const [, start, , close, gap, title = ""] = callout.match;
  const ownTitle = title.trim() !== selfName(callout.language);
  if (tag)
    return {
      ok: true,
      first: callout.first,
      last: callout.first,
      lines: [
        lines[callout.first]!.match(quote)![0] +
          start +
          "vocab-" +
          tag +
          close +
          gap +
          (ownTitle ? title : selfName(tag)),
      ],
    };
  if (!callout.passage) return { ok: false, reason: "markRemove" };
  const text = callout.source.slice(1).map((line) => line.replace(quote, ""));
  if (ownTitle && title.trim())
    text.unshift(title.trim(), ...(text[0]?.trim() ? [""] : []));
  const above = lines[callout.first - 1] ?? "";
  // Without an empty line the text would join the paragraph above it, or, at
  // the top of the note, a rule could begin the note properties.
  if (
    callout.first
      ? above.trim() && ![heading, rule].some((re) => re.test(above))
      : rule.test(text[0] ?? "")
  )
    text.unshift("");
  // A rule under the callout would make the last line a heading.
  if (underline.test(lines[callout.last + 1] ?? "")) text.push("");
  const context = new NoteContext();
  text.forEach((line) => context.visible(line, 1));
  // The end of the callout also ended this block.
  if (context.open) return { ok: false, reason: "markBlock" };
  return {
    ok: true,
    first: callout.first,
    last: callout.last,
    lines: text.length ? text : [""],
  };
}
