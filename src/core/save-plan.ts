export function noteName(query: string): string {
  const trim = (text: string) => text.replace(/^[. ]+|[. ]+$/g, "");
  const name = trim(
    query.replace(/[\\/:*?"<>|#^[\]\p{Cc}]/gu, " ").replace(/\s+/gu, " "),
  );
  let short = trim([...name].slice(0, 80).join(""));
  if (/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]) *(?:\.|$)/iu.test(short)) {
    const dot = short.indexOf(".");
    short =
      dot < 0
        ? short + "_"
        : trim([...short].slice(0, 79).join("").replace(".", "_."));
  }
  return short || "vocab";
}

export function validFolder(name: string): boolean {
  return !name.startsWith(".") && noteName(name) === name.replace(/\s+/gu, " ");
}

type OpenBlock =
  "code" | "comment" | "frontmatter" | "html-comment" | "math" | null;

/** Tracks the Markdown regions that can hide a callout. */
export class NoteContext {
  open: OpenBlock = null;
  private fence = "";
  private depth = 0;

  visible(line: string, index: number): boolean {
    const quote = /^(?:[ \t]*>[ \t]?)+/u.exec(line)?.[0] ?? "";
    const depth = quote.split(">").length - 1;
    if (depth < this.depth) this.open = null;
    if (this.open === "frontmatter") {
      if (/^(?:---|\.\.\.)[ \t]*$/u.test(line)) this.open = null;
      return false;
    }
    if (index === 0 && /^\uFEFF?---[ \t]*$/u.test(line)) {
      this.open = "frontmatter";
      return false;
    }
    const content = line.slice(quote.length);
    if (this.open === "code") {
      const closing = /^[ \t]*(`+|~+)[ \t]*$/u.exec(content)?.[1];
      if (closing?.startsWith(this.fence)) this.open = null;
      return false;
    }
    if (!this.open) {
      const opening = /^[ \t]*(`{3,}(?![^`]*`)|~{3,})/u.exec(content)?.[1];
      if (opening) {
        this.open = "code";
        this.fence = opening;
        this.depth = depth;
        return false;
      }
    }

    let visible = !this.open;
    let position = 0;
    const delimiters = /\\[\\%<$`]|<!--|%%|\$\$|`+/gu;
    while (position < content.length) {
      if (this.open) {
        const end =
          this.open === "comment" ? "%%" : this.open === "math" ? "$$" : "-->";
        const close = content.indexOf(end, position);
        if (close < 0) break;
        this.open = null;
        position = close + end.length;
        continue;
      }
      delimiters.lastIndex = position;
      const next = delimiters.exec(content);
      if (!next) break;
      const token = next[0];
      position = delimiters.lastIndex;
      if (token.startsWith("\\")) continue;
      if (token.startsWith("`")) {
        for (const run of content.slice(position).matchAll(/`+/gu)) {
          if (run[0].length !== token.length) continue;
          position += run.index + token.length;
          break;
        }
        continue;
      }
      this.open =
        token === "%%" ? "comment" : token === "$$" ? "math" : "html-comment";
      this.depth = depth;
      if (!content.slice(0, next.index).trim()) visible = false;
    }
    return visible;
  }

  atEnd(): OpenBlock {
    return this.depth && this.open ? null : this.open;
  }
}

export function openBlock(text: string): OpenBlock {
  const context = new NoteContext();
  text.split(/\r?\n/u).forEach((line, index) => context.visible(line, index));
  return context.atEnd();
}

function lineEnd(text: string): string {
  const crlf = text.match(/\r\n/gu)?.length ?? 0;
  const lf = text.match(/\n/gu)?.length ?? 0;
  return crlf * 2 > lf ? "\r\n" : "\n";
}

export function additionFor(text: string, block: string): string {
  const end = lineEnd(text);
  const normalized = block.replace(/\r?\n/gu, end).replace(/[\r\n]+$/u, "");
  const gap =
    !text || /\n[ \t]*\r?\n$/u.test(text)
      ? ""
      : text.endsWith("\n")
        ? end
        : end + end;
  return gap + normalized + end;
}

function normalizeEnds(text: string): string {
  return text.replace(/\r\n/gu, "\n");
}

function hash53(text: string, seed: number): number {
  // cyrb53, with two seeds for independent fingerprints.
  let left = 0xdeadbeef ^ seed;
  let right = 0x41c6ce57 ^ seed;
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    left = Math.imul(left ^ code, 2654435761);
    right = Math.imul(right ^ code, 1597334677);
  }
  left =
    Math.imul(left ^ (left >>> 16), 2246822507) ^
    Math.imul(right ^ (right >>> 13), 3266489909);
  right =
    Math.imul(right ^ (right >>> 16), 2246822507) ^
    Math.imul(left ^ (left >>> 13), 3266489909);
  return 4294967296 * (right & 2097151) + (left >>> 0);
}

export function fingerprint(text: string): string {
  const normalized = normalizeEnds(text);
  return `${normalized.length}:${hash53(normalized, 0).toString(36)}:${hash53(normalized, 1).toString(36)}`;
}

export interface SaveRecord {
  path: string;
  created: boolean;
  lengthBefore: number;
  before: string;
  after: string;
  savedAt: number;
}

export function recordSave(
  path: string,
  before: string | null,
  after: string,
  now: number,
): SaveRecord {
  return {
    path,
    created: before === null,
    lengthBefore: normalizeEnds(before ?? "").length,
    before: fingerprint(before ?? ""),
    after: fingerprint(after),
    savedAt: now,
  };
}

export function undoState(
  record: SaveRecord,
  current: string | null,
): { state: "ready"; text: string } | { state: "changed" | "missing" } {
  if (current === null) return { state: "missing" };
  if (fingerprint(current) !== record.after) return { state: "changed" };
  let end = 0;
  for (
    let count = 0;
    count < record.lengthBefore && end < current.length;
    count++
  ) {
    end += current.startsWith("\r\n", end) ? 2 : 1;
  }
  const text = current.slice(0, end);
  return fingerprint(text) === record.before
    ? { state: "ready", text }
    : { state: "changed" };
}
