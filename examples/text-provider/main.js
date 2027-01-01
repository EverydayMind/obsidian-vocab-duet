// The smallest plugin that offers text-generation-v1: no model, no build step.
// It answers every request with `reply` from its data.json. Replace answer()
// with a call of your own service; the rules around it stay as they are.
"use strict";
const { Modal, Plugin } = require("obsidian");

const SYMBOL = Symbol.for("obsidian-text-generation.v1");
const LIMITS = { promptChars: 200000, schemaChars: 50000, paths: 50, id: 100 };
const DEFAULTS = {
  modelName: "Canned answers",
  reply: "hello",
  finishReason: "stop",
  jsonSchema: false,
  delayMs: 0,
  /** Notes in these folders are never sent. */
  privateFolders: [],
};

module.exports = class ExampleTextProvider extends Plugin {
  async onload() {
    this.settings = { ...DEFAULTS, ...(await this.loadData()) };
    this.running = null;
    Object.defineProperty(this, SYMBOL, {
      value: Object.freeze({
        protocol: "obsidian-text-generation",
        protocolVersion: 1,
        describe: () => Promise.resolve(this.describe()),
        generateText: (request, signal) => this.generate(request, signal),
      }),
      configurable: true,
    });
  }

  onunload() {
    delete this[SYMBOL];
    this.running?.abort();
  }

  describe() {
    const { modelName, jsonSchema } = this.settings;
    return {
      available: true,
      modelName,
      location: "local",
      connectionFingerprint: `example-${modelName}`,
      capabilities: { jsonSchema },
    };
  }

  /** Each result has the id of the request, and nothing is ever thrown. */
  async generate(untrusted, signal) {
    const request = readRequest(untrusted, this.app);
    const fail = (code) => ({ ok: false, requestId: request.requestId, code });
    if (!request.valid) return fail("INVALID_REQUEST");
    if (this.running) return fail("BUSY");
    const changed = () =>
      this.describe().connectionFingerprint !== request.connectionFingerprint;
    const isPrivate = () =>
      request.sourcePaths.some((path) =>
        this.settings.privateFolders.some((dir) => path.startsWith(`${dir}/`)),
      );
    if (changed()) return fail("CONNECTION_CHANGED");
    if (isPrivate()) return fail("PRIVACY_BLOCKED");
    if (signal?.aborted) return fail("CANCELLED");

    const running = new AbortController();
    const abort = () => running.abort();
    signal?.addEventListener("abort", abort);
    this.running = running;
    try {
      const agreed = await new Consent(this.app, request, running.signal).ask();
      if (running.signal.aborted) return fail("CANCELLED");
      if (!agreed) return fail("DECLINED");
      if (changed()) return fail("CONNECTION_CHANGED");
      if (isPrivate()) return fail("PRIVACY_BLOCKED");
      const text = await this.answer(running.signal);
      if (running.signal.aborted) return fail("CANCELLED");
      return {
        ok: true,
        requestId: request.requestId,
        text,
        finishReason: this.settings.finishReason,
        modelName: this.settings.modelName,
      };
    } catch {
      return fail("FAILED");
    } finally {
      this.running = null;
      signal?.removeEventListener("abort", abort);
    }
  }

  /** Your service goes here. One call, and it has to stop on abort. */
  answer(signal) {
    return new Promise((resolve) => {
      const timer = window.setTimeout(
        () => resolve(this.settings.reply),
        this.settings.delayMs,
      );
      signal.addEventListener("abort", () => {
        window.clearTimeout(timer);
        resolve("");
      });
    });
  }
};

/** A copy of what the contract allows, read without running foreign getters. */
function readRequest(untrusted, app) {
  const own = (name) => {
    const found = Object.getOwnPropertyDescriptor(untrusted, name);
    if (found && !("value" in found)) throw new Error("accessor");
    return found?.value;
  };
  let requestId = "";
  try {
    const text = (name, max) => {
      const value = own(name);
      if (typeof value !== "string" || !value || value.length > max)
        throw new Error(name);
      return value;
    };
    requestId = text("requestId", LIMITS.id);
    const systemPrompt = own("systemPrompt") ?? "";
    const userPrompt = text("userPrompt", LIMITS.promptChars);
    if (typeof systemPrompt !== "string") throw new Error("systemPrompt");
    if (systemPrompt.length + userPrompt.length > LIMITS.promptChars)
      throw new Error("prompts");
    const sourcePaths = [...own("sourcePaths")];
    if (sourcePaths.length > LIMITS.paths) throw new Error("sourcePaths");
    for (const path of sourcePaths)
      if (!app.vault.getAbstractFileByPath(path)) throw new Error("path");
    const format = own("responseFormat")?.type ?? "text";
    if (format !== "text" && format !== "json_schema") throw new Error(format);
    return {
      valid: true,
      requestId,
      callerPluginId: text("callerPluginId", LIMITS.id),
      connectionFingerprint: text("connectionFingerprint", 500),
      systemPrompt,
      userPrompt,
      sourcePaths,
    };
  } catch {
    return { valid: false, requestId };
  }
}

class Consent extends Modal {
  constructor(app, request, signal) {
    super(app);
    this.request = request;
    this.signal = signal;
    this.agreed = false;
  }

  ask() {
    return new Promise((resolve) => {
      this.resolve = resolve;
      this.signal.addEventListener("abort", () => this.close());
      this.open();
    });
  }

  onOpen() {
    const { callerPluginId, systemPrompt, userPrompt } = this.request;
    this.titleEl.setText("Send this text?");
    this.contentEl.createEl("p", { text: `Asked by: ${callerPluginId}` });
    for (const text of [systemPrompt, userPrompt])
      if (text) this.contentEl.createEl("pre", { text });
    const buttons = this.contentEl.createDiv("modal-button-container");
    buttons.createEl("button", { text: "Send", cls: "mod-cta" }).onclick =
      () => {
        this.agreed = true;
        this.close();
      };
    buttons.createEl("button", { text: "Do not send" }).onclick = () =>
      this.close();
  }

  onClose() {
    this.contentEl.empty();
    this.resolve(this.agreed);
  }
}
