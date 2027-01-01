import type { App, TAbstractFile, TFile } from "obsidian";
import {
  TEXT_GENERATION_LIMITS,
  type TextGenerationDescription,
  type TextGenerationErrorCode,
  type TextGenerationProviderV1,
  type TextGenerationRequest,
  type TextGenerationResult,
} from "../contracts/text-generation-v1";
import { schemaInstruction, type DialogueRequest } from "./core/prompt";
import { t } from "./i18n";
import { choose, textOffers, type Offer } from "./plugins";

export interface Connection {
  offer: Offer<TextGenerationProviderV1>;
  description: TextGenerationDescription;
}

export async function describe(
  offer: Offer<TextGenerationProviderV1>,
): Promise<TextGenerationDescription | undefined> {
  let timer = 0;
  try {
    const description = await Promise.race([
      offer.provider.describe(),
      new Promise<undefined>((resolve) => {
        timer = window.setTimeout(resolve, 5000);
      }),
    ]);
    if (
      description &&
      typeof description.available === "boolean" &&
      typeof description.modelName === "string" &&
      ["local", "external", "unknown"].includes(description.location) &&
      typeof description.connectionFingerprint === "string" &&
      (!description.available || description.connectionFingerprint) &&
      typeof description.capabilities?.jsonSchema === "boolean"
    ) {
      // A copy: what the panel shows is what the request is made for.
      const { available, modelName, location, connectionFingerprint } =
        description;
      const { jsonSchema } = description.capabilities;
      const reason =
        typeof description.reason === "string" ? description.reason : undefined;
      return {
        available,
        reason,
        modelName,
        location,
        connectionFingerprint,
        capabilities: { jsonSchema },
      };
    }
  } catch {
    return undefined;
  } finally {
    if (timer) window.clearTimeout(timer);
  }
}

export function sourceFiles(
  selection: TFile | undefined,
  known: readonly TFile[],
): TFile[] {
  return [...new Set(selection ? [selection, ...known] : known)];
}

let sequence = 0;
export class Ai {
  private active?: AbortController;
  private sources: readonly TFile[] = [];

  constructor(
    private app: App,
    private caller: string,
    private selected: () => string,
  ) {}

  async connection(): Promise<Connection | undefined> {
    const offer = this.chosen();
    if (!offer) return;
    const description = await describe(offer);
    if (description && this.matches(offer)) return { offer, description };
  }

  private chosen() {
    return choose(textOffers(this.app), this.selected());
  }

  private matches(offer: Connection["offer"]): boolean {
    const current = this.chosen();
    return (
      current?.id === offer.id &&
      current.instance === offer.instance &&
      current.provider === offer.provider
    );
  }

  cancel(): void {
    this.active?.abort();
  }

  /** The person may be looking at a path that is now another note's. */
  moved(file: TAbstractFile): void {
    if (this.sources.some((source) => source === file)) this.cancel();
  }

  async generate(
    connection: Connection,
    input: DialogueRequest,
    files: readonly TFile[],
  ): Promise<TextGenerationResult> {
    const requestId = `vocab-${Date.now()}-${++sequence}`;
    const failure = (
      code: TextGenerationErrorCode,
      message?: string,
    ): TextGenerationResult => ({ ok: false, requestId, code, message });
    if (this.active) return failure("BUSY");
    const { offer, description } = connection;
    if (!this.matches(offer)) return failure("CONNECTION_CHANGED");
    if (!description.available) return failure("NOT_CONNECTED");
    const paths = files.map(({ path }) => path);
    // Another note can have taken the path of the one the text comes from.
    if (files.some((file) => this.app.vault.getFileByPath(file.path) !== file))
      return failure("INVALID_REQUEST", t("missing"));
    const request: TextGenerationRequest = {
      requestId,
      callerPluginId: this.caller,
      connectionFingerprint: description.connectionFingerprint,
      userPrompt: input.userPrompt,
      systemPrompt: input.systemPrompt,
      sourcePaths: paths,
    };
    if (description.capabilities.jsonSchema) {
      request.responseFormat = {
        type: "json_schema",
        name: input.schemaName,
        schema: input.schema,
      };
    } else {
      request.systemPrompt += "\n\n" + schemaInstruction(input.schema);
    }
    if (
      paths.length > TEXT_GENERATION_LIMITS.sourcePaths ||
      (request.systemPrompt?.length ?? 0) + request.userPrompt.length >
        TEXT_GENERATION_LIMITS.promptChars ||
      (request.responseFormat &&
        JSON.stringify(input.schema).length >
          TEXT_GENERATION_LIMITS.schemaChars)
    ) {
      return failure("INVALID_REQUEST");
    }
    const controller = new AbortController();
    this.active = controller;
    this.sources = files;
    const cancelled = new Promise<TextGenerationResult>((resolve) => {
      controller.signal.addEventListener(
        "abort",
        () => resolve(failure("CANCELLED")),
        { once: true },
      );
    });
    try {
      const run = async (): Promise<TextGenerationResult> => {
        const result = await offer.provider.generateText(
          request,
          controller.signal,
        );
        if (controller.signal.aborted) return failure("CANCELLED");
        if (result.requestId !== requestId || !this.matches(offer))
          return failure("CONNECTION_CHANGED");
        const latest = await describe(offer);
        if (controller.signal.aborted) return failure("CANCELLED");
        if (
          !this.matches(offer) ||
          latest?.connectionFingerprint !== description.connectionFingerprint
        )
          return failure("CONNECTION_CHANGED");
        return result;
      };
      return await Promise.race([run(), cancelled]);
    } catch {
      return failure("FAILED");
    } finally {
      this.active = undefined;
      this.sources = [];
    }
  }
}
