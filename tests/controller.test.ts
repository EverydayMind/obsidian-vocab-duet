import type { TFile } from "obsidian";
import { expect, test, vi } from "vitest";
import type { TextGenerationResult } from "../contracts/text-generation-v1";
import type { Connection } from "../src/ai";
import { Library } from "../src/library";
import { Controller } from "../src/panel/controller";
import { Saver } from "../src/save";
import { readSettings } from "../src/settings";
import { dialogue, rawDialogue, rawHeadword, usage } from "./core/examples";
import { asFile, fakeVault } from "./fake-vault";

const connection: Connection = {
  offer: {
    id: "model",
    name: "Model",
    instance: {},
    provider: {
      protocol: "obsidian-text-generation",
      protocolVersion: 1,
      describe: async () => connection.description,
      generateText: async () => ({ ok: false, code: "FAILED", requestId: "" }),
    },
  },
  description: {
    available: true,
    modelName: "Test",
    location: "external",
    connectionFingerprint: "one",
    capabilities: { jsonSchema: true },
  },
};

function fixture() {
  const vault = fakeVault();
  const settings = readSettings({
    translation: "ko",
    languages: [
      { code: "en", folder: "Vocabulary/English" },
      { code: "ja", folder: "Vocabulary/Japanese" },
    ],
  });
  const persist = vi.fn(async () => {});
  const library = new Library(vault.app, settings, persist);
  const saver = new Saver(vault.app, async () => true);
  const generate = vi.fn(
    async (
      _connection: Connection,
      _request: unknown,
      _files: readonly TFile[],
    ): Promise<TextGenerationResult> => ({
      ok: false,
      requestId: "r",
      code: "FAILED",
    }),
  );
  const cancel = vi.fn();
  const controller = new Controller(
    settings,
    library,
    { generate, cancel, connection: async () => connection },
    saver,
    persist,
  );
  return { ...vault, controller, generate, cancel, settings };
}

function reply(word: string, question: string, reading = ""): string {
  return JSON.stringify({
    understood: true,
    message_ko: "예문을 준비했습니다.",
    headwords: [rawHeadword({ ...usage, word, reading, say: word })],
    dialogues: [rawDialogue({ ...dialogue, question })],
  });
}

test.each([
  ["charge", "charge", dialogue.question, "", "English"],
  ["cut off", "cut off", "Did they **cut off** the water?", "", "English"],
  ["開く", "開く", "何時に**{開く|あく}**の？", "あく", "Japanese"],
  ["약속", "promise", "Did you **promise** to help?", "", "English"],
] as const)(
  "finds, generates, saves, and finds %s without generating again",
  async (query, headword, question, reading, lang) => {
    const { controller, generate, create } = fixture();
    const file = asFile(create("source.md", query));
    generate.mockResolvedValue({
      ok: true,
      requestId: "r",
      text: reply(headword, question, reading),
      finishReason: "stop",
    });
    await controller.useSelected({ text: query, file });
    expect(generate).not.toHaveBeenCalled();
    await controller.refreshConnection();
    await controller.generate();
    expect(generate.mock.calls[0]?.[2]).toEqual([file]);
    expect(controller.draft?.value.groups[0]?.usage.word).toBe(headword);
    expect(controller.count).toBe(1);
    expect(controller.plan?.path).toBe(`Vocabulary/${lang}/${query}.md`);
    await controller.save();
    expect(controller.savedPath).toBe(`Vocabulary/${lang}/${query}.md`);
    await controller.find();
    expect(controller.matches).toHaveLength(1);
    expect(controller.known[0]?.usage.word).toBe(headword);
    expect(generate).toHaveBeenCalledOnce();
  },
);

test("accepts complete dialogues from cut-off JSON, reports duplicates and preserves a draft on unreadable input", async () => {
  const { controller } = fixture();
  const text = reply("charge", dialogue.question);
  controller.setWord("charge");
  await controller.find();
  controller.pasted = text.slice(0, -2) + ',{"headword":';
  await controller.checkAnswer();
  expect(controller.draft?.value.truncated).toBe(true);
  expect(controller.draft?.value.received).toBe(1);
  await controller.save();
  await controller.find();
  controller.setIncludeKnown(false);
  controller.pasted = text;
  await controller.checkAnswer();
  expect(controller.draft?.rows[0]).toMatchObject({
    status: "same",
    selected: false,
  });
  controller.pasted = "죄송합니다.";
  await controller.checkAnswer();
  expect(controller.raw).toBe("죄송합니다.");
  expect(controller.draft?.rows).toHaveLength(1);
});

test("offers nothing to save again until the save is undone", async () => {
  const { controller } = fixture();
  controller.setWord("charge");
  await controller.find();
  controller.pasted = reply("charge", dialogue.question);
  await controller.checkAnswer();
  const path = controller.newPath;
  await controller.save();
  expect(controller.savedPath).toBe(path);
  expect(controller.draft?.rows[0]).toMatchObject({
    status: "same",
    selected: false,
  });
  expect(controller.count).toBe(0);
  expect(controller.plan).toBeUndefined();
  expect([controller.target, controller.path]).toEqual(["other", path]);
  await controller.selectRow(0, true);
  expect(controller.saveProblem).toBeUndefined();
  expect(controller.plan?.path).toBe(path);
  expect(await controller.undo()).toBe("undone");
  expect(controller.savedPath).toBeUndefined();
  expect([controller.target, controller.path]).toEqual(["new", path]);
  expect(controller.draft?.rows[0]).toMatchObject({ selected: true });
  expect(controller.plan?.path).toBe(path);
});

test("edits five texts with validation and rebuilds the exact preview", async () => {
  const { controller } = fixture();
  controller.setWord("charge");
  await controller.find();
  controller.pasted = reply("charge", dialogue.question);
  await controller.checkAnswer();
  controller.startEdit(0);
  const edit = controller.editing;
  if (!edit) throw new Error("No edit");
  edit.fields.question = "";
  await controller.confirmEdit();
  expect(edit.problem).toBe("editEmpty");
  edit.fields.question = "{broken";
  await controller.confirmEdit();
  expect(edit.problem).toBe("editMarkup");
  edit.fields.question = "한국어?";
  await controller.confirmEdit();
  expect(edit.problem).toBe("editScript");
  edit.fields.question = "Do you **charge** for delivery?";
  edit.fields.situation = "배달 요금을 묻는 손님";
  await controller.confirmEdit();
  expect(controller.editing).toBeUndefined();
  expect(controller.plan?.addition).toContain(
    "Do you **charge** for delivery?",
  );
  expect(controller.plan?.addition).toContain("배달 요금을 묻는 손님");
});

test("drops a result after the word changes and removes the selection provenance", async () => {
  const { controller, generate, cancel, create } = fixture();
  const file = asFile(create("source.md", "charge"));
  let finish: ((result: TextGenerationResult) => void) | undefined;
  generate.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  await controller.useSelected({ text: "charge", file });
  await controller.refreshConnection();
  const pending = controller.generate();
  expect(cancel).not.toHaveBeenCalled();
  controller.setWord("cut off");
  expect(cancel).toHaveBeenCalledOnce();
  await controller.find();
  finish?.({
    ok: true,
    requestId: "r",
    text: reply("charge", dialogue.question),
    finishReason: "stop",
  });
  await pending;
  expect(controller.draft).toBeUndefined();
  expect(controller.requestMessage).toContain("discarded");
  await controller.generate();
  expect(generate.mock.calls[1]?.[2]).toEqual([]);
});

test("an answer that is pasted while a request runs is not replaced by it", async () => {
  const { controller, generate, cancel } = fixture();
  let finish: (result: TextGenerationResult) => void = () => {};
  generate.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  controller.setWord("charge");
  await controller.find();
  await controller.refreshConnection();
  const pending = controller.generate();
  controller.pasted = reply("charge", dialogue.question);
  await controller.checkAnswer();
  expect(cancel).toHaveBeenCalledOnce();
  const draft = controller.draft;
  finish({
    ok: true,
    requestId: "r",
    text: reply("charge", "Is there a **charge**?"),
    finishReason: "stop",
  });
  await pending;
  expect(controller.draft).toBe(draft);
  expect(controller.requestMessage).toBe("");
});

test("follows a renamed note and keeps a destination that was chosen during the save", async () => {
  const { controller } = fixture();
  controller.setWord("charge");
  await controller.find();
  controller.pasted = reply("charge", dialogue.question);
  await controller.checkAnswer();
  const saving = controller.save();
  await controller.selectTarget("other", "chosen.md");
  await saving;
  expect([controller.target, controller.path]).toEqual(["other", "chosen.md"]);
  controller.renamed("Vocabulary", "Words");
  expect(controller.savedPath).toBe("Words/English/charge.md");
});

test("a new note stays the destination after rows are chosen during its save", async () => {
  const { controller } = fixture();
  controller.setWord("charge");
  await controller.find();
  controller.pasted = reply("charge", dialogue.question);
  await controller.checkAnswer();
  const saving = controller.save();
  await controller.selectRow(0, false);
  await saving;
  expect([controller.target, controller.path]).toEqual([
    "other",
    "Vocabulary/English/charge.md",
  ]);
});

test("makes the plan again when its note is renamed", async () => {
  const { controller, create, rename } = fixture();
  create("words.md", "Before");
  controller.setWord("charge");
  await controller.find();
  controller.pasted = reply("charge", dialogue.question);
  await controller.checkAnswer();
  await controller.selectTarget("other", "words.md");
  rename("words.md", "moved.md");
  controller.renamed("words.md", "moved.md");
  await vi.waitFor(() => expect(controller.plan?.path).toBe("moved.md"));
  await controller.save();
  expect(controller.savedPath).toBe("moved.md");
});

test("does not offer a finished plan again after a failed search", async () => {
  const { controller, app, read, create } = fixture();
  controller.setWord("charge");
  await controller.find();
  controller.pasted = reply("charge", dialogue.question);
  await controller.checkAnswer();
  const plan = controller.plan;
  create("Vocabulary/English/other.md", "Other");
  const text = read.getMockImplementation();
  read.mockImplementation(async (file) => {
    if (file.path === "Vocabulary/English/other.md") throw new Error("locked");
    return (await text?.(file)) ?? "";
  });
  await controller.save();
  expect(controller.findState).toBe("failed");
  expect(app.vault.getFileByPath(plan?.path ?? "")).not.toBeNull();
  expect(controller.plan).not.toBe(plan);
});

test("a failed search offers nothing that was found before", async () => {
  const { controller, read } = fixture();
  controller.setWord("charge");
  await controller.find();
  controller.pasted = reply("charge", dialogue.question);
  await controller.checkAnswer();
  await controller.save();
  expect(controller.matches).toHaveLength(1);
  const [match] = controller.matches;
  if (match) match.file.stat.mtime++;
  read.mockRejectedValueOnce(new Error("locked"));
  await controller.find();
  expect(controller.findState).toBe("failed");
  expect(controller.known).toEqual([]);
});

test("only shares known-note paths when known usages are included", async () => {
  const { controller, generate } = fixture();
  controller.setWord("charge");
  await controller.find();
  controller.pasted = reply("charge", dialogue.question);
  await controller.checkAnswer();
  await controller.save();
  await controller.find();
  await controller.refreshConnection();
  await controller.generate();
  expect(generate.mock.calls[0]?.[2]?.map(({ path }) => path)).toEqual([
    "Vocabulary/English/charge.md",
  ]);
  controller.setIncludeKnown(false);
  await controller.generate();
  expect(generate.mock.calls[1]?.[2]).toEqual([]);
});

test("keeps copied and drafted translations through a settings change", async () => {
  const { controller, settings } = fixture();
  controller.setWord("charge");
  await controller.find();
  expect(controller.copyRequest()).toContain("Korean speakers");
  settings.translation = "en";
  controller.settingsChanged();
  controller.pasted = reply("charge", dialogue.question);
  await controller.checkAnswer();
  expect(controller.draft?.translation).toBe("ko");
  controller.startEdit(0);
  const edit = controller.editing;
  if (!edit) throw new Error("No edit");
  edit.fields.answerTranslation = "Just fifty cents.";
  await controller.confirmEdit();
  expect(edit.problem).toBe("editScript");
});

test("updates only the untouched default path and clears drafts when a language is removed", async () => {
  const { controller, settings } = fixture();
  controller.setWord("charge");
  await controller.find();
  controller.pasted = reply("charge", dialogue.question);
  await controller.checkAnswer();
  const english = settings.languages[0]!;
  english.folder = "English";
  controller.settingsChanged();
  expect(controller.newPath).toBe("English/charge.md");
  await controller.setNewPath("My note.md");
  english.folder = "Moved";
  controller.settingsChanged();
  expect(controller.newPath).toBe("My note.md");
  settings.languages = settings.languages.filter(({ code }) => code !== "en");
  controller.settingsChanged();
  expect(controller.language).toBe("ja");
  expect(controller.draft).toBeUndefined();
  expect(controller.query).toBe("");
});
