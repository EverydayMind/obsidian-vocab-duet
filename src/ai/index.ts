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
  editableAddress,
  headersFor,
  loopback,
  readModel,
  sameModel,
  services,
  type Connection,
  type Effort,
  type Model,
} from "./services";

const modelKey = "vocab-duet-model";
const recentKey = "vocab-duet-recent-models";
/** These hardly reason unless asked to, and their services do not say so. */
const quiet = /^gpt-5\.[1-4](?:-|$)|^gemma|flash-lite/u;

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
    private chosenEffort: () => Effort | undefined,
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

  /**
   * Nothing for a model that may not reason: asking for little reasoning
   * would turn it on. A server of one's own does not tell.
   */
  private async effort(
    connection: Connection,
    model: Model,
    key: string,
    signal: AbortSignal,
  ): Promise<Effort | undefined> {
    const { kind } = connection;
    if (!this.chosenEffort() || editableAddress(kind)) return;
    let reasons = kind === "openrouter" ? model.reasons : !quiet.test(model.id);
    if (reasons === undefined) {
      // Chosen in an older version or typed by hand.
      reasons = await this.lookUp(connection, model);
      signal.throwIfAborted();
      const now = this.selection();
      if (
        !now ||
        !sameModel(now.model, model) ||
        this.key(now.connection) !== key
      )
        throw new AiError("cancelled");
      if (reasons !== undefined) {
        const known = { ...model, reasons };
        this.app.saveLocalStorage(modelKey, known);
        this.remember(known);
      }
    }
    return reasons ? this.chosenEffort() : undefined;
  }

  /** The dialogues do not wait long for a list that does not come. */
  private async lookUp(
    connection: Connection,
    model: Model,
  ): Promise<boolean | undefined> {
    let timer = 0;
    const late = new Promise<[]>((resolve) => {
      timer = window.setTimeout(() => resolve([]), 3000);
    });
    const list = this.models(connection).catch(() => []);
    const models = await Promise.race([list, late]);
    window.clearTimeout(timer);
    return models.find((other) => sameModel(other, model))?.reasons;
  }

  private async make(
    connection: Connection,
    model: Model,
    key: string,
    input: DialogueRequest,
    signal: AbortSignal,
  ): Promise<Result> {
    const { kind } = connection;
    let effort = await this.effort(connection, model, key, signal);
    signal.throwIfAborted();
    let structured = kind !== "chatgpt";
    const send = (token: string) => {
      const { path, body } = wireRequest(
        kind,
        model.id,
        input,
        structured,
        effort,
      );
      return this.send(
        connection,
        jsonRequest(
          addressOf(connection) + path,
          headersFor(connection, token),
          body,
        ),
      );
    };
    // All with one token, so that no other account gets the request.
    const ask = async (token: string) => {
      let response = await send(token);
      // Not every model takes an effort or a schema. The error may say which.
      while (
        (effort || structured) &&
        (response.status === 400 || response.status === 422)
      ) {
        signal.throwIfAborted();
        if (
          effort &&
          (!structured || /effort|reason|think/iu.test(response.text))
        )
          effort = undefined;
        else structured = false;
        response = await send(token);
      }
      return response;
    };
    const response = await (kind === "chatgpt"
      ? this.chatgpt.request(ask, signal)
      : ask(key));
    signal.throwIfAborted();
    if (!successful(response.status))
      throw httpError(kind, response.status, response.text, key);
    return { ok: true, ...readWireReply(kind, response.text, key) };
  }
}
