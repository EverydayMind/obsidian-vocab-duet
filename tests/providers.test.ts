import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  TEXT_GENERATION_V1,
  type TextGenerationDescription,
  type TextGenerationErrorCode,
  type TextGenerationProviderV1,
  type TextGenerationResult,
} from "../contracts/text-generation-v1";
import { Ai, describe, sourceFiles } from "../src/ai";
import { buildRequest } from "../src/core/prompt";
import { t } from "../src/i18n";
import { textOffers } from "../src/plugins";
import { asFile, fakeVault } from "./fake-vault";

const input = buildRequest({ language: "en", query: "charge", size: "quick" });
const info: TextGenerationDescription = {
  available: true,
  modelName: "Model",
  location: "local",
  connectionFingerprint: "one",
  capabilities: { jsonSchema: true },
};
const answer = (requestId: string): TextGenerationResult => ({
  ok: true,
  requestId,
  text: "result",
  finishReason: "stop",
});
function provider() {
  return {
    protocol: "obsidian-text-generation",
    protocolVersion: 1,
    describe: vi.fn(async () => info),
    generateText: vi.fn<TextGenerationProviderV1["generateText"]>(
      async ({ requestId }) => answer(requestId),
    ),
  } satisfies TextGenerationProviderV1;
}
const offer = (value: unknown, name = "Provider") =>
  Object.defineProperty({ manifest: { name } }, TEXT_GENERATION_V1, { value });

beforeEach(() => {
  vi.stubGlobal("window", globalThis);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("checks the own data property and skips malformed, inaccessible and disabled offers", () => {
  const { app, registry } = fakeVault();
  const getter = vi.fn(() => provider());
  Object.assign(registry.plugins, {
    getter: Object.defineProperty({}, TEXT_GENERATION_V1, { get: getter }),
    proxy: new Proxy(
      {},
      {
        getOwnPropertyDescriptor() {
          throw new Error("blocked");
        },
      },
    ),
    wrong: offer({ ...provider(), protocolVersion: 2 }),
    noMethod: offer({ ...provider(), generateText: undefined }),
    inherited: Object.create(offer(provider())) as unknown,
    disabled: offer(provider()),
    correct: offer(provider(), "Right one"),
  });
  for (const id of [
    "getter",
    "proxy",
    "wrong",
    "noMethod",
    "inherited",
    "correct",
    "missing",
  ])
    registry.enabledPlugins.add(id);
  expect(textOffers(app).map(({ id, name }) => [id, name])).toEqual([
    ["correct", "Right one"],
  ]);
  expect(getter).not.toHaveBeenCalled();
});

async function fixture(selected = "") {
  const vault = fakeVault();
  const text = provider();
  vault.registry.enabledPlugins.add("provider");
  vault.registry.plugins.provider = offer(text);
  const ai = new Ai(vault.app, "caller", () => selected);
  const connection = await ai.connection();
  if (!connection) throw new Error("No connection");
  return {
    ...vault,
    text,
    ai,
    connection,
    select: (id: string) => {
      selected = id;
    },
  };
}

const codes: TextGenerationErrorCode[] = [
  "NOT_CONNECTED",
  "DECLINED",
  "BUSY",
  "CONNECTION_CHANGED",
  "PRIVACY_BLOCKED",
  "INVALID_REQUEST",
  "INPUT_TOO_LONG",
  "LIMIT_REACHED",
  "TIMEOUT",
  "CANCELLED",
  "FAILED",
];
test.each(codes)(
  "returns %s with its own localized message and never retries",
  async (code) => {
    const { ai, connection, text } = await fixture();
    text.generateText.mockImplementation(async ({ requestId }) => ({
      ok: false,
      requestId,
      code,
    }));
    expect(await ai.generate(connection, input, [])).toMatchObject({
      ok: false,
      code,
    });
    expect(text.generateText).toHaveBeenCalledTimes(1);
    expect(new Set(codes.map(t)).size).toBe(codes.length);
    if (["TIMEOUT", "CANCELLED", "FAILED"].includes(code))
      expect(t(code)).toContain("charged");
  },
);

test("uses native schema or explicit instructions and includes only the relevant source paths", async () => {
  const { ai, connection, text, create } = await fixture();
  const selection = asFile(create("selection.md", ""));
  const known = asFile(create("known.md", ""));
  const files = sourceFiles(selection, [known, selection]);
  await ai.generate(connection, input, files);
  expect(text.generateText.mock.calls[0]?.[0]).toMatchObject({
    sourcePaths: ["selection.md", "known.md"],
    responseFormat: {
      type: "json_schema",
      name: input.schemaName,
      schema: input.schema,
    },
    systemPrompt: input.systemPrompt,
    connectionFingerprint: "one",
  });

  text.describe.mockResolvedValue({
    ...info,
    capabilities: { jsonSchema: false },
  });
  const noSchema = await ai.connection();
  if (!noSchema) throw new Error("No connection");
  await ai.generate(noSchema, input, sourceFiles(undefined, []));
  const sent = text.generateText.mock.calls[1]?.[0];
  expect(sent?.sourcePaths).toEqual([]);
  expect(sent?.responseFormat).toBeUndefined();
  expect(sent?.systemPrompt).toContain("Return only a JSON object");
});

test("names a source note by where it is now, and refuses one that is gone", async () => {
  const { ai, connection, text, create, rename, remove } = await fixture();
  const note = create("note.md", "");
  rename("note.md", "Private/note.md");
  create("note.md", "Another note");
  await ai.generate(connection, input, [asFile(note)]);
  expect(text.generateText.mock.calls[0]?.[0].sourcePaths).toEqual([
    "Private/note.md",
  ]);
  remove("Private/note.md");
  expect(await ai.generate(connection, input, [asFile(note)])).toMatchObject({
    code: "INVALID_REQUEST",
  });
  expect(text.generateText).toHaveBeenCalledOnce();
});

test("cancels a request when its source note moves", async () => {
  const { ai, connection, text, create } = await fixture();
  const source = asFile(create("note.md", ""));
  const other = asFile(create("other.md", ""));
  text.generateText.mockReturnValue(new Promise(() => {}));
  const pending = ai.generate(connection, input, [source]);
  const signal = text.generateText.mock.calls[0]?.[1];
  ai.moved(other);
  expect(signal?.aborted).toBe(false);
  ai.moved(source);
  expect(await pending).toMatchObject({ code: "CANCELLED" });
});

test("keeps the description that was shown, even if the provider changes its object", async () => {
  const shown = { ...info };
  const text = provider();
  text.describe.mockResolvedValue(shown);
  const description = await describe({
    id: "a",
    name: "A",
    instance: {},
    provider: text,
  });
  shown.connectionFingerprint = "other";
  expect(description?.connectionFingerprint).toBe("one");
});

test("refuses a disappeared choice even with exactly one other provider", async () => {
  const { registry, ai, connection } = await fixture("provider");
  registry.enabledPlugins.delete("provider");
  registry.enabledPlugins.add("alternative");
  const another = provider();
  registry.plugins.alternative = offer(another);
  expect(await ai.connection()).toBeUndefined();
  expect(await ai.generate(connection, input, [])).toMatchObject({
    code: "CONNECTION_CHANGED",
  });
  expect(another.generateText).not.toHaveBeenCalled();
});

test.each(["instance", "fingerprint", "id"] as const)(
  "drops an answer with the wrong %s",
  async (change) => {
    const { ai, connection, registry, text } = await fixture();
    text.generateText.mockImplementation(async ({ requestId }) => {
      if (change === "instance") registry.plugins.provider = offer(text);
      if (change === "fingerprint")
        text.describe.mockResolvedValue({
          ...info,
          connectionFingerprint: "changed",
        });
      return answer(change === "id" ? "wrong" : requestId);
    });
    expect(await ai.generate(connection, input, [])).toMatchObject({
      code: "CONNECTION_CHANGED",
    });
  },
);

test("allows one request, aborts its signal and ignores a late answer", async () => {
  const { ai, connection, text } = await fixture();
  let finish: (() => void) | undefined;
  text.generateText.mockImplementationOnce(
    ({ requestId }) =>
      new Promise((resolve) => {
        finish = () => resolve(answer(requestId));
      }),
  );
  const pending = ai.generate(connection, input, []);
  expect(await ai.generate(connection, input, [])).toMatchObject({
    code: "BUSY",
  });
  ai.cancel();
  expect(text.generateText.mock.calls[0]?.[1]?.aborted).toBe(true);
  expect(await pending).toMatchObject({ code: "CANCELLED" });
  finish?.();
  expect(await ai.generate(connection, input, [])).toMatchObject({ ok: true });
  expect(text.generateText).toHaveBeenCalledTimes(2);
});

test("bounds describe and handles provider exceptions", async () => {
  const { ai, connection, text } = await fixture();
  vi.useFakeTimers();
  text.describe.mockImplementationOnce(() => new Promise(() => {}));
  const pending = describe(connection.offer);
  await vi.advanceTimersByTimeAsync(5000);
  expect(await pending).toBeUndefined();
  text.generateText.mockRejectedValueOnce(new Error("offline"));
  expect(await ai.generate(connection, input, [])).toMatchObject({
    code: "FAILED",
  });
});
