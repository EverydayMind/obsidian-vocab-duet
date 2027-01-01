import type { App } from "obsidian";
import {
  TEXT_GENERATION_V1,
  type TextGenerationProviderV1,
} from "../contracts/text-generation-v1";
import {
  SPEECH_PLAYBACK_V1,
  type SpeechPlaybackProviderV1,
} from "../contracts/speech-playback-v1";

export const textProtocol = "obsidian-text-generation";
export const speechProtocol = "obsidian-speech-playback";
type Protocol = typeof textProtocol | typeof speechProtocol;
type Provider<P extends Protocol> = P extends typeof textProtocol
  ? TextGenerationProviderV1
  : SpeechPlaybackProviderV1;

export interface Offer<T> {
  id: string;
  name: string;
  instance: object;
  provider: T;
}

export function offers<P extends Protocol>(
  app: App,
  symbol: symbol,
  protocol: P,
): Offer<Provider<P>>[] {
  const result: Offer<Provider<P>>[] = [];
  try {
    const registry = (
      app as unknown as {
        plugins?: {
          enabledPlugins?: unknown;
          plugins?: Record<string, unknown>;
        };
      }
    ).plugins;
    if (!(registry?.enabledPlugins instanceof Set)) return result;
    for (const id of registry.enabledPlugins as Set<unknown>) {
      if (typeof id !== "string") continue;
      try {
        const instance = registry.plugins?.[id];
        if (typeof instance !== "object" || instance === null) continue;
        const descriptor = Object.getOwnPropertyDescriptor(instance, symbol);
        if (
          !descriptor ||
          !Object.prototype.hasOwnProperty.call(descriptor, "value")
        )
          continue;
        const provider = descriptor.value as
          | Partial<
              TextGenerationProviderV1 &
                Omit<SpeechPlaybackProviderV1, "protocol" | "describe">
            >
          | undefined;
        if (
          !provider ||
          provider.protocol !== (protocol as string) ||
          provider.protocolVersion !== 1 ||
          typeof provider.describe !== "function" ||
          typeof (protocol === textProtocol
            ? provider.generateText
            : provider.play) !== "function"
        )
          continue;
        const manifest = (instance as { manifest?: { name?: unknown } })
          .manifest;
        result.push({
          id,
          name: typeof manifest?.name === "string" ? manifest.name : id,
          instance,
          provider: provider as unknown as Provider<P>,
        });
      } catch {
        // Registry entries can disappear or be proxies.
      }
    }
  } catch {
    // The registry is optional on every platform.
  }
  return result;
}

export function choose<T>(list: Offer<T>[], id: string): Offer<T> | undefined {
  return id
    ? list.find((offer) => offer.id === id)
    : list.length === 1
      ? list[0]
      : undefined;
}

export function textOffers(app: App) {
  return offers(app, TEXT_GENERATION_V1, textProtocol);
}

export function speechOffers(app: App) {
  return offers(app, SPEECH_PLAYBACK_V1, speechProtocol);
}
