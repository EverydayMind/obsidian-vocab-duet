import { expect, test, vi } from "vitest";
import type { TextGenerationResult } from "../contracts/text-generation-v1";
import type { Connection } from "../src/ai";
import { Library } from "../src/library";
import { Controller } from "../src/panel/controller";
import { Saver } from "../src/save";
import { readSettings } from "../src/settings";
import { dialogue, rawDialogue, rawHeadword, usage } from "./core/examples";
import { fakeVault } from "./fake-vault";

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
  const settings = readSettings({});
  const persist = vi.fn(async () => {});
  const library = new Library(vault.app, settings, persist);
  const saver = new Saver(vault.app, async () => true);
  const generate = vi.fn(
    async (
      _connection: Connection,
      _request: unknown,
      _paths: readonly string[],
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
  return { ...vault, controller, generate, cancel };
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
    create("source.md", query);
    generate.mockResolvedValue({
      ok: true,
      requestId: "r",
      text: reply(headword, question, reading),
      finishReason: "stop",
    });
    await controller.useSelected({ text: query, path: "source.md" });
    expect(generate).not.toHaveBeenCalled();
    await controller.refreshConnection();
    await controller.generate();
    expect(generate.mock.calls[0]?.[2]).toEqual(["source.md"]);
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
  expect(edit.problem).toBe("editKorean");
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
  const { controller, generate, cancel } = fixture();
  let finish: ((result: TextGenerationResult) => void) | undefined;
  generate.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  await controller.useSelected({ text: "charge", path: "source.md" });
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
  expect(generate.mock.calls[0]?.[2]).toEqual(["Vocabulary/English/charge.md"]);
  controller.setIncludeKnown(false);
  await controller.generate();
  expect(generate.mock.calls[1]?.[2]).toEqual([]);
});
