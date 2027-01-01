import { AiError } from "../formats";
import { array, json, object, string, successful, type Http } from "../http";

export const secretId = "vocab-duet-chatgpt";
export const planScope = "chatgpt.tokens.use.direct";
const issuer = "https://auth.openai.com";
const resource = "https://api.openai.com/v1";
const dynamicClient = "dynamic_agent_client";
const tokenUrl = issuer + "/api/accounts/oauth/token";

function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/gu, "-")
    .replace(/\//gu, "_")
    .replace(/=+$/u, "");
}

export function random(): string {
  return base64url(crypto.getRandomValues(new Uint8Array(32)));
}

export async function authorization(
  callback: { url: string; state: string },
  hostId: string,
  account: { clientId?: string; email?: string } = {},
  consent = false,
) {
  const { clientId, email } = account;
  const verifier = random();
  const nonce = random();
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(verifier),
  );
  const params = new URLSearchParams({
    client_id: clientId ?? dynamicClient,
    ext_agent_host_id: hostId,
    response_type: "code",
    redirect_uri: callback.url,
    scope: `openid profile email offline_access resource.invoke ${planScope}`,
    resource,
    state: callback.state,
    nonce,
    code_challenge_method: "S256",
    code_challenge: base64url(new Uint8Array(digest)),
  });
  if (!clientId) params.set("agent_name_hint", "Vocab Duet");
  if (email) params.set("login_hint", email);
  if (consent) params.set("prompt", "consent");
  return { url: `${issuer}/api/accounts/authorize?${params}`, verifier, nonce };
}

export function callbackClient(
  params: URLSearchParams,
  expected?: string,
): string | undefined {
  const ids = params.getAll("client_id");
  const id = ids[0] ?? expected;
  if (
    ids.length > 1 ||
    !id?.trim() ||
    id === dynamicClient ||
    (expected && expected !== id)
  )
    return;
  return id;
}

function form(url: string, fields: Record<string, string>) {
  return {
    url,
    method: "POST",
    contentType: "application/x-www-form-urlencoded",
    body: new URLSearchParams(fields).toString(),
  };
}

const ended = new Set([
  "invalid_client",
  "invalid_grant",
  "invalid_refresh_token",
  "token_expired",
  "refresh_token_expired",
  "refresh_token_invalidated",
  "refresh_token_reused",
]);

export class SessionEnded extends AiError {
  constructor() {
    super("signInNeeded");
  }
}

export async function tokens(http: Http, fields: Record<string, string>) {
  const refresh = fields.grant_type === "refresh_token";
  const failure = new AiError(refresh ? "planTemporary" : "signInFailed");
  const response = await http(form(tokenUrl, { ...fields, resource })).catch(
    () => {
      throw failure;
    },
  );
  const value = json(response.text);
  if (response.status !== 200) {
    const code =
      typeof value.error === "string"
        ? value.error
        : string(object(value.error).code);
    if (
      refresh &&
      response.status >= 400 &&
      response.status < 500 &&
      ended.has(code)
    )
      throw new SessionEnded();
    throw failure;
  }
  const { access_token, expires_in, refresh_token, scope, id_token } = value;
  if (
    typeof access_token !== "string" ||
    !access_token ||
    typeof expires_in !== "number" ||
    expires_in <= 0 ||
    !Number.isFinite(expires_in * 1000) ||
    (!refresh && !string(id_token)) ||
    (refresh && !string(refresh_token)) ||
    (scope !== undefined && typeof scope !== "string")
  )
    throw failure;
  const obtainedAt = Date.now();
  return {
    idToken: string(id_token),
    accessToken: access_token,
    refreshToken: string(refresh_token) || undefined,
    obtainedAt,
    expiresAt: obtainedAt + expires_in * 1000,
    scopes: scope?.split(/\s+/u).filter(Boolean),
  };
}

export async function revoke(
  http: Http,
  clientId: string,
  refreshToken?: string,
): Promise<boolean> {
  if (!refreshToken) return false;
  try {
    const discovery = await http({
      url: issuer + "/.well-known/openid-configuration",
    });
    if (discovery.status !== 200) return false;
    const url = new URL(string(json(discovery.text).revocation_endpoint));
    if (url.origin !== issuer || url.username || url.password || url.hash)
      return false;
    const response = await http(
      form(url.href, {
        client_id: clientId,
        token: refreshToken,
        token_type_hint: "refresh_token",
      }),
    );
    return successful(response.status);
  } catch {
    return false;
  }
}

function decode(segment: string): Uint8Array<ArrayBuffer> {
  if (!/^[A-Za-z0-9_-]+$/u.test(segment)) throw new AiError("signInFailed");
  return Uint8Array.from(
    atob(segment.replace(/-/gu, "+").replace(/_/gu, "/")),
    (char) => char.charCodeAt(0),
  );
}

export async function verifyIdToken(
  http: Http,
  token: string,
  clientId: string,
  nonce: string,
  signal?: AbortSignal,
) {
  try {
    const segments = token.split(".");
    if (segments.length !== 3) throw new AiError("signInFailed");
    const [header, payload, signature] = segments as [string, string, string];
    const decoder = new TextDecoder("utf-8", { fatal: true });
    const { alg, kid, crit } = json(decoder.decode(decode(header)));
    const {
      iss,
      aud,
      azp,
      exp,
      nonce: received,
      sub,
      email,
    } = json(decoder.decode(decode(payload)));
    const audiences = typeof aud === "string" ? [aud] : array(aud);
    if (
      alg !== "RS256" ||
      !string(kid) ||
      crit !== undefined ||
      iss !== issuer ||
      !string(sub) ||
      received !== nonce ||
      !audiences.includes(clientId) ||
      audiences.some((audience) => typeof audience !== "string") ||
      ((azp !== undefined || audiences.length > 1) && azp !== clientId) ||
      typeof exp !== "number" ||
      !Number.isFinite(exp) ||
      exp <= Date.now() / 1000 - 300
    )
      throw new AiError("signInFailed");
    signal?.throwIfAborted();
    const response = await http({ url: issuer + "/.well-known/jwks.json" });
    const keys = array(json(response.text).keys)
      .map(object)
      .filter((key) => key.kid === kid);
    const jwk = keys[0];
    if (
      response.status !== 200 ||
      keys.length !== 1 ||
      !jwk ||
      jwk.kty !== "RSA" ||
      !string(jwk.n) ||
      !string(jwk.e) ||
      (jwk.alg !== undefined && jwk.alg !== "RS256") ||
      (jwk.use !== undefined && jwk.use !== "sig")
    )
      throw new AiError("signInFailed");
    const algorithm = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
    const key = await crypto.subtle.importKey(
      "jwk",
      jwk as JsonWebKey,
      algorithm,
      false,
      ["verify"],
    );
    const valid = await crypto.subtle.verify(
      algorithm,
      key,
      decode(signature),
      new TextEncoder().encode(`${header}.${payload}`),
    );
    if (!valid) throw new AiError("signInFailed");
    return { subject: string(sub), email: string(email) || undefined };
  } catch {
    throw new AiError("signInFailed");
  }
}
