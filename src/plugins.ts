import type { App } from "obsidian";
import {
  SPEECH_PLAYBACK_V1,
  type SpeechPlaybackProviderV1,
} from "../contracts/speech-playback-v1";

export interface Offer<T> {
  id: string;
  name: string;
  instance: object;
  provider: T;
}

export function speechOffers(app: App): Offer<SpeechPlaybackProviderV1>[] {
  const result: Offer<SpeechPlaybackProviderV1>[] = [];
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
        const descriptor = Object.getOwnPropertyDescriptor(
          instance,
          SPEECH_PLAYBACK_V1,
        );
        if (
          !descriptor ||
          !Object.prototype.hasOwnProperty.call(descriptor, "value")
        )
          continue;
        const provider = descriptor.value as
          Partial<SpeechPlaybackProviderV1> | undefined;
        if (
          !provider ||
          provider.protocol !== "obsidian-speech-playback" ||
          provider.protocolVersion !== 1 ||
          typeof provider.describe !== "function" ||
          typeof provider.play !== "function"
        )
          continue;
        const manifest = (instance as { manifest?: { name?: unknown } })
          .manifest;
        result.push({
          id,
          name: typeof manifest?.name === "string" ? manifest.name : id,
          instance,
          provider: provider as SpeechPlaybackProviderV1,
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

const speechKey = "vocab-duet-speech-plugin";

/** Voices differ per device, so the choice is not synced. */
export function chosenSpeech(app: App, fallback: string): string {
  const chosen = app.loadLocalStorage(speechKey) as { id?: unknown } | null;
  return typeof chosen?.id === "string" ? chosen.id : fallback;
}

export function chooseSpeech(app: App, id: string): void {
  app.saveLocalStorage(speechKey, { id });
}
