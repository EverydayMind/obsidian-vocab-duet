// speech-playback-v1: one plugin asks another to read lines aloud in order.
// The rules that types cannot express are in README.md next to this file.

/** The own data property of a plugin instance that holds its provider. */
export const SPEECH_PLAYBACK_V1 = Symbol.for("obsidian-speech-playback.v1");

export const SPEECH_PLAYBACK_LIMITS = {
  items: 1_000,
  /** text, sayAs, and the texts of all segments, each in UTF-16 code units. */
  itemChars: 2_000,
  pauseMs: 10_000,
  minRate: 0.5,
  maxRate: 2,
} as const;

export interface SpeechPlaybackProviderV1 {
  readonly protocol: "obsidian-speech-playback";
  readonly protocolVersion: 1;
  /** Never throws and plays nothing. */
  readonly describe: () => SpeechPlaybackDescription;
  /** Never throws. Returns before anything is heard. */
  readonly play: (
    items: readonly SpeechItem[],
    options: SpeechPlayOptions,
  ) => SpeechPlayResult;
}

export interface SpeechPlaybackDescription {
  /** False while the voices are still loading. */
  ready: boolean;
  /** The languages that can be read now, one entry for each. */
  languages: readonly {
    /** Primary language subtag, such as "en" or "ja". */
    lang: string;
    /** Whether the text stays on this computer with the chosen voice. */
    location: "local" | "external";
  }[];
}

export type SpeechVoiceHint =
  | "female"
  | "male"
  | "female2"
  | "male2"
  | "neutral";

export interface SpeechItem {
  /** Unique in this call. Comes back in the events. */
  id: string;
  /** What is written, as plain text. */
  text: string;
  /** BCP 47 tag, such as "en-US" or "ja-JP". */
  lang: string;
  /** Who speaks. Different hints get different voices as far as there are any. */
  voiceHint?: SpeechVoiceHint;
  /** "headword": a single word or phrase, not something said in a talk. */
  kind?: "sentence" | "headword";
  pronunciation?: SpeechPronunciation;
  /** Silence after this item, in milliseconds. Left out: 350. */
  pauseAfterMs?: number;
}

export interface SpeechPronunciation {
  /** Read this instead of text, such as "to record" for the verb "record". */
  sayAs?: string;
  /**
   * text in pieces, with the reading of a piece where it has one. Joined, the
   * texts are the text of the item. The provider writes the readings in the
   * way its voice reads best.
   */
  segments?: readonly { text: string; reading?: string }[];
}

export interface SpeechPlayOptions {
  /** manifest.id of the calling plugin. */
  callerPluginId: string;
  /**
   * The note that the lines are from. For the rules of the provider on what
   * may leave this computer: without it, only local voices are used.
   */
  sourcePath?: string;
  /** Start here instead of at the first item. */
  startItemId?: string;
  /** 1 is normal speed. Left out: the speed that the person has set. */
  rate?: number;
  /** Use no voice that sends the text to a service. */
  localOnly?: boolean;
  onEvent?: (event: SpeechPlaybackEvent) => void;
}

export type SpeechPlayResult =
  | { ok: true; handle: SpeechPlaybackHandle }
  | { ok: false; code: SpeechPlayErrorCode; message?: string };

export type SpeechPlayErrorCode =
  /** Something else is being read, and the person did not just ask for this. */
  | "BUSY"
  /** The request breaks this contract. */
  | "INVALID_REQUEST"
  /** No voice for the language of an item. */
  | "NO_VOICE"
  /** Voices are still loading, or the provider is being turned off. */
  | "NOT_READY";

export interface SpeechPlaybackHandle {
  readonly id: string;
  /** Does nothing if this playback is already over. */
  readonly stop: () => void;
  /** Goes on at this item. False if it is over or has no such item. */
  readonly skipTo: (itemId: string) => boolean;
}

export type SpeechPlaybackEvent =
  | { type: "item-start"; itemId: string }
  | { type: "item-end"; itemId: string }
  /** One of these three is the last event of every playback. */
  | { type: "finished" }
  | {
      type: "stopped";
      /** "replaced": something else is read now. */
      reason: "caller" | "user" | "replaced" | "unloaded";
    }
  | {
      type: "failed";
      itemId: string;
      code: "VOICE_FAILED" | "TIMEOUT";
      message?: string;
    };
