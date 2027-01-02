import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { callbackParams } from "../src/ai/chatgpt/loopback";
import {
  authorization,
  callbackClient,
  planScope,
  secretId,
  verifyIdToken,
} from "../src/ai/chatgpt/oauth";
import { readWireReply } from "../src/ai/formats";
import type { Http } from "../src/ai/http";
import type { Effort } from "../src/ai/services";
import { fixture, input } from "./ai-fixture";

const redirect = "http://127.0.0.1:12121/auth/callback";
const issuer = "https://auth.openai.com";
const connection = { kind: "chatgpt", id: "chatgpt" } as const;
const planModel = { connection: "chatgpt", id: "one", name: "One" };
const response = (data: unknown, status = 200) => ({
  status,
  text: JSON.stringify(data),
});
const event = (type: string, fields: object = {}) =>
  `data: ${JSON.stringify({ type, ...fields })}\r\n\r\n`;
const done = event("response.completed", {
  response: {
    output: [
      { type: "message", content: [{ type: "output_text", text: "final" }] },
    ],
  },
});

beforeEach(() => {
  let queue = Promise.resolve<unknown>(undefined);
  vi.stubGlobal("navigator", {
    locks: {
      request: (name: string, work: () => Promise<unknown>) => {
        expect(name).toBe(secretId);
        const next = queue.then(work);
        queue = next.catch(() => {});
        return next;
      },
    },
  });
});

afterEach(() => vi.unstubAllGlobals());

test("authorizes first registration, a returning account, and consent with PKCE", async () => {
  const callback = { url: redirect, state: "state" };
  const host = "urn:uuid:device";
  const first = await authorization(callback, host);
  const url = new URL(first.url);
  const challenge = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(first.verifier),
  );
  expect(url.origin + url.pathname).toBe(issuer + "/api/accounts/authorize");
  expect(Object.fromEntries(url.searchParams)).toEqual({
    client_id: "dynamic_agent_client",
    agent_name_hint: "Vocab Duet",
    ext_agent_host_id: host,
    response_type: "code",
    redirect_uri: redirect,
    scope: `openid profile email offline_access resource.invoke ${planScope}`,
    resource: "https://api.openai.com/v1",
    state: "state",
    nonce: first.nonce,
    code_challenge_method: "S256",
    code_challenge: encode(new Uint8Array(challenge)),
  });
  const returning = new URL(
    (
      await authorization(callback, host, {
        clientId: "registered",
        email: "learner@example.test",
      })
    ).url,
  ).searchParams;
  expect(returning.get("client_id")).toBe("registered");
  expect(returning.has("agent_name_hint")).toBe(false);
  expect(returning.get("login_hint")).toBe("learner@example.test");
  expect(returning.has("prompt")).toBe(false);
  const consent = new URL(
    (await authorization(callback, host, { clientId: "registered" }, true)).url,
  ).searchParams;
  expect(consent.get("prompt")).toBe("consent");
});

test("rejects callbacks with wrong method, host, path, state, code, or client", () => {
  const host = new URL(redirect).host;
  const url = "/auth/callback?state=expected&code=one&client_id=registered";
  const request = { method: "GET", headers: { host }, url };
  const check = (overrides: Partial<typeof request>) =>
    callbackParams({ ...request, ...overrides }, host, "expected");
  for (const invalid of [
    { method: "POST" },
    { headers: { host: "localhost" } },
    { url: "/wrong?" + url.split("?")[1] },
    { url: url.replace("expected", "wrong") },
    { url: url + "&state=expected" },
    { url: url + "&code=other" },
    { url: url + "&client_id=other" },
    { url: url.replace("&client_id=registered", "") },
    { url: url.replace("registered", "dynamic_agent_client") },
    { url: url.replace("code=one", "code=one&error=access_denied") },
  ])
    expect(check(invalid)).toBeUndefined();
  expect(check({})?.get("code")).toBe("one");
  expect(
    check({ url: "/auth/callback?state=expected&error=access_denied" })?.get(
      "error",
    ),
  ).toBe("access_denied");
  expect(
    callbackClient(new URLSearchParams("client_id=wrong"), "registered"),
  ).toBeUndefined();
  expect(callbackClient(new URLSearchParams(), "registered")).toBe(
    "registered",
  );
});

function encode(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/gu, "-")
    .replace(/\//gu, "_")
    .replace(/=+$/u, "");
}

function segment(value: object): string {
  return encode(new TextEncoder().encode(JSON.stringify(value)));
}

test("verifies an RSA ID token and rejects seven signed or tampered variants", async () => {
  const algorithm = {
    name: "RSASSA-PKCS1-v1_5",
    hash: "SHA-256",
    modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]),
  };
  const keys = await crypto.subtle.generateKey(algorithm, true, [
    "sign",
    "verify",
  ]);
  const jwk = await crypto.subtle.exportKey("jwk", keys.publicKey);
  const http: Http = ({ url }) => {
    expect(url).toBe(issuer + "/.well-known/jwks.json");
    return Promise.resolve(
      response({ keys: [{ ...jwk, kid: "key", alg: "RS256", use: "sig" }] }),
    );
  };
  const header = { alg: "RS256", kid: "key" };
  const claims = {
    iss: issuer,
    aud: ["client", "other"],
    azp: "client",
    exp: Date.now() / 1000 - 60,
    nonce: "nonce",
    sub: "account",
    email: "learner@example.test",
  };
  const sign = async (payload: object, meta = header) => {
    const body = segment(meta) + "." + segment(payload);
    const signature = await crypto.subtle.sign(
      algorithm,
      keys.privateKey,
      new TextEncoder().encode(body),
    );
    return body + "." + encode(new Uint8Array(signature));
  };
  const verify = (token: string) =>
    verifyIdToken(http, token, "client", "nonce");
  const valid = await sign(claims);
  expect(await verify(valid)).toEqual({
    subject: "account",
    email: "learner@example.test",
  });
  const tampered = valid.split(".");
  tampered[1] = segment({ ...claims, sub: "attacker" });
  const variants = [
    tampered.join("."),
    await sign(claims, { ...header, alg: "HS256" }),
    await sign({ ...claims, iss: "https://example.test" }),
    await sign({ ...claims, aud: "different" }),
    await sign({ ...claims, azp: "other" }),
    await sign({ ...claims, exp: Date.now() / 1000 - 301 }),
    await sign({ ...claims, nonce: "other" }),
  ];
  for (const variant of variants)
    await expect(verify(variant)).rejects.toThrow(/sign in/u);
});

function connected(
  http: Http,
  expires = 1000,
  obtainedAgo = 90000,
  effort?: Effort,
) {
  const { ai, secrets } = fixture(http, [connection], effort);
  secrets.set(
    secretId,
    JSON.stringify({
      version: 1,
      hostId: "urn:uuid:device",
      account: {
        clientId: "client",
        subject: "account",
        email: "learner@example.test",
        session: {
          id: "original",
          accessToken: "old-token",
          refreshToken: "old-refresh",
          expiresAt: Date.now() + expires,
          obtainedAt: Date.now() - obtainedAgo,
          scopes: [planScope],
        },
      },
    }),
  );
  ai.select(planModel);
  return { ai, secrets };
}

const rotated = response({
  access_token: "new-token",
  refresh_token: "new-refresh",
  expires_in: 3600,
});

test("asks the plan again without an effort that it rejects", async () => {
  const http = vi
    .fn<Http>()
    .mockResolvedValueOnce(
      response({ error: { code: "subscription_sharing_unsupported" } }, 400),
    )
    .mockResolvedValueOnce({ status: 200, text: done })
    .mockResolvedValue(response({}, 400));
  const { ai } = connected(http, 600000, 0, "low");
  expect(await ai.generate(input)).toMatchObject({ ok: true, text: "final" });
  const efforts = () =>
    http.mock.calls.map(
      ([{ body }]) =>
        (JSON.parse(body as string) as { reasoning?: object }).reasoning,
    );
  expect(efforts()).toEqual([{ effort: "low" }, undefined]);
  expect(await ai.generate(input)).toMatchObject({ ok: false });
  expect(efforts()).toHaveLength(4);
});

test("asks again with the same token when the account changes meanwhile", async () => {
  const http = vi.fn<Http>();
  const { ai, secrets } = connected(http, 600000, 0, "low");
  http
    .mockImplementationOnce(() => {
      const record = secrets.get(secretId)!;
      secrets.set(
        secretId,
        record
          .replace('"original"', '"second"')
          .replace("old-token", "second-token"),
      );
      return Promise.resolve(response({}, 400));
    })
    .mockResolvedValue({ status: 200, text: done });
  await ai.generate(input);
  expect(http.mock.calls.map(([{ headers }]) => headers)).toEqual([
    { Authorization: "Bearer old-token" },
    { Authorization: "Bearer old-token" },
  ]);
});

test("shares one refresh and saves it even after a waiting generation is cancelled", async () => {
  let finish!: (result: Awaited<ReturnType<Http>>) => void;
  const http = vi
    .fn<Http>()
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    )
    .mockResolvedValueOnce(
      response({
        models: [
          { slug: "visible", display_name: "Visible", visibility: "list" },
          { slug: "hidden", visibility: "hidden" },
        ],
      }),
    );
  const { ai, secrets } = connected(http);
  const generation = ai.generate(input);
  await vi.waitFor(() => expect(http).toHaveBeenCalledOnce());
  const listing = ai.models(connection);
  ai.cancel();
  expect(await generation).toMatchObject({ ok: false });
  finish(rotated);
  expect(await listing).toMatchObject([{ id: "visible" }]);
  expect(http).toHaveBeenCalledTimes(2);
  expect(http.mock.calls[1]?.[0].headers).toEqual({
    Authorization: "Bearer new-token",
  });
  expect(secrets.get(secretId)).toContain("new-refresh");
  expect(secrets.get(secretId)).toContain(planScope);
});

test.each([true, false])(
  "clears only a terminally rejected refresh (%s)",
  async (terminal) => {
    const http = vi
      .fn<Http>()
      .mockResolvedValue(
        terminal
          ? response(
              { error: "invalid_grant", error_description: "private" },
              400,
            )
          : response({ error: { message: "private" } }, 503),
      );
    const { ai, secrets } = connected(http);
    const reply = await ai.generate(input);
    expect(reply).toMatchObject({ ok: false });
    expect(JSON.stringify(reply)).not.toContain("private");
    expect(secrets.get(secretId)?.includes("old-refresh")).toBe(!terminal);
    expect(secrets.get(secretId)).toContain("client");
  },
);

test.each([90000, 20000])(
  "refreshes once after a 401 only for an older token (%sms)",
  async (obtainedAgo) => {
    const http = vi
      .fn<Http>()
      .mockResolvedValueOnce(response({ error: { message: "private" } }, 401))
      .mockResolvedValueOnce(rotated)
      .mockResolvedValueOnce({ status: 200, text: done });
    const { ai, secrets } = connected(http, 600000, obtainedAgo);
    const result = await ai.generate(input);
    if (obtainedAgo > 60000) {
      expect(result).toMatchObject({ ok: true, text: "final" });
      expect(http).toHaveBeenCalledTimes(3);
      expect(http.mock.calls[2]?.[0].headers).toEqual({
        Authorization: "Bearer new-token",
      });
    } else {
      expect(result).toMatchObject({
        ok: false,
        message: expect.stringMatching(/sign in/iu) as unknown,
      });
      expect(http).toHaveBeenCalledOnce();
      expect(ai.chatgpt.view().signedIn).toBe(false);
      expect(secrets.get(secretId)).toContain("learner@example.test");
    }
  },
);

test("asks for a new sign-in when a renewed token is refused too", async () => {
  const refused = response({ error: {} }, 401);
  const http = vi
    .fn<Http>()
    .mockResolvedValueOnce(refused)
    .mockResolvedValueOnce(rotated)
    .mockResolvedValueOnce(refused);
  const { ai } = connected(http, 600000);
  expect(await ai.generate(input)).toMatchObject({
    message: expect.stringMatching(/sign in/iu) as unknown,
  });
  expect(ai.chatgpt.view().signedIn).toBe(false);
});

test("signing out during refresh revokes the rotated token and clears only the session", async () => {
  let finish!: (result: Awaited<ReturnType<Http>>) => void;
  const http = vi
    .fn<Http>()
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    )
    .mockResolvedValueOnce(
      response({ revocation_endpoint: issuer + "/revoke" }),
    )
    .mockResolvedValueOnce(response({}));
  const { ai, secrets } = connected(http);
  const refresh = ai.chatgpt.acquire();
  await vi.waitFor(() => expect(http).toHaveBeenCalledOnce());
  const signingOut = ai.chatgpt.signOut();
  finish(rotated);
  await refresh;
  expect(await signingOut).toBe(true);
  expect(http.mock.calls[2]?.[0]).toMatchObject({
    url: issuer + "/revoke",
    body: expect.stringContaining("token=new-refresh") as unknown,
  });
  expect(secrets.get(secretId)).toContain("learner@example.test");
  expect(secrets.get(secretId)).not.toMatch(/new-refresh|session/u);
});

test("forgets the account when the service is removed", async () => {
  const http = vi.fn<Http>().mockResolvedValue(response({}, 503));
  const { ai, secrets } = connected(http);
  expect(await ai.chatgpt.signOut(true)).toBe(false);
  expect(secrets.get(secretId)).not.toMatch(/learner|old-|client/u);
  expect(await ai.chatgpt.signOut(true)).toBe(true);
});

test("does not send a refresh token to a foreign revocation endpoint", async () => {
  const http = vi
    .fn<Http>()
    .mockResolvedValue(
      response({ revocation_endpoint: "https://example.test/revoke" }),
    );
  const { ai, secrets } = connected(http);
  expect(await ai.chatgpt.signOut()).toBe(false);
  expect(http).toHaveBeenCalledOnce();
  expect(secrets.get(secretId)).not.toContain("old-refresh");
});

test("prefers SSE terminal output, falls back to deltas, and rejects incomplete or failed streams", () => {
  const delta = event("response.output_text.delta", { delta: "partial" });
  expect(readWireReply("chatgpt", delta + done, "")).toEqual({
    text: "final",
    truncated: false,
  });
  expect(
    readWireReply(
      "chatgpt",
      delta + event("response.completed", { response: { output: [] } }),
      "",
    ),
  ).toEqual({ text: "partial", truncated: false });
  expect(
    readWireReply(
      "chatgpt",
      delta +
        event("response.incomplete", {
          response: { incomplete_details: { reason: "max_output_tokens" } },
        }),
      "",
    ),
  ).toEqual({ text: "partial", truncated: true });
  expect(() => readWireReply("chatgpt", delta, "")).toThrow(/interrupted/u);
  expect(() =>
    readWireReply(
      "chatgpt",
      delta +
        event("response.incomplete", {
          response: { incomplete_details: { reason: "content_filter" } },
        }),
      "",
    ),
  ).toThrow(/refused/u);
  expect(() =>
    readWireReply(
      "chatgpt",
      event("response.failed", {
        response: {
          error: {
            code: "subscription_sharing_usage_limit_exceeded",
            message: "private",
          },
        },
      }),
      "",
    ),
  ).toThrow("Your ChatGPT plan usage limit was reached.");
});
