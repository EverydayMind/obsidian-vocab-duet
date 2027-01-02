import type { App } from "obsidian";
import { Ai } from "../src/ai";
import type { Http } from "../src/ai/http";
import type { Connection, Effort } from "../src/ai/services";
import type { DialogueRequest } from "../src/core/prompt";

const schema = { type: "object", additionalProperties: false };
export const input = {
  systemPrompt: "System",
  userPrompt: "User",
  schema,
  schemaName: "vocab_dialogues",
  asked: 3,
} satisfies DialogueRequest;
export const local: Connection = {
  id: "server-1",
  kind: "server",
  address: "http://localhost:8000/v1",
};

export function fixture(
  http: Http,
  connections: Connection[] = [local],
  effort?: Effort,
) {
  const secrets = new Map<string, string>();
  const storage = new Map<string, unknown>();
  const app = {
    secretStorage: {
      getSecret: (id: string) => secrets.get(id) ?? null,
      setSecret: (id: string, value: string) => secrets.set(id, value),
    },
    loadLocalStorage: (id: string) => storage.get(id),
    saveLocalStorage: (id: string, value: unknown) => storage.set(id, value),
  } as unknown as App;
  return {
    ai: new Ai(
      app,
      http,
      () => connections,
      () => {},
      () => effort,
    ),
    app,
    secrets,
    storage,
  };
}
