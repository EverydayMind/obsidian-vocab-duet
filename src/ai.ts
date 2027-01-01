import type { App } from "obsidian";
import {
  TEXT_GENERATION_LIMITS,
  type TextGenerationDescription,
  type TextGenerationErrorCode,
  type TextGenerationProviderV1,
  type TextGenerationRequest,
  type TextGenerationResult,
} from "../contracts/text-generation-v1";
import { schemaInstruction, type DialogueRequest } from "./core/prompt";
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
    )
      return description;
  } catch {
    return undefined;
  } finally {
    if (timer) window.clearTimeout(timer);
  }
}

export function sourcePaths(
  selectionPath: string | undefined,
  knownPaths: readonly string[],
): string[] {
  return [
    ...new Set(selectionPath ? [selectionPath, ...knownPaths] : knownPaths),
  ];
}

let sequence = 0;
export class Ai {
  private active?: AbortController;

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

  async generate(
    connection: Connection,
    input: DialogueRequest,
    paths: readonly string[],
  ): Promise<TextGenerationResult> {
    const requestId = `vocab-${Date.now()}-${++sequence}`;
    const failure = (code: TextGenerationErrorCode): TextGenerationResult => ({
      ok: false,
      requestId,
      code,
    });
    if (this.active) return failure("BUSY");
    const { offer, description } = connection;
    if (!this.matches(offer)) return failure("CONNECTION_CHANGED");
    if (!description.available) return failure("NOT_CONNECTED");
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
      paths.some(
        (path) =>
          !this.app.vault.getFileByPath(path) || path.split("/").includes(".."),
      ) ||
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
    }
  }
}
