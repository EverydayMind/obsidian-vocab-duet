import { expect, test, vi } from "vitest";
import { httpError, readWireReply, wireRequest } from "../src/ai/formats";
import type { Http } from "../src/ai/http";
import { listModels } from "../src/ai/models";
import {
  normalizeAddress,
  readConnections,
  type Connection,
} from "../src/ai/services";
import { schemaInstruction } from "../src/core/prompt";
import { readSettings } from "../src/settings";

import { fixture, input, local } from "./ai-fixture";

const { schema } = input;
const system = "System\n\n" + schemaInstruction(schema);
const user = { role: "user", content: "User" };
const structure = {
  type: "json_schema",
  json_schema: { name: "vocab_dialogues", strict: true, schema },
};
const completed = JSON.stringify({
  choices: [{ finish_reason: "stop", message: { content: "answer" } }],
});

test("makes the three wire bodies with the full schema instruction", () => {
  const messages = [{ role: "system", content: system }, user];
  expect(wireRequest("gemini", "one", input)).toEqual({
    path: "/chat/completions",
    body: { model: "one", messages, response_format: structure },
  });
  expect(wireRequest("openrouter", "one", input).body).toEqual({
    model: "one",
    messages,
    response_format: structure,
    max_tokens: 16000,
  });
  expect(wireRequest("anthropic", "one", input)).toEqual({
    path: "/messages",
    body: {
      model: "one",
      system,
      messages: [user],
      max_tokens: 16000,
      output_config: { format: { type: "json_schema", schema } },
    },
  });
  const plan = {
    path: "/responses",
    body: {
      model: "one",
      instructions: system,
      input: [
        { role: "user", content: [{ type: "input_text", text: "User" }] },
      ],
      store: false,
      stream: true,
    },
  };
  expect(wireRequest("chatgpt", "one", input)).toEqual(plan);
  expect(wireRequest("openai", "one", input, false)).toEqual(plan);
  expect(wireRequest("openai", "one", input).body).toEqual({
    ...plan.body,
    text: { format: { type: "json_schema", ...structure.json_schema } },
  });
});

test.each([400, 422])(
  "retries %s once without structured output or an empty authorization header",
  async (status) => {
    const http = vi
      .fn<Http>()
      .mockResolvedValueOnce({ status, text: "bad" })
      .mockResolvedValueOnce({ status: 200, text: completed });
    const { ai } = fixture(http);
    ai.select({ connection: local.id, id: "one", name: "One" });
    expect(await ai.generate(input)).toEqual({
      ok: true,
      truncated: false,
      text: "answer",
    });
    expect(http).toHaveBeenCalledTimes(2);
    expect(http.mock.calls[0]?.[0]).toEqual({
      url: local.address + "/chat/completions",
      method: "POST",
      headers: {},
      contentType: "application/json",
      body: JSON.stringify(wireRequest("server", "one", input).body),
    });
    expect(JSON.parse(http.mock.calls[1]?.[0].body as string)).toEqual({
      model: "one",
      messages: [{ role: "system", content: system }, user],
    });
  },
);

test("reports the second error and redacts the sent key before bounding the message", async () => {
  const text = JSON.stringify({
    error: { message: "private-key\n" + "a".repeat(300) },
  });
  const http = vi
    .fn<Http>()
    .mockResolvedValueOnce({ status: 400, text: "bad" })
    .mockResolvedValue({ status: 422, text });
  const connection: Connection = { ...local, secret: "key-name" };
  const { ai, secrets, storage } = fixture(http, [connection]);
  secrets.set("key-name", "private-key");
  const logs = vi.spyOn(console, "error");
  try {
    ai.select({ connection: local.id, id: "one", name: "One" });
    expect(await ai.generate(input)).toEqual({
      ok: false,
      message: "The service rejected the request. … " + "a".repeat(198),
    });
    expect(http).toHaveBeenCalledTimes(2);
    expect(http.mock.calls[0]?.[0].headers).toEqual({
      Authorization: "Bearer private-key",
    });
    expect(JSON.stringify([...storage])).not.toContain("private-key");
    expect(
      JSON.stringify(
        readSettings({
          aiPlugin: "old",
          connections: [{ ...connection, apiKey: "private-key" }],
        }),
      ),
    ).not.toMatch(/private-key|aiPlugin/);
    expect(logs).not.toHaveBeenCalled();
  } finally {
    logs.mockRestore();
  }
});

test.each([
  [401, /API key/],
  [403, /API key/],
  [402, /balance/],
  [404, /model or address/],
  [429, /limit/],
  [500, /right now/],
  [503, /right now/],
  [422, /rejected/],
] as const)("maps HTTP %s", (status, message) => {
  expect(httpError("openai", status, "<html>", "").message).toMatch(message);
  expect(
    httpError("chatgpt", status, '{"error":{"message":"private"}}', "").message,
  ).not.toContain("private");
});

test("shows the detail of an error in a list or as plain text", () => {
  for (const body of [
    '[{"error":{"code":400,"message":"API key not valid."}}]',
    '{"error":"API key not valid."}',
  ])
    expect(httpError("gemini", 400, body, "").message).toBe(
      "The service rejected the request. API key not valid.",
    );
});

test("reads OpenAI's events and shows why one failed", () => {
  const event = (value: object) => `data: ${JSON.stringify(value)}\n\n`;
  expect(
    readWireReply(
      "openai",
      event({ type: "response.output_text.delta", delta: "answer" }) +
        event({ type: "response.completed", response: { output: [] } }),
      "",
    ),
  ).toEqual({ text: "answer", truncated: false });
  for (const failed of [
    { type: "error", code: "x", message: "Key secret is over its limit." },
    {
      type: "response.failed",
      response: { error: { message: "Key secret is over its limit." } },
    },
  ])
    expect(() => readWireReply("openai", event(failed), "secret")).toThrow(
      "The service rejected the request. Key … is over its limit.",
    );
});

test("separates connection errors from HTTP responses", async () => {
  const http = vi
    .fn<Http>()
    .mockRejectedValue(new Error("net::ERR_CONNECTION_REFUSED"));
  const { ai } = fixture(http);
  ai.select({ connection: local.id, id: "one", name: "One" });
  expect(await ai.generate(input)).toMatchObject({
    message: expect.stringMatching(
      /localhost:8000.*server is running/u,
    ) as unknown,
  });
  expect(http).toHaveBeenCalledOnce();
});

test("fails on a 200 error and distinguishes length, refusal, and interrupted output", () => {
  expect(() =>
    readWireReply("openrouter", '{"error":{"message":"Oops"}}', ""),
  ).toThrow("Oops");
  expect(
    readWireReply(
      "gemini",
      '{"choices":[{"finish_reason":"length","message":{"content":[{"type":"text","text":"a"},{"type":"text","text":"b"}]}}]}',
      "",
    ),
  ).toEqual({ text: "ab", truncated: true });
  expect(
    readWireReply(
      "anthropic",
      '{"stop_reason":"max_tokens","content":[{"type":"text","text":"a"},{"type":"thinking","text":"hidden"},{"type":"text","text":"b"}]}',
      "",
    ),
  ).toEqual({ text: "ab", truncated: true });
  expect(() =>
    readWireReply("anthropic", '{"stop_reason":"refusal","content":[]}', ""),
  ).toThrow(/refused/u);
  expect(() =>
    readWireReply(
      "gemini",
      '{"choices":[{"finish_reason":"stop","message":{"content":"a","refusal":"no"}}]}',
      "",
    ),
  ).toThrow(/refused/u);
  expect(() =>
    readWireReply(
      "gemini",
      '{"choices":[{"finish_reason":"content_filter","message":{"content":"a"}}]}',
      "",
    ),
  ).toThrow(/refused/u);
  expect(() =>
    readWireReply(
      "gemini",
      '{"choices":[{"finish_reason":"error","message":{"content":"partial"}}]}',
      "",
    ),
  ).toThrow(/interrupted/u);
  expect(() => readWireReply("gemini", "{}", "")).toThrow(/interrupted/u);
  expect(
    readWireReply(
      "server",
      '{"choices":[{"finish_reason":null,"message":{"content":"all"}}]}',
      "",
    ),
  ).toEqual({ text: "all", truncated: false });
});

test("cancellation discards a late answer and prevents retry, even after starting another request", async () => {
  let finish!: (response: { status: number; text: string }) => void;
  const http = vi
    .fn<Http>()
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    )
    .mockResolvedValueOnce({ status: 200, text: completed });
  const { ai } = fixture(http);
  ai.select({ connection: local.id, id: "one", name: "One" });
  const first = ai.generate(input);
  expect(await ai.generate(input)).toMatchObject({
    ok: false,
    message: "A request is already running.",
  });
  ai.cancel();
  expect(await first).toMatchObject({
    ok: false,
    message: expect.stringMatching(/Stopped waiting/u) as unknown,
  });
  ai.select({ connection: local.id, id: "two", name: "Two" });
  const second = ai.generate(input);
  finish({ status: 400, text: "old" });
  expect(await second).toMatchObject({ ok: true, text: "answer" });
  expect(http).toHaveBeenCalledTimes(2);
  expect(JSON.parse(http.mock.calls[0]?.[0].body as string)).toMatchObject({
    model: "one",
  });
  expect(JSON.parse(http.mock.calls[1]?.[0].body as string)).toMatchObject({
    model: "two",
  });
});

test("validates and reduces addresses, and keeps only connection fields", () => {
  expect(normalizeAddress(" https://EXAMPLE.com/v1/chat/completions/// ")).toBe(
    "https://example.com/v1",
  );
  expect(normalizeAddress("http://[::1]:1234/v1/")).toBe(
    "http://[::1]:1234/v1",
  );
  for (const address of [
    "ftp://example.com",
    "https://example.com?",
    "https://example.com/#",
    "https://user:secret@example.com",
    "https://@example.com",
    "http:example.com",
  ])
    expect(normalizeAddress(address), address).toBeUndefined();
  expect(
    readConnections([
      { id: "bad", kind: "server" },
      { id: "bad", kind: "openai", address: "http://other" },
      local,
      local,
    ]),
  ).toEqual([{ id: "openai", kind: "openai" }, local]);
  expect(
    readConnections([
      { kind: "lmstudio", secret: "token" },
      { kind: "ollama", secret: "token", address: "http://192.168.0.2:11434/" },
      { ...local, address: "http://192.168.0.2:8000" },
    ]),
  ).toEqual([
    { id: "lmstudio", kind: "lmstudio", secret: "token" },
    { id: "ollama", kind: "ollama", address: "http://192.168.0.2:11434/v1" },
    { ...local, address: "http://192.168.0.2:8000" },
  ]);
});

test("filters real list shapes by text modality and whole words", async () => {
  const openrouter = await listModels(
    async () => ({
      status: 200,
      text: JSON.stringify({
        data: [
          {
            id: "openai/gpt-oss",
            name: "GPT OSS",
            architecture: { output_modalities: ["text"] },
            pricing: { prompt: "0.0000003", completion: "0.0000012" },
          },
          {
            id: "provider/image-editor",
            architecture: { output_modalities: ["image"] },
          },
          {
            id: "provider/realtime-text",
            architecture: { output_modalities: ["text", "audio"] },
            pricing: { prompt: "0", completion: "0" },
          },
          {
            id: "provider/small",
            architecture: { output_modalities: ["text"] },
            pricing: { prompt: "0.000000004", completion: "0.000000075" },
          },
        ],
      }),
    }),
    { id: "openrouter", kind: "openrouter" },
    "",
  );
  expect(openrouter).toEqual([
    {
      connection: "openrouter",
      id: "openai/gpt-oss",
      name: "GPT OSS",
      price: "$0.30 / $1.20 (per million tokens)",
    },
    {
      connection: "openrouter",
      id: "provider/realtime-text",
      name: "provider/realtime-text",
      price: "Free",
    },
    {
      connection: "openrouter",
      id: "provider/small",
      name: "provider/small",
      price: "$0.004 / $0.075 (per million tokens)",
    },
  ]);
  const ids = [
    "text-embedding-3-large",
    "embedding-model",
    "model-embed-v2",
    "gpt-4o-mini-tts",
    "gpt-image-1",
    "dall-e-3",
    "omni-moderation-latest",
    "gpt-4o-mini",
    "alive-model",
    "videoedit",
  ];
  const models = await listModels(
    async () => ({
      status: 200,
      text: JSON.stringify({
        data: ids.map((id) => ({ id, object: "model", owned_by: "openai" })),
      }),
    }),
    { id: "openai", kind: "openai" },
    "key",
  );
  expect(models.map(({ id }) => id)).toEqual([
    "gpt-4o-mini",
    "alive-model",
    "videoedit",
  ]);
});

test("lists successive Anthropic pages and caches successful lists until edited", async () => {
  const http = vi
    .fn<Http>()
    .mockResolvedValueOnce({
      status: 200,
      text: '{"data":[{"id":"one","display_name":"One"}],"has_more":true,"last_id":"one"}',
    })
    .mockResolvedValue({
      status: 200,
      text: '{"data":[{"id":"two","display_name":"Two"}],"has_more":false}',
    });
  const connection: Connection = {
    kind: "anthropic",
    id: "anthropic",
    secret: "claude",
  };
  const { ai, secrets } = fixture(http, [connection]);
  secrets.set("claude", "key");
  expect((await ai.models(connection)).map(({ id }) => id)).toEqual([
    "one",
    "two",
  ]);
  expect(http.mock.calls[1]?.[0]).toEqual({
    url: "https://api.anthropic.com/v1/models?limit=1000&after_id=one",
    headers: { "x-api-key": "key", "anthropic-version": "2023-06-01" },
  });
  await ai.models(connection);
  expect(http).toHaveBeenCalledTimes(2);
  ai.update(connection.id);
  await ai.models(connection);
  expect(http).toHaveBeenCalledTimes(3);
});

test("uses the chosen model and key through a request even when selection changes", async () => {
  let finish!: (response: { status: number; text: string }) => void;
  const http = vi.fn<Http>().mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const connection: Connection = { ...local, secret: "key" };
  const { ai, secrets } = fixture(http, [connection]);
  secrets.set("key", "original-key");
  ai.select({ connection: local.id, id: "original-model", name: "Original" });
  const pending = ai.generate(input);
  secrets.set("key", "new-key");
  ai.select({ connection: local.id, id: "new-model", name: "New" });
  finish({ status: 200, text: completed });
  expect(await pending).toMatchObject({ ok: true, text: "answer" });
  expect(http.mock.calls[0]?.[0].headers).toEqual({
    Authorization: "Bearer original-key",
  });
  expect(JSON.parse(http.mock.calls[0]?.[0].body as string)).toMatchObject({
    model: "original-model",
  });
  expect(ai.recent.map(({ id }) => id)).toEqual([
    "new-model",
    "original-model",
  ]);
});
