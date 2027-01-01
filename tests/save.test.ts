import { expect, test, vi } from "vitest";
import { Saver } from "../src/save";
import { fakeVault } from "./fake-vault";

const block = "> [!vocab-en-v1] charge\n> - 표제어 · **charge**";

async function planned(saver: Saver, path: string, create = false) {
  const result = await saver.plan(path, create, block);
  if (!result.ok) throw new Error(result.problem);
  return result.value;
}

function fixture() {
  const vault = fakeVault();
  const confirm = vi.fn(async () => true);
  return { ...vault, confirm, saver: new Saver(vault.app, confirm) };
}

test("checks the plan against the file before writing and again inside process", async () => {
  const { saver, create, writeNote, readContent, state, process } = fixture();
  const file = create("note.md", "Before");
  const stale = await planned(saver, file.path);
  writeNote(file, "Changed before click");
  expect(await saver.save(stale)).toMatchObject({ problem: "changed" });
  expect(process).not.toHaveBeenCalled();
  const fresh = await planned(saver, file.path);
  state.beforeProcess = () => writeNote(file, "Changed inside process");
  expect(await saver.save(fresh)).toMatchObject({ problem: "changed" });
  expect(readContent(file)).toBe("Changed inside process");
});

test("plans and appends with CRLF and undoes without normalizing a closed note", async () => {
  const { saver, create, readContent } = fixture();
  const before = "# Windows\r\n\r\nLine.\r\n";
  const file = create("note.md", before);
  const plan = await planned(saver, file.path);
  expect(plan.addition).toBe("\r\n" + block.replaceAll("\n", "\r\n") + "\r\n");
  expect(await saver.save(plan)).toMatchObject({ ok: true });
  expect(readContent(file)).toBe(before + plan.addition);
  expect(await saver.undo()).toMatchObject({ ok: true });
  expect(readContent(file)).toBe(before);
});

test("flushes unsaved edits and refuses a stale preview without appending", async () => {
  const { saver, create, open, readContent, process } = fixture();
  const file = create("note.md", "Before");
  const plan = await planned(saver, file.path);
  const view = open(file, "Edited in a second window");
  expect(await saver.save(plan)).toMatchObject({
    problem: "changed",
  });
  expect(readContent(file)).toBe("Edited in a second window");
  expect(view.changes).toHaveLength(0);
  expect(process).not.toHaveBeenCalled();
});

test("previews unsaved text already in the editor and keeps it on undo", async () => {
  const { saver, create, open, readContent } = fixture();
  const file = create("note.md", "On disk");
  open(file, "Pending edit");
  const plan = await planned(saver, file.path);
  expect(plan.before).toBe("Pending edit");
  expect(await saver.save(plan)).toMatchObject({ ok: true });
  expect(await saver.undo()).toMatchObject({ ok: true });
  expect(readContent(file)).toBe("Pending edit");
});

test("finds a loaded editor in another window, ignores a deferred leaf, and uses one edit for save and undo", async () => {
  const { saver, create, open, readContent, process } = fixture();
  const file = create("note.md", "First\r\nLast");
  const deferred = open(file, "Old content", true);
  const secondWindow = open(file);
  const plan = await planned(saver, file.path);
  expect(await saver.save(plan)).toMatchObject({ ok: true });
  expect(secondWindow.changes).toHaveLength(1);
  expect(readContent(file)).toBe(
    (plan.before + plan.addition).replaceAll("\r\n", "\n"),
  );
  expect(await saver.undo()).toMatchObject({ ok: true });
  expect(secondWindow.changes).toHaveLength(2);
  expect(deferred.changes).toHaveLength(0);
  expect(process).not.toHaveBeenCalled();
  expect(readContent(file)).toBe("First\nLast");
});

test("a deferred-only note uses process", async () => {
  const { saver, create, open, process } = fixture();
  const file = create("note.md", "Before");
  const deferred = open(file, "Stale", true);
  expect(await saver.save(await planned(saver, file.path))).toMatchObject({
    ok: true,
  });
  expect(process).toHaveBeenCalledOnce();
  expect(deferred.changes).toHaveLength(0);
});

test.each([
  "../word.md",
  "words/./word.md",
  "words/.hidden.md",
  ".obsidian/word.md",
  "CON.md",
  "Words/LPT1.md",
  "Words/COM¹.md",
  "Aux/word.md",
  "bad#.md",
  "Words/word.txt",
])("rejects %s as a new path", async (path) => {
  const { saver } = fixture();
  expect(await saver.plan(path, true, block)).toMatchObject({
    problem: "badPath",
  });
});

test("rejects a case collision both during the preview and at the click", async () => {
  const { saver, create } = fixture();
  const plan = await planned(saver, "Words/charge.md", true);
  create("Words/Charge.md", "Already there.");
  expect(await saver.plan(plan.path, true, block)).toMatchObject({
    problem: "collision",
  });
  expect(await saver.save(plan)).toMatchObject({ problem: "collision" });
});

test.each([
  ["```js\ncode", "code"],
  ["%% unfinished", "comment"],
  ["---\nkey: value", "frontmatter"],
  ["<!-- unfinished", "html-comment"],
  ["$$\nx", "math"],
])("names the unclosed block %s", async (text, problem) => {
  const { saver, create } = fixture();
  const file = create("note.md", text);
  expect(await saver.plan(file.path, false, block)).toMatchObject({ problem });
});

test.each([true, false])(
  "failed verification reports whether the addition exists (%s)",
  async (present) => {
    const { saver, create, writeNote, state, local, process } = fixture();
    const file = create("note.md", "Before");
    const plan = await planned(saver, file.path);
    state.afterWrite = () =>
      writeNote(file, present ? "Changed" + plan.addition : "Changed");
    expect(await saver.save(plan)).toMatchObject({
      problem: present ? "writePresent" : "writeAbsent",
    });
    expect(local.size).toBe(0);
    expect(process).toHaveBeenCalledOnce();
  },
);

test("undo distinguishes missing and changed notes and leaves them alone", async () => {
  const { saver, create, writeNote, remove, readContent } = fixture();
  expect(await saver.undo()).toMatchObject({ problem: "noUndo" });
  const file = create("note.md", "Before");
  await saver.save(await planned(saver, file.path));
  writeNote(file, "Changed since save");
  expect(await saver.undo()).toMatchObject({ problem: "undoChanged" });
  expect(readContent(file)).toBe("Changed since save");
  remove(file.path);
  expect(await saver.undo()).toMatchObject({ problem: "missing" });
});

test("undo trashes a newly created note only after confirmation and checks again after it", async () => {
  const { saver, confirm, trashFile, app, writeNote, entries } = fixture();
  const path = "Vocabulary/English/charge.md";
  expect(await saver.save(await planned(saver, path, true))).toMatchObject({
    ok: true,
  });
  expect(entries.has("Vocabulary/English")).toBe(true);
  confirm.mockResolvedValueOnce(false);
  expect(await saver.undo()).toEqual({ ok: true, value: null });
  expect(trashFile).not.toHaveBeenCalled();
  const file = entries.get(path);
  const current = await app.vault.read(app.vault.getFileByPath(path)!);
  confirm.mockImplementationOnce(async () => {
    const saved = app.vault.getFileByPath(path);
    if (saved)
      await app.vault.process(saved, () => "Changed during confirmation");
    return true;
  });
  expect(await saver.undo()).toMatchObject({ problem: "undoChanged" });
  expect(trashFile).not.toHaveBeenCalled();
  if (!file || !("extension" in file)) throw new Error("No file");
  writeNote(file, current);
  expect(await saver.undo()).toEqual({ ok: true, value: path });
  expect(trashFile).toHaveBeenCalledOnce();
  expect(await saver.undo()).toMatchObject({ problem: "noUndo" });
});
