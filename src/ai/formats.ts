import { schemaInstruction, type DialogueRequest } from "../core/prompt";
import { t, type Message } from "../i18n";
import { array, errorDetail, json, object, string } from "./http";
import { services, type Effort, type Kind } from "./services";

export class AiError extends Error {
  constructor(key: Message, detail = "") {
    super([t(key), detail].filter(Boolean).join(" "));
  }
}

export function wireRequest(
  kind: Kind,
  model: string,
  input: DialogueRequest,
  structured = true,
  effort?: Effort,
) {
  const { userPrompt, schema, schemaName } = input;
  const system = input.systemPrompt + "\n\n" + schemaInstruction(schema);
  const user = { role: "user", content: userPrompt };
  switch (services[kind].format) {
    case "responses":
      return {
        path: "/responses",
        body: {
          model,
          instructions: system,
          input: [
            {
              role: "user",
              content: [{ type: "input_text", text: userPrompt }],
            },
          ],
          store: false,
          stream: true,
          ...(effort ? { reasoning: { effort } } : {}),
          // The ChatGPT plan is not documented to take a schema.
          ...(structured && kind !== "chatgpt"
            ? {
                text: {
                  format: {
                    type: "json_schema",
                    name: schemaName,
                    strict: true,
                    schema,
                  },
                },
              }
            : {}),
        },
      };
    case "messages":
      return {
        path: "/messages",
        body: {
          model,
          system,
          messages: [user],
          max_tokens: 16000,
          ...(structured || effort
            ? {
                output_config: {
                  ...(effort ? { effort } : {}),
                  ...(structured
                    ? { format: { type: "json_schema", schema } }
                    : {}),
                },
              }
            : {}),
        },
      };
    case "chat":
      return {
        path: "/chat/completions",
        body: {
          model,
          messages: [{ role: "system", content: system }, user],
          ...(kind === "openrouter" ? { max_tokens: 16000 } : {}),
          ...(!effort
            ? {}
            : kind === "openrouter"
              ? { reasoning: { effort } }
              : { reasoning_effort: effort }),
          ...(structured
            ? {
                response_format: {
                  type: "json_schema",
                  json_schema: { name: schemaName, strict: true, schema },
                },
              }
            : {}),
        },
      };
  }
}

const chatgptCodes = new Map<unknown, Message>([
  ["subscription_sharing_usage_limit_exceeded", "planLimit"],
  ["subscription_sharing_usage_unavailable", "planTemporary"],
  ["subscription_sharing_user_unavailable", "planTemporary"],
  ["rate_limit_exceeded", "planTemporary"],
  ["server_error", "planTemporary"],
  ["internal_error", "planTemporary"],
  ["context_length_exceeded", "planUnsupported"],
  ["subscription_sharing_unsupported_capability", "planUnsupported"],
  ["subscription_sharing_route_not_supported", "planUnsupported"],
  ["subscription_sharing_user_not_eligible", "planAccount"],
  ["subscription_sharing_invalid_user", "signInNeeded"],
  ["chatpass_v2_scope_not_authorized", "planPermission"],
  ["chatpass_v2_invalid_authorization_context", "signInNeeded"],
]);

function planError(code: unknown, status = 0): AiError {
  if (status === 401) return new AiError("signInNeeded");
  const fallback =
    status === 429 || status >= 500
      ? "planTemporary"
      : [400, 404, 422].includes(status)
        ? "planUnsupported"
        : "serviceRejected";
  return new AiError(chatgptCodes.get(code) ?? fallback);
}

export function httpError(
  kind: Kind,
  status: number,
  body: string,
  key: string,
): AiError {
  const error = json(body).error;
  if (kind === "chatgpt") return planError(object(error).code, status);
  const message =
    status === 401 || status === 403
      ? "keyRejected"
      : status === 402
        ? "credit"
        : status === 404
          ? "notFound"
          : status === 429
            ? "rateLimit"
            : status >= 500
              ? "serviceDown"
              : "serviceRejected";
  return new AiError(message, errorDetail(error, key));
}

export interface Reply {
  text: string;
  truncated: boolean;
}

function parts(value: unknown, type: string): string {
  return array(value)
    .map(object)
    .filter((part) => part.type === type)
    .map((part) => string(part.text))
    .join("");
}

function responses(text: string, kind: Kind, key: string): Reply {
  const failure = (error: unknown) =>
    kind === "chatgpt"
      ? planError(object(error).code)
      : new AiError("serviceRejected", errorDetail(error, key));
  let delta = "";
  let refused = false;
  for (const event of text.split(/\r?\n\r?\n/u)) {
    const data = event
      .split(/\r?\n/u)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).replace(/^ /u, ""))
      .join("\n");
    if (!data || data === "[DONE]") continue;
    const value = json(data);
    if (typeof value.type !== "string") throw new AiError("interrupted");
    const response = object(value.response);
    switch (value.type) {
      case "response.failed":
      case "error":
        throw failure(response.error ?? value.error ?? value);
      case "response.refusal.delta":
      case "response.refusal.done":
        refused = true;
        break;
      case "response.output_text.delta":
        delta += string(value.delta);
        break;
      case "response.completed":
      case "response.incomplete": {
        if (!value.response) throw new AiError("interrupted");
        if (response.error) throw failure(response.error);
        const truncated = value.type === "response.incomplete";
        const content = array(response.output)
          .map(object)
          .flatMap((item) => array(item.content));
        if (
          refused ||
          content.map(object).some((part) => part.type === "refusal") ||
          (truncated &&
            object(response.incomplete_details).reason !== "max_output_tokens")
        )
          throw new AiError("refused");
        return { text: parts(content, "output_text") || delta, truncated };
      }
    }
  }
  throw new AiError("interrupted");
}

export function readWireReply(kind: Kind, body: string, key: string): Reply {
  if (services[kind].format === "responses") return responses(body, kind, key);
  const value = json(body);
  if (value.error)
    throw new AiError("serviceRejected", errorDetail(value.error, key));
  if (kind === "anthropic") {
    const reason = value.stop_reason;
    if (reason === "refusal") throw new AiError("refused");
    return {
      text: parts(value.content, "text"),
      truncated: reason === "max_tokens",
    };
  }
  const choice = object(array(value.choices)[0]);
  const reason = choice.finish_reason;
  if (!choice.message || reason === "error") throw new AiError("interrupted");
  const message = object(choice.message);
  if (reason === "content_filter" || message.refusal)
    throw new AiError("refused");
  return {
    text:
      typeof message.content === "string"
        ? message.content
        : parts(message.content, "text"),
    truncated: reason === "length",
  };
}
