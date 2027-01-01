export interface Segment {
  text: string;
  reading?: string;
  marked?: boolean;
}

const tokenPattern = /\*\*|\{([^{}|*]+)\|([^{}|*]+)\}|[^*{}|]+/gu;
const runsPattern = /([ぁ-ヿー0-9０-９A-Za-z]+)|[^ぁ-ヿー0-9０-９A-Za-z]+/gu;
const unspacedScript =
  /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
const wordCharacter = /[\p{L}\p{M}\p{N}_]/u;

function regexLiteral(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function hiragana(text: string): string {
  return text.replace(/[ァ-ヶ]/g, (letter) =>
    String.fromCharCode(letter.charCodeAt(0) - 0x60),
  );
}

export function align(base: string, reading: string): Segment[] {
  const runs = [...base.matchAll(runsPattern)];
  const normalized = hiragana(reading);
  const fallback = [reading ? { text: base, reading } : { text: base }];
  if (normalized.includes("\n")) return fallback;
  const segments: Segment[] = [];
  let position = 0;
  for (const [index, [text, asIs]] of runs.entries()) {
    if (asIs) {
      if (!normalized.startsWith(hiragana(text), position)) return fallback;
      position += text.length;
      segments.push({ text });
      continue;
    }
    // Choose the earliest next literal with room for a nonempty reading.
    // A final literal is anchored at the end, as in a full match.
    const next = runs[index + 1]?.[0];
    const min =
      position +
      String.fromCodePoint(normalized.codePointAt(position) ?? 0).length;
    const finish =
      next === undefined
        ? normalized.length
        : index + 2 === runs.length
          ? normalized.length - next.length
          : normalized.indexOf(hiragana(next), min);
    if (finish < min) return fallback;
    segments.push({ text, reading: normalized.slice(position, finish) });
    position = finish;
  }
  return position === normalized.length ? segments : fallback;
}

export function parseMarkup(text: string): Segment[] | null {
  const segments: Segment[] = [];
  let marked = false;
  let position = 0;
  for (const token of text.matchAll(tokenPattern)) {
    if (token.index !== position) return null;
    const [value, base, reading] = token;
    position += value.length;
    if (value === "**") {
      marked = !marked;
    } else {
      const pieces = base && reading ? align(base, reading) : [{ text: value }];
      for (const piece of pieces)
        segments.push(marked ? { ...piece, marked } : piece);
    }
  }
  return position === text.length && !marked ? segments : null;
}

export function plain(text: string): string {
  const segments = parseMarkup(text);
  if (!segments) throw new RangeError("Invalid vocabulary markup");
  return segments.map((segment) => segment.text).join("");
}

export function mark(text: string, words: readonly string[]): string {
  const places: [number, number][] = [];
  const unmarked = words
    .map((word) => word.replace(/^[~〜～… ]+|[~〜～… ]+$/g, ""))
    .filter(Boolean);
  if (!unmarked.length) return text;
  const sentence = plain(text);
  for (const token of text.matchAll(tokenPattern)) {
    const [value, base] = token;
    const start = token.index;
    for (let offset = 0; offset < (base ?? value).length; offset++) {
      places.push(
        base
          ? [start, start + value.length]
          : [start + offset, start + offset + 1],
      );
    }
  }
  for (const word of unmarked) {
    const pattern = [...word]
      .map((char) => (/[iIİı]/u.test(char) ? "[iIİı]" : regexLiteral(char)))
      .join("");
    const needsBoundary =
      /^\p{ASCII}/u.test(word) ||
      (/^\p{L}/u.test(word) && !unspacedScript.test(word));
    const search = new RegExp(pattern, "giu");
    for (
      let match = search.exec(sentence);
      match;
      match = search.exec(sentence)
    ) {
      const start = match.index;
      const end = start + match[0].length;
      if (needsBoundary) {
        const before = /.$/su.exec(sentence.slice(0, start))?.[0] ?? "";
        const after = String.fromCodePoint(sentence.codePointAt(end) ?? 0);
        const first = String.fromCodePoint(sentence.codePointAt(start) ?? 0);
        const last = /.$/su.exec(match[0])?.[0] ?? "";
        if (
          wordCharacter.test(before) === wordCharacter.test(first) ||
          wordCharacter.test(last) === wordCharacter.test(after)
        ) {
          search.lastIndex = start + first.length;
          continue;
        }
      }
      const left = places[start];
      const right = places[end - 1];
      if (left && right)
        return `${text.slice(0, left[0])}**${text.slice(left[0], right[1])}**${text.slice(right[1])}`;
    }
  }
  return text;
}

export function joinMarkup(segments: readonly Segment[]): string {
  let result = "";
  let marked = false;
  for (const segment of segments) {
    if (Boolean(segment.marked) !== marked) {
      result += "**";
      marked = !marked;
    }
    result += segment.reading
      ? `{${segment.text}|${segment.reading}}`
      : segment.text;
  }
  return result + (marked ? "**" : "");
}
