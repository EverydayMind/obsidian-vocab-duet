import { expect, test, vi } from "vitest";
import type { Result } from "../src/ai";
import type { DialogueRequest } from "../src/core/prompt";
import { Library } from "../src/library";
import { Controller } from "../src/panel/controller";
import { Saver } from "../src/save";
import { readSettings } from "../src/settings";
import { dialogue, rawDialogue, rawHeadword, usage } from "./core/examples";
import { fakeVault } from "./fake-vault";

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
    async (_request: DialogueRequest): Promise<Result> => ({
      ok: false,
      message: "Failed.",
    }),
  );
  const cancel = vi.fn();
  const confirmSend = vi.fn(
    async (_request: string, _signal: AbortSignal) => true,
  );
  const controller = new Controller(
    settings,
    library,
    { generate, cancel },
    saver,
    persist,
    confirmSend,
  );
  return { ...vault, controller, generate, cancel, confirmSend, settings };
}

test("looks up the same word in the callout language without changing the chosen language", async () => {
  const { controller, settings } = fixture();
  settings.languages.push({ code: "es", folder: "Vocabulary/Spanish" });
  await controller.setLanguage("en");
  await controller.useSelected({ text: "radio" });
  expect(controller.newPath).toBe("Vocabulary/English/radio.md");
  await controller.useSelected({ text: "radio", language: "es-MX" });
  expect(controller.newPath).toBe("Vocabulary/Spanish/radio.md");
  expect(controller.language).toBe("es");
  expect(settings.language).toBe("en");
  expect(controller.languagePicked).toBe(true);
  await controller.useSelected({ text: "radio" });
  expect(controller.newPath).toBe("Vocabulary/English/radio.md");
});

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
    const { controller, generate } = fixture();
    generate.mockResolvedValue({
      ok: true,
      text: reply(headword, question, reading),
      truncated: false,
    });
    await controller.useSelected({ text: query });
    expect(generate).not.toHaveBeenCalled();
    await controller.generate();
    expect(generate.mock.calls[0]?.[0].userPrompt).toContain(query);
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
  await controller.setIncludeKnown(false);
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

test("drops a result after the word changes", async () => {
  const { controller, generate, cancel } = fixture();
  let finish: ((result: Result) => void) | undefined;
  generate.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  await controller.useSelected({ text: "charge" });
  const pending = controller.generate();
  expect(cancel).not.toHaveBeenCalled();
  controller.setWord("cut off");
  expect(cancel).toHaveBeenCalledOnce();
  await controller.find();
  finish?.({
    ok: true,
    text: reply("charge", dialogue.question),
    truncated: false,
  });
  await pending;
  expect(controller.draft).toBeUndefined();
  expect(controller.requestMessage).toBe("");
  await controller.generate();
  expect(generate.mock.calls[1]?.[0].userPrompt).toContain("cut off");
});

test("an answer that is pasted while a request runs is not replaced by it", async () => {
  const { controller, generate, cancel } = fixture();
  let finish: (result: Result) => void = () => {};
  generate.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  controller.setWord("charge");
  await controller.find();
  const pending = controller.generate();
  controller.pasted = reply("charge", dialogue.question);
  await controller.checkAnswer();
  expect(cancel).toHaveBeenCalledOnce();
  const draft = controller.draft;
  finish({
    ok: true,
    text: reply("charge", "Is there a **charge**?"),
    truncated: false,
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

test("keeps the choice to send nothing saved, and never sends a usage without a meaning", async () => {
  const { controller, create, generate, settings } = fixture();
  create(
    "Vocabulary/English/mine.md",
    "> [!vocab-en] charge\n> - Q: Do you charge extra?\n> - A: Yes.\n",
  );
  await controller.useSelected({ text: "charge" });
  expect(controller.known).toHaveLength(1);
  expect(controller.sendable).toEqual([]);
  await controller.generate();
  expect(generate.mock.calls[0]?.[0].userPrompt).not.toContain("already has");
  await controller.setIncludeKnown(false);
  controller.setWord("fee");
  expect(controller.includeKnown).toBe(false);
  expect(settings.includeKnown).toBe(false);
});

test("sends known usages only when included and never sends note paths", async () => {
  const { controller, generate } = fixture();
  controller.setWord("charge");
  await controller.find();
  controller.pasted = reply("charge", dialogue.question);
  await controller.checkAnswer();
  await controller.save();
  await controller.find();
  await controller.generate();
  const withKnown = generate.mock.calls[0]?.[0].userPrompt;
  expect(withKnown).toContain(dialogue.situation);
  expect(withKnown).not.toContain("Vocabulary/English/charge.md");
  await controller.setIncludeKnown(false);
  await controller.generate();
  expect(generate.mock.calls[1]?.[0].userPrompt).not.toContain(
    dialogue.situation,
  );
});

test("sends at once, or asks first with the request when the person wants that", async () => {
  const { controller, generate, confirmSend, settings } = fixture();
  controller.setWord("charge");
  await controller.find();
  await controller.generate();
  expect(confirmSend).not.toHaveBeenCalled();
  expect(generate).toHaveBeenCalledOnce();
  generate.mockClear();

  settings.sendWithoutAsking = false;
  confirmSend.mockResolvedValueOnce(false);
  await controller.generate();
  expect(confirmSend.mock.calls[0]?.[0]).toContain("Vocabulary item: charge");
  expect(generate).not.toHaveBeenCalled();
  expect(controller.running).toBe(false);
  await controller.generate();
  expect(generate).toHaveBeenCalledOnce();
  generate.mockClear();

  // The question is about what was shown, so a change takes it away.
  for (const change of [
    () => controller.setWord("fee"),
    () => controller.settingsChanged(),
    () => controller.dispose(),
  ]) {
    controller.setWord("charge");
    await controller.find();
    let answer: (accepted: boolean) => void = () => {};
    confirmSend.mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    const pending = controller.generate();
    const signal = confirmSend.mock.calls.at(-1)?.[1];
    expect(signal?.aborted).toBe(false);
    change();
    expect(signal?.aborted).toBe(true);
    answer(true);
    await pending;
    expect(generate).not.toHaveBeenCalled();
  }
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
