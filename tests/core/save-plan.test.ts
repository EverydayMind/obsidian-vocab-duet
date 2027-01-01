import { expect, test } from "vitest";
import {
  additionFor,
  fingerprint,
  noteName,
  openBlock,
  recordSave,
  undoState,
} from "../../src/core/save-plan";

test("normalizes note names and avoids reserved Windows names", () => {
  expect(noteName(' .a\\/:*?"<>|#^[]\t  b. ')).toBe("a b");
  expect(noteName("con")).toBe("con_");
  expect(noteName("LPT1.txt")).toBe("LPT1_.txt");
  expect(noteName("...")).toBe("vocab");
  expect(noteName("🦉".repeat(81))).toBe("🦉".repeat(80));
});

test.each([
  ["```ts\n``\n", "code"],
  ["~~~~\n~~~\n", "code"],
  ["hello %% open", "comment"],
  ["---\nx: y", "frontmatter"],
  ["x <!-- open", "html-comment"],
  ["$$\nx+y", "math"],
  ["---\nx: y\n---\n```\n%%\n```", null],
  ["x `%%` \\%%", null],
  ["%% comment %%\n<!-- comment -->\n$$x$$", null],
] as const)("detects open Markdown regions in %j", (text, state) => {
  expect(openBlock(text)).toBe(state);
});

test("plans append and checks undo across line-ending conversions", () => {
  const block = "> [!vocab-en-v1] charge\n> - 표제어 · **charge**";
  expect(additionFor("", block)).toBe(block + "\n");
  expect(additionFor("a", block)).toBe("\n\n" + block + "\n");
  expect(additionFor("a\n", block)).toBe("\n" + block + "\n");
  expect(additionFor("a\n\n", block)).toBe(block + "\n");
  const before = "old\r\ntext\r\n";
  const after = before + additionFor(before, block);
  expect(after).toBe(
    "old\r\ntext\r\n\r\n" + block.replace(/\n/g, "\r\n") + "\r\n",
  );
  expect(fingerprint(after)).toBe(fingerprint(after.replace(/\r\n/g, "\n")));
  expect(fingerprint(after).split(":")).toHaveLength(3);
  const record = recordSave("charge.md", before, after, 1234);
  expect(record).toMatchObject({
    path: "charge.md",
    created: false,
    lengthBefore: 9,
    savedAt: 1234,
  });
  expect(undoState(record, after)).toEqual({ state: "ready", text: before });
  expect(undoState(record, after.replace(/\r\n/g, "\n"))).toEqual({
    state: "ready",
    text: "old\ntext\n",
  });
  expect(undoState(record, after.replace("old", "new"))).toEqual({
    state: "changed",
  });
  expect(undoState(record, null)).toEqual({ state: "missing" });
  const created = recordSave("charge.md", null, block, 1234);
  expect(created.created).toBe(true);
  expect(undoState(created, block)).toEqual({ state: "ready", text: "" });
});
