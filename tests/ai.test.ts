import { expect, test, vi, type Mock } from "vitest";
import { httpError, readWireReply, wireRequest } from "../src/ai/formats";
import type { Http } from "../src/ai/http";
import { listModels } from "../src/ai/models";
import {
  normalizeAddress,
  readConnections,
  type Connection,
  type Kind,
} from "../src/ai/services";
import { schemaInstruction } from "../src/core/prompt";
import { readSettings } from "../src/settings";

import { fixture, input, local } from "./ai-fixture";

vi.stubGlobal("window", globalThis);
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

test("puts the effort where each service reads it", () => {
  const body = (kind: Kind, structured?: boolean) =>
    wireRequest(kind, "one", input, structured, "low").body;
  for (const kind of ["openai", "chatgpt"] as const)
    expect(body(kind)).toMatchObject({ reasoning: { effort: "low" } });
  expect(body("openrouter")).toMatchObject({ reasoning: { effort: "low" } });
  expect(body("openrouter")).not.toHaveProperty("reasoning_effort");
  expect(body("gemini")).toMatchObject({ reasoning_effort: "low" });
  expect(body("gemini")).not.toHaveProperty("reasoning");
  expect(body("anthropic")).toMatchObject({
    output_config: { effort: "low", format: { type: "json_schema", schema } },
  });
  expect(body("anthropic", false)).toMatchObject({
    output_config: { effort: "low" },
  });
});

const sent = (http: Mock<Http>, index = 0) =>
  JSON.parse(http.mock.calls[index]?.[0].body as string) as Record<
    string,
    unknown
  >;
const gemini: Connection = { id: "gemini", kind: "gemini", secret: "key" };
const openrouter: Connection = {
  id: "openrouter",
  kind: "openrouter",
  secret: "key",
};

test("gives up the effort or the schema, whichever the service names", async () => {
  const refuse = (message: string) => ({
    status: 400,
    text: JSON.stringify({ error: { message } }),
  });
  const http = vi
    .fn<Http>()
    .mockResolvedValueOnce(refuse("This model does not support thinking."))
    .mockResolvedValueOnce({ status: 200, text: completed })
    .mockResolvedValueOnce(refuse("Unknown field response_format."))
    .mockResolvedValueOnce({ status: 200, text: completed })
    .mockResolvedValue(refuse("Bad request."));
  const { ai, secrets } = fixture(http, [gemini], "low");
  secrets.set("key", "value");
  ai.select({ connection: "gemini", id: "one", name: "One" });
  expect(await ai.generate(input)).toMatchObject({ ok: true });
  expect(sent(http, 1)).toHaveProperty("response_format");
  expect(sent(http, 1)).not.toHaveProperty("reasoning_effort");
  expect(await ai.generate(input)).toMatchObject({ ok: true });
  expect(sent(http, 3)).not.toHaveProperty("response_format");
  expect(sent(http, 3)).toHaveProperty("reasoning_effort", "low");
  expect(await ai.generate(input)).toMatchObject({ ok: false });
  expect(http).toHaveBeenCalledTimes(7);
  expect(Object.keys(sent(http, 6))).toEqual(["model", "messages"]);
});

test.each([
  ["gpt-6-luna", true],
  ["gpt-5.5", true],
  ["gpt-5", true],
  ["gpt-5.1", false],
  ["gpt-5.4-mini", false],
  ["gemini-2.5-flash-lite", false],
  ["gemini-4-carbon", true],
  ["gemma-4-31b-it", false],
])("does not make the quiet model %s reason", async (id, reasons) => {
  const http = vi.fn<Http>().mockResolvedValue({
    status: 200,
    text: completed,
  });
  const { ai, secrets } = fixture(http, [gemini], "low");
  secrets.set("key", "value");
  ai.select({ connection: "gemini", id, name: id });
  await ai.generate(input);
  expect("reasoning_effort" in sent(http)).toBe(reasons);
});

test("does not ask a server of one's own for an effort", async () => {
  const http = vi.fn<Http>().mockResolvedValue({
    status: 200,
    text: completed,
  });
  const { ai } = fixture(http, [local], "low");
  ai.select({ connection: local.id, id: "one", name: "One" });
  await ai.generate(input);
  expect(sent(http)).not.toHaveProperty("reasoning_effort");
});

const routed = JSON.stringify({
  data: [
    ["always", { mandatory: true }],
    ["usually", { mandatory: false, default_enabled: true }],
    ["on-request", { mandatory: false, default_enabled: false }],
    ["untold", { mandatory: false }],
    ["hardly", { default_enabled: true, default_effort: "minimal" }],
    ["never", undefined],
  ].map(([id, reasoning]) => ({
    id,
    architecture: { output_modalities: ["text"] },
    reasoning,
  })),
});

test.each([
  ["always", true],
  ["usually", true],
  ["on-request", false],
  ["untold", false],
  ["hardly", false],
  ["never", false],
])(
  "looks up once whether the OpenRouter model '%s' reasons by default",
  async (id, reasons) => {
    const http = vi.fn<Http>((request) =>
      Promise.resolve({
        status: 200,
        text: request.url.endsWith("/models") ? routed : completed,
      }),
    );
    const { ai, secrets } = fixture(http, [openrouter], "low");
    secrets.set("key", "value");
    ai.select({ connection: "openrouter", id, name: id });
    await ai.generate(input);
    expect(http).toHaveBeenCalledTimes(2);
    expect("reasoning" in sent(http, 1)).toBe(reasons);
    expect(ai.model).toEqual({
      connection: "openrouter",
      id,
      name: id,
      reasons,
    });
    expect(ai.recent).toEqual([ai.model]);
    ai.update("openrouter");
    await ai.generate(input);
    expect(http).toHaveBeenCalledTimes(3);
    expect("reasoning" in sent(http, 2)).toBe(reasons);
  },
);

test("asks without an effort if the model list fails, and for nothing once cancelled", async () => {
  let list!: (response: { status: number; text: string }) => void;
  const http = vi
    .fn<Http>()
    .mockResolvedValueOnce({ status: 503, text: "" })
    .mockResolvedValueOnce({ status: 200, text: completed })
    .mockReturnValueOnce(
      new Promise((resolve) => {
        list = resolve;
      }),
    );
  const { ai, secrets } = fixture(http, [openrouter], "low");
  secrets.set("key", "value");
  ai.select({ connection: "openrouter", id: "always", name: "Always" });
  expect(await ai.generate(input)).toMatchObject({ ok: true });
  expect(sent(http, 1)).not.toHaveProperty("reasoning");
  const pending = ai.generate(input);
  ai.cancel();
  expect(await pending).toMatchObject({ ok: false });
  list({ status: 200, text: routed });
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(http).toHaveBeenCalledTimes(3);
});

test("sends nothing if the model or the key changed during the look-up", async () => {
  for (const change of ["model", "key", "secret", "service", "nothing"]) {
    let list!: (response: { status: number; text: string }) => void;
    const http = vi
      .fn<Http>()
      .mockReturnValueOnce(
        new Promise((resolve) => {
          list = resolve;
        }),
      )
      .mockResolvedValue({ status: 200, text: completed });
    const connections = [{ ...openrouter }];
    const { ai, secrets } = fixture(http, connections, "low");
    secrets.set("key", "value");
    secrets.set("second", "other");
    ai.select({ connection: "openrouter", id: "always", name: "Always" });
    const pending = ai.generate(input);
    if (change === "secret") connections[0]!.secret = "second";
    if (change === "service") connections.pop();
    if (change === "model")
      ai.select({ connection: "openrouter", id: "never", name: "Never" });
    if (change === "key") secrets.set("key", "other");
    list({ status: 200, text: routed });
    expect((await pending).ok).toBe(change === "nothing");
    expect(http).toHaveBeenCalledTimes(change === "nothing" ? 2 : 1);
    expect(ai.model?.reasons).toBe(change === "nothing" ? true : undefined);
  }
});

test("waits three seconds at most for the model list", async () => {
  vi.useFakeTimers();
  try {
    const http = vi
      .fn<Http>()
      .mockReturnValueOnce(new Promise(() => {}))
      .mockResolvedValue({ status: 200, text: completed });
    const { ai, secrets } = fixture(http, [openrouter], "low");
    secrets.set("key", "value");
    ai.select({ connection: "openrouter", id: "always", name: "Always" });
    const pending = ai.generate(input);
    await vi.advanceTimersByTimeAsync(2900);
    expect(http).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(200);
    expect(await pending).toMatchObject({ ok: true });
    expect(sent(http, 1)).not.toHaveProperty("reasoning");
  } finally {
    vi.useRealTimers();
  }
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
      reasons: false,
    },
    {
      connection: "openrouter",
      id: "provider/realtime-text",
      name: "provider/realtime-text",
      price: "Free",
      reasons: false,
    },
    {
      connection: "openrouter",
      id: "provider/small",
      name: "provider/small",
      price: "$0.004 / $0.075 (per million tokens)",
      reasons: false,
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
