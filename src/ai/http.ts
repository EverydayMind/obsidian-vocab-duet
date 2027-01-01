import { requestUrl, type RequestUrlParam } from "obsidian";

export type Http = (request: Omit<RequestUrlParam, "throw">) => Promise<{
  status: number;
  text: string;
}>;

export const http: Http = async (request) => {
  const { status, text } = await requestUrl({ ...request, throw: false });
  return { status, text };
};

export function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function array(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

export function string(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export function json(text: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(text);
    // Gemini wraps its errors in a list.
    return object(Array.isArray(value) ? value[0] : value);
  } catch {
    return {};
  }
}

export function jsonRequest(
  url: string,
  headers: Record<string, string>,
  body: unknown,
) {
  return {
    url,
    headers,
    method: "POST",
    contentType: "application/json",
    body: JSON.stringify(body),
  };
}

export function errorDetail(value: unknown, key = ""): string {
  const detail = string(value) || string(object(value).message);
  return (key ? detail.replaceAll(key, "…") : detail)
    .replace(/\s+/gu, " ")
    .trim()
    .slice(0, 200);
}

export function successful(status: number): boolean {
  return status >= 200 && status < 300;
}
