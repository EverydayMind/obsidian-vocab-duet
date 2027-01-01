import { Platform, type App } from "obsidian";
import type { DialogueRequest } from "../core/prompt";
import { t, type Message } from "../i18n";
import { ChatGpt } from "./chatgpt";
import { secretId } from "./chatgpt/oauth";
import {
  AiError,
  httpError,
  readWireReply,
  wireRequest,
  type Reply,
} from "./formats";
import { jsonRequest, successful, type Http } from "./http";
import { listModels, ModelCache } from "./models";
import {
  addressOf,
  addressProblem,
  connectionName,
  headersFor,
  loopback,
  readModel,
  sameModel,
  services,
  type Connection,
  type Model,
} from "./services";

const modelKey = "vocab-duet-model";
const recentKey = "vocab-duet-recent-models";

export type Result = ({ ok: true } & Reply) | { ok: false; message: string };

export class Ai {
  readonly chatgpt: ChatGpt;
  private active?: AbortController;
  private cache = new ModelCache();

  constructor(
    private app: App,
    private http: Http,
    readonly connections: () => readonly Connection[],
    private changed: () => void,
  ) {
    this.chatgpt = new ChatGpt(app.secretStorage, http, () =>
      this.update("chatgpt"),
    );
  }

  get model(): Model | undefined {
    return readModel(this.app.loadLocalStorage(modelKey));
  }

  get recent(): Model[] {
    const value: unknown = this.app.loadLocalStorage(recentKey);
    if (!Array.isArray(value)) return [];
    return (value as unknown[])
      .map(readModel)
      .filter((model): model is Model => !!model)
      .slice(0, 5);
  }

  label(): string {
    const selection = this.selection();
    return selection
      ? `${selection.model.name} · ${connectionName(selection.connection)}`
      : t("chooseModel");
  }

  select(model: Model): void {
    this.app.saveLocalStorage(modelKey, model);
    this.remember(model);
    this.changed();
  }

  private remember(model: Model): void {
    const recent = this.recent.filter((other) => !sameModel(model, other));
    this.app.saveLocalStorage(recentKey, [model, ...recent].slice(0, 5));
  }

  selection() {
    const model = this.model;
    if (!model) return;
    const connection = this.connections().find(
      ({ id }) => id === model.connection,
    );
    if (connection) return { connection, model };
  }

  update(id: string): void {
    this.cache.clear(id);
    if (!this.connections().some((connection) => connection.id === id)) {
      if (this.model?.connection === id)
        this.app.saveLocalStorage(modelKey, null);
      this.app.saveLocalStorage(
        recentKey,
        this.recent.filter((model) => model.connection !== id),
      );
    }
    this.changed();
  }

  private key(connection: Connection): string {
    if (!connection.secret || connection.secret === secretId) return "";
    try {
      return this.app.secretStorage.getSecret(connection.secret)?.trim() ?? "";
    } catch {
      return "";
    }
  }

  problem(
    connection: Connection,
    key = this.key(connection),
  ): Message | undefined {
    if (connection.kind === "chatgpt") {
      if (!Platform.isDesktop) return "desktopOnly";
      const view = this.chatgpt.view();
      if (!view.signedIn) return "signInNeeded";
      if (!view.allowed) return "planPermission";
      return;
    }
    return (
      addressProblem(connection) ??
      ((services[connection.kind].keyPage || connection.secret) && !key
        ? connection.secret
          ? "missingKey"
          : "chooseKey"
        : undefined)
    );
  }

  private async send(connection: Connection, request: Parameters<Http>[0]) {
    try {
      return await this.http(request);
    } catch {
      if (connection.kind === "chatgpt") throw new AiError("planTemporary");
      const address = addressOf(connection);
      const host = new URL(address).host;
      throw new AiError(
        "cannotReach",
        host + (loopback(address) ? `. ${t("checkLocalServer")}` : "."),
      );
    }
  }

  async models(connection: Connection) {
    const key = this.key(connection);
    const problem = this.problem(connection, key);
    if (problem) {
      this.cache.clear(connection.id);
      throw new AiError(problem);
    }
    const http: Http = (request) => this.send(connection, request);
    const authorized: Http =
      connection.kind === "chatgpt"
        ? (request) =>
            this.chatgpt.request((token) =>
              http({ ...request, headers: headersFor(connection, token) }),
            )
        : http;
    return this.cache.load(connection.id, key, () =>
      listModels(authorized, connection, key),
    );
  }

  cancel(): void {
    this.active?.abort();
  }

  dispose(): void {
    this.cancel();
    this.chatgpt.dispose();
  }

  async generate(input: DialogueRequest): Promise<Result> {
    if (this.active) return { ok: false, message: t("busy") };
    const selection = this.selection();
    if (!selection) return { ok: false, message: t("chooseModel") };
    const { model } = selection;
    const connection = { ...selection.connection };
    const key = this.key(connection);
    const problem = this.problem(connection, key);
    if (problem) return { ok: false, message: t(problem) };

    const controller = new AbortController();
    this.active = controller;
    const { signal } = controller;
    const cancelled = { ok: false as const, message: t("cancelled") };
    const wait = new Promise<Result>((resolve) =>
      signal.addEventListener("abort", () => resolve(cancelled), {
        once: true,
      }),
    );
    try {
      this.remember(model);
      const reply = await Promise.race([
        this.make(connection, model, key, input, signal),
        wait,
      ]);
      return signal.aborted ? cancelled : reply;
    } catch (error) {
      return signal.aborted
        ? cancelled
        : {
            ok: false,
            message:
              error instanceof AiError ? error.message : t("generationFailed"),
          };
    } finally {
      this.active = undefined;
    }
  }

  private async make(
    connection: Connection,
    model: Model,
    key: string,
    input: DialogueRequest,
    signal: AbortSignal,
  ): Promise<Result> {
    const { kind } = connection;
    const send = (token: string, structured = true) => {
      const { path, body } = wireRequest(kind, model.id, input, structured);
      return this.send(
        connection,
        jsonRequest(
          addressOf(connection) + path,
          headersFor(connection, token),
          body,
        ),
      );
    };
    let response =
      kind === "chatgpt"
        ? await this.chatgpt.request(send, signal)
        : await send(key);
    signal.throwIfAborted();
    if (
      kind !== "chatgpt" &&
      (response.status === 400 || response.status === 422)
    )
      response = await send(key, false);
    signal.throwIfAborted();
    if (!successful(response.status))
      throw httpError(kind, response.status, response.text, key);
    return { ok: true, ...readWireReply(kind, response.text, key) };
  }
}
