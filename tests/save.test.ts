import { expect, test, vi } from "vitest";
import { Saver } from "../src/save";
import { fakeVault } from "./fake-vault";

const block = "> [!vocab-en] charge\n> - 📖 **charge**";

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

test("refuses a stale preview and shows the typed text in the next one", async () => {
  const { saver, create, open, readContent, process } = fixture();
  const file = create("note.md", "Before");
  const plan = await planned(saver, file.path);
  open(file, "Edited in a second window");
  expect(await saver.save(plan)).toMatchObject({
    problem: "changed",
  });
  expect(readContent(file)).toBe("Before");
  expect(process).not.toHaveBeenCalled();
  expect((await planned(saver, file.path)).before).toBe(
    "Edited in a second window",
  );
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

test("writes an open Windows note as the preview shows it, in every window", async () => {
  const { saver, create, open, readContent } = fixture();
  const before = "First\r\nLast";
  const file = create("note.md", before);
  const deferred = open(file, "Old content", true);
  const windows = [open(file), open(file)];
  const plan = await planned(saver, file.path);
  expect(await saver.save(plan)).toMatchObject({ ok: true });
  expect(readContent(file)).toBe(before + plan.addition);
  for (const { buffer } of windows)
    expect(buffer).toBe((before + plan.addition).replaceAll("\r\n", "\n"));
  expect(deferred.buffer).toBe("Old content");
  expect(await saver.undo()).toMatchObject({ ok: true });
  expect(readContent(file)).toBe(before);
});

test("saves the previewed text that Obsidian wrote itself in the meantime", async () => {
  const { saver, create, open, writeNote, readContent } = fixture();
  const file = create("note.md", "Before");
  open(file, "Before and typed");
  const plan = await planned(saver, file.path);
  expect(plan.before).toBe("Before and typed");
  writeNote(file, "Before and typed");
  expect(await saver.save(plan)).toMatchObject({ ok: true });
  expect(readContent(file)).toBe("Before and typed" + plan.addition);
});

test("records where a note is that was renamed while it was written", async () => {
  const { saver, create, rename, readContent, read } = fixture();
  const file = create("note.md", "Before");
  const plan = await planned(saver, file.path);
  const text = read.getMockImplementation();
  // The third read checks what was written.
  read.mockImplementationOnce(async (note) => (await text?.(note)) ?? "");
  read.mockImplementationOnce(async (note) => {
    rename("note.md", "moved.md");
    return (await text?.(note)) ?? "";
  });
  expect(await saver.save(plan)).toEqual({ ok: true, value: "moved.md" });
  expect(await saver.undo()).toMatchObject({ ok: true });
  expect(readContent(file)).toBe("Before");
});

test("refuses when an editor is opened or changed in the last moment", async () => {
  const { saver, create, open, readContent, state } = fixture();
  const file = create("note.md", "Before");
  const plan = await planned(saver, file.path);
  state.beforeProcess = () => open(file, "Typed just now");
  expect(await saver.save(plan)).toMatchObject({ problem: "changed" });
  expect(readContent(file)).toBe("Before");
});

test("says where a note is that was renamed during the undo", async () => {
  const { saver, create, rename, readContent, process } = fixture();
  const file = create("note.md", "Before");
  await saver.save(await planned(saver, file.path));
  const write = process.getMockImplementation();
  process.mockImplementationOnce(async (note, change) => {
    const text = (await write?.(note, change)) ?? "";
    rename("note.md", "moved.md");
    return text;
  });
  expect(await saver.undo()).toEqual({ ok: true, value: "moved.md" });
  expect(readContent(file)).toBe("Before");
});

test("does not move a new note to the trash that was renamed after the question", async () => {
  const { saver, create, rename, read, trashFile } = fixture();
  const plan = await saver.plan("new.md", true, block);
  if (!plan.ok) throw new Error("No plan");
  await saver.save(plan.value);
  const text = read.getMockImplementation();
  read.mockImplementationOnce(async (note) => (await text?.(note)) ?? "");
  read.mockImplementationOnce(async (note) => {
    rename("new.md", "moved.md");
    create("new.md", "Another note");
    return (await text?.(note)) ?? "";
  });
  expect(await saver.undo()).toMatchObject({ ok: false });
  expect(trashFile).not.toHaveBeenCalled();
});

test("undoes the last save of a note that was renamed since", async () => {
  const { saver, create, rename, readContent } = fixture();
  const file = create("Words/note.md", "Before");
  await saver.save(await planned(saver, file.path));
  rename("Words", "Language");
  saver.renamed("Words", "Language");
  create("Words/note.md", readContent(file));
  expect(await saver.undo()).toEqual({ ok: true, value: "Language/note.md" });
  expect(readContent(file)).toBe("Before");
});

test("a deferred-only note uses process", async () => {
  const { saver, create, open, process } = fixture();
  const file = create("note.md", "Before");
  const deferred = open(file, "Stale", true);
  expect(await saver.save(await planned(saver, file.path))).toMatchObject({
    ok: true,
  });
  expect(process).toHaveBeenCalledOnce();
  expect(deferred.buffer).toBe("Stale");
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

test("keeps the name of a folder that exists or has two spaces", async () => {
  const { saver, app } = fixture();
  await app.vault.createFolder("Words #1");
  for (const path of ["Words #1/charge.md", "My  words/charge.md"])
    expect(await planned(saver, path, true)).toMatchObject({ path });
  expect(await saver.plan("Words #2/charge.md", true, block)).toMatchObject({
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
