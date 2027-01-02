import { Platform } from "obsidian";
import { isKorean, t } from "../i18n";
import { array, object, string } from "./http";

export const services = {
  chatgpt: {
    name: "ChatGPT",
    address: "https://api.openai.com/v1",
    format: "responses",
    keyPage: "",
  },
  openrouter: {
    name: "OpenRouter",
    address: "https://openrouter.ai/api/v1",
    format: "chat",
    keyPage: "https://openrouter.ai/settings/keys",
  },
  openai: {
    name: "OpenAI",
    address: "https://api.openai.com/v1",
    format: "responses",
    keyPage: "https://platform.openai.com/api-keys",
  },
  anthropic: {
    name: "Anthropic (Claude)",
    address: "https://api.anthropic.com/v1",
    format: "messages",
    keyPage: "https://platform.claude.com/settings/keys",
  },
  gemini: {
    name: "Google Gemini",
    address: "https://generativelanguage.googleapis.com/v1beta/openai",
    format: "chat",
    keyPage: "https://aistudio.google.com/app/apikey",
  },
  ollama: {
    name: "Ollama",
    address: "http://localhost:11434/v1",
    format: "chat",
    keyPage: "",
  },
  lmstudio: {
    name: "LM Studio",
    address: "http://localhost:1234/v1",
    format: "chat",
    keyPage: "",
  },
  server: { name: "", address: "", format: "chat", keyPage: "" },
} as const;

export type Kind = keyof typeof services;

export interface Connection {
  id: string;
  kind: Kind;
  name?: string;
  address?: string;
  secret?: string;
}

export interface Model {
  connection: string;
  id: string;
  name: string;
  /** Whether it really reasons unasked. Only OpenRouter tells. */
  reasons?: boolean;
}

export const efforts = ["low", "medium", "high"] as const;
export type Effort = (typeof efforts)[number];

export const kinds = Object.keys(services) as Kind[];
export const planUsage = "https://chatgpt.com/settings/usage";

export function addressOf(connection: Connection): string {
  return connection.address ?? services[connection.kind].address;
}

export function serviceName(kind: Kind): string {
  if (kind === "chatgpt") return t("chatgptPlan");
  if (kind === "server") return t("compatibleServer");
  return services[kind].name;
}

export function connectionName(connection: Connection): string {
  return connection.name || serviceName(connection.kind);
}

export function normalizeAddress(input: string): string | undefined {
  const text = input.trim();
  if (!/^https?:\/\/[^/\\\s]+/iu.test(text) || /[?#\\\s\p{Cc}]/u.test(text))
    return;
  if (text.split("/")[2]?.includes("@")) return;
  try {
    const url = new URL(text);
    if (url.username || url.password) return;
    return url.href
      .replace(/\/+$/u, "")
      .replace(/\/chat\/completions$/u, "")
      .replace(/\/+$/u, "");
  } catch {
    return;
  }
}

/** Ollama and LM Studio answer under /v1, which is easy to forget. */
export function serviceAddress(kind: Kind, input: string): string | undefined {
  const address = normalizeAddress(input);
  return address && kind !== "server" && new URL(address).pathname === "/"
    ? address + "/v1"
    : address;
}

export function unencrypted(connection: Connection): boolean {
  const address = addressOf(connection);
  return address.startsWith("http:") && !loopback(address);
}

export function loopback(address: string): boolean {
  if (!address) return false;
  const host = new URL(address).hostname;
  return (
    host === "localhost" ||
    host === "localhost." ||
    host === "[::1]" ||
    (host.startsWith("127.") && /^127\.(\d+\.){2}\d+$/u.test(host))
  );
}

export function destination(connection: Connection): string {
  const address = addressOf(connection);
  if (!address) return "";
  const host = new URL(address).host;
  return isKorean()
    ? `요청을 받는 곳: ${loopback(address) ? "이 컴퓨터의 " : ""}${host}`
    : `Requests go to ${host}${loopback(address) ? " on this computer" : ""}.`;
}

export function editableAddress(kind: Kind): boolean {
  return kind === "server" || kind === "ollama" || kind === "lmstudio";
}

export function optionalKey(kind: Kind): boolean {
  return kind === "server" || kind === "lmstudio";
}

export function addressProblem(connection: Connection) {
  const address = addressOf(connection);
  if (!address) return "invalidAddress";
  if (!Platform.isDesktop && loopback(address)) return "computerAddress";
  return undefined;
}

export function readConnections(value: unknown): Connection[] {
  const connections = new Map<string, Connection>();
  for (const entry of array(value)) {
    const raw = object(entry);
    const kind = kinds.find((kind) => kind === raw.kind);
    if (!kind) continue;
    const id = kind === "server" ? string(raw.id) : kind;
    if (kind === "server" && !/^server-[1-9]\d*$/u.test(id)) continue;
    if (connections.has(id)) continue;
    const connection: Connection = { id, kind };
    if (kind === "server")
      connection.name = string(raw.name).trim() || undefined;
    if (editableAddress(kind) && typeof raw.address === "string")
      connection.address = serviceAddress(kind, raw.address) ?? "";
    if (services[kind].keyPage || optionalKey(kind)) {
      const secret = string(raw.secret);
      if (/^[a-z0-9-]+$/u.test(secret) && secret !== "vocab-duet-chatgpt")
        connection.secret = secret;
    }
    connections.set(id, connection);
  }
  return [...connections.values()];
}

export function readModel(value: unknown): Model | undefined {
  const { connection, id, name, reasons } = object(value);
  if (
    typeof connection === "string" &&
    typeof id === "string" &&
    id &&
    typeof name === "string"
  )
    return {
      connection,
      id,
      name,
      ...(typeof reasons === "boolean" ? { reasons } : {}),
    };
}

export function sameModel(first: Model, second: Model): boolean {
  return first.connection === second.connection && first.id === second.id;
}

export function headersFor(
  connection: Connection,
  key: string,
): Record<string, string> {
  if (connection.kind === "anthropic")
    return { "x-api-key": key, "anthropic-version": "2023-06-01" };
  return key ? { Authorization: `Bearer ${key}` } : {};
}
