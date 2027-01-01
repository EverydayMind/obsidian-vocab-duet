// Checks that a provider of text-generation-v1 keeps the rules of README.md.
// No test framework is needed: every function returns what it found wrong.
import {
  TEXT_GENERATION_LIMITS,
  TEXT_GENERATION_V1,
  type TextGenerationErrorCode,
  type TextGenerationProviderV1,
  type TextGenerationRequest,
  type TextGenerationResult,
} from "./index";

const CODES: readonly TextGenerationErrorCode[] = [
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

/** The offer and the description. Nothing is sent. */
export async function checkOffer(plugin: object): Promise<string[]> {
  const property = Object.getOwnPropertyDescriptor(plugin, TEXT_GENERATION_V1);
  if (!property) return ["the plugin instance has no own property for it"];
  if (!("value" in property)) return ["the property is a getter"];
  const problems: string[] = [];
  const say = (good: boolean, problem: string) => {
    if (!good) problems.push(problem);
  };
  const provider = property.value as TextGenerationProviderV1;
  say(property.configurable === true, "the property cannot be deleted");
  say(Object.isFrozen(provider), "the provider object is not frozen");
  say(
    provider.protocol === "obsidian-text-generation",
    "protocol is not obsidian-text-generation",
  );
  say(provider.protocolVersion === 1, "protocolVersion is not 1");

  const seen = await provider.describe();
  say(typeof seen.available === "boolean", "available is not a boolean");
  say(typeof seen.modelName === "string", "modelName is not a string");
  say(
    ["local", "external", "unknown"].includes(seen.location),
    "location is not one of the three values",
  );
  say(
    typeof seen.capabilities?.jsonSchema === "boolean",
    "capabilities.jsonSchema is not a boolean",
  );
  say(
    typeof seen.connectionFingerprint === "string" &&
      (seen.connectionFingerprint !== "") === seen.available,
    "connectionFingerprint has to be there exactly when it is available",
  );
  say(
    !/:\/\/|sk-/.test(seen.connectionFingerprint),
    "connectionFingerprint shows an address or a key",
  );
  const again = await provider.describe();
  say(
    again.connectionFingerprint === seen.connectionFingerprint,
    "connectionFingerprint changes by itself",
  );
  return problems;
}

/**
 * Requests that a provider has to refuse before it asks the person or a
 * service. If one of them opens a dialog, that is a mistake of the provider.
 */
export async function checkRefusals(
  provider: TextGenerationProviderV1,
  callerPluginId: string,
): Promise<string[]> {
  const { available, connectionFingerprint } = await provider.describe();
  if (!available) return ["it is not available, so this needs a connection"];
  const good: TextGenerationRequest = {
    requestId: "conformance-refusal",
    callerPluginId,
    connectionFingerprint,
    userPrompt: "Say hello.",
    sourcePaths: [],
  };
  const { promptChars, requestIdChars, sourcePaths } = TEXT_GENERATION_LIMITS;
  const trap = {
    get userPrompt(): string {
      throw new Error("a getter was run");
    },
  };
  const bad: [string, unknown, TextGenerationErrorCode][] = [
    ["no request", undefined, "INVALID_REQUEST"],
    ["no requestId", { ...good, requestId: "" }, "INVALID_REQUEST"],
    [
      "a long requestId",
      { ...good, requestId: "x".repeat(requestIdChars + 1) },
      "INVALID_REQUEST",
    ],
    ["no caller", { ...good, callerPluginId: undefined }, "INVALID_REQUEST"],
    ["no prompt", { ...good, userPrompt: "" }, "INVALID_REQUEST"],
    [
      "a prompt over the limit",
      { ...good, userPrompt: "x".repeat(promptChars + 1) },
      "INVALID_REQUEST",
    ],
    ["no sourcePaths", { ...good, sourcePaths: undefined }, "INVALID_REQUEST"],
    [
      "too many sourcePaths",
      { ...good, sourcePaths: Array(sourcePaths + 1).fill("a.md") },
      "INVALID_REQUEST",
    ],
    [
      "a path outside the vault",
      { ...good, sourcePaths: ["../secret.md"] },
      "INVALID_REQUEST",
    ],
    [
      "a path that does not exist",
      { ...good, sourcePaths: ["conformance/there is no such note.md"] },
      "INVALID_REQUEST",
    ],
    [
      "an unknown format",
      { ...good, responseFormat: { type: "xml" } },
      "INVALID_REQUEST",
    ],
    [
      "a getter",
      Object.defineProperties({ ...good }, trapOf(trap)),
      "INVALID_REQUEST",
    ],
    [
      "an old connection",
      { ...good, connectionFingerprint: "not the one that was shown" },
      connectionFingerprint ? "CONNECTION_CHANGED" : "NOT_CONNECTED",
    ],
  ];
  const problems: string[] = [];
  for (const [name, request, code] of bad) {
    const result = await settle(provider, request as TextGenerationRequest);
    if (typeof result === "string") problems.push(`${name}: ${result}`);
    else if (result.ok) problems.push(`${name}: it was answered`);
    else if (result.code !== code)
      problems.push(`${name}: ${result.code} instead of ${code}`);
  }

  const aborted = new AbortController();
  aborted.abort();
  const result = await settle(provider, good, aborted.signal);
  if (typeof result === "string") problems.push(`aborted: ${result}`);
  else if (result.ok) problems.push("aborted: it was answered");
  else if (result.code !== "CANCELLED" && result.code !== "NOT_CONNECTED")
    problems.push(`aborted: ${result.code} instead of CANCELLED`);
  return problems;
}

/**
 * Two requests at once: one real answer and one BUSY. The person has to agree
 * in the provider, and the service may charge for the request.
 */
export async function checkAnswer(
  provider: TextGenerationProviderV1,
  callerPluginId: string,
): Promise<string[]> {
  const { connectionFingerprint } = await provider.describe();
  const request = (requestId: string): TextGenerationRequest => ({
    requestId,
    callerPluginId,
    connectionFingerprint,
    userPrompt: "Answer with the single word: hello",
    sourcePaths: [],
    maxOutputTokens: 200,
  });
  const problems: string[] = [];
  const first = settle(provider, request("conformance-1"));
  const second = await settle(provider, request("conformance-2"));
  if (typeof second === "string") problems.push(`second request: ${second}`);
  else if (second.ok || second.code !== "BUSY")
    problems.push("a second request at the same time did not get BUSY");
  else if (second.requestId !== "conformance-2")
    problems.push("the second result has another requestId");

  const answer = await first;
  if (typeof answer === "string") return [...problems, `request: ${answer}`];
  if (answer.requestId !== "conformance-1")
    problems.push("the result has another requestId");
  if (!answer.ok) return [...problems, `no answer: ${answer.code}`];
  if (typeof answer.text !== "string") problems.push("text is not a string");
  if (!["stop", "length", "other"].includes(answer.finishReason))
    problems.push("finishReason is not one of the three values");
  return problems;
}

/** The result, or what was wrong with the way it came. */
async function settle(
  provider: TextGenerationProviderV1,
  request: TextGenerationRequest,
  signal?: AbortSignal,
): Promise<TextGenerationResult | string> {
  try {
    const result = await provider.generateText(request, signal);
    if (!result.ok && !CODES.includes(result.code))
      return `unknown code ${String(result.code)}`;
    return result;
  } catch (error) {
    return `it threw or rejected (${String(error)})`;
  }
}

function trapOf(source: object): PropertyDescriptorMap {
  return Object.getOwnPropertyDescriptors(source);
}
