import { MarkdownView, Notice, type App, type WorkspaceLeaf } from "obsidian";
import {
  SPEECH_PLAYBACK_LIMITS,
  type SpeechItem,
  type SpeechPlaybackEvent,
  type SpeechPlaybackHandle,
  type SpeechPlayErrorCode,
  type SpeechPlaybackProviderV1,
} from "../contracts/speech-playback-v1";
import type { Segment } from "./core/markup";
import { dialogueItems, headwordItem, passageItems } from "./core/playlist";
import type { Dialogue, LanguageCode, Usage } from "./core/types";
import { t, type Message } from "./i18n";
import { choose, speechOffers, type Offer } from "./plugins";

export interface Spoken {
  item: SpeechItem;
  key: string;
}
export interface Playback {
  kind: "word" | "headword" | "dialogue" | "line";
  lines: Spoken[];
  path?: string;
  leaf?: WorkspaceLeaf;
}

function spoken(
  item: SpeechItem,
  path: string,
  part: string,
  identity: unknown,
): Spoken {
  return { item, key: JSON.stringify([path, item.lang, part, identity]) };
}

export function spokenHeadword(
  usage: Usage,
  language: LanguageCode,
  path: string,
): Spoken {
  return spoken(headwordItem("headword", usage, language), path, "headword", [
    usage.word,
    usage.pos,
    usage.meaning,
  ]);
}

export function spokenDialogue(
  dialogue: Dialogue,
  language: LanguageCode,
  path: string,
): Spoken[] {
  return dialogueItems("dialogue", dialogue, language).map((item) =>
    spoken(item, path, item.id, [dialogue.question, dialogue.answer]),
  );
}

/** The sentences of a paragraph, which all highlight the paragraph. */
export function spokenParagraph(
  segments: readonly Segment[],
  language: LanguageCode,
  path: string,
  identity: unknown,
): Spoken[] {
  return passageItems(segments, language).map((item) =>
    spoken(item, path, "paragraph", identity),
  );
}

const errors: Record<SpeechPlayErrorCode, Message> = {
  BUSY: "speechBusy",
  INVALID_REQUEST: "speechInvalid",
  NO_VOICE: "NO_VOICE",
  NOT_READY: "NOT_READY",
};
const playing = "vocab-duet-playing";

interface Active {
  offer: Offer<SpeechPlaybackProviderV1>;
  playback: Playback;
  handle?: SpeechPlaybackHandle;
  ids: Map<string, string>;
  key?: string;
}

export class Speech {
  private active?: Active;

  constructor(
    private app: App,
    private caller: string,
    private selected: () => string,
    private documents: () => Iterable<Document>,
  ) {}

  updateHighlights(root?: ParentNode): void {
    const roots = root ? [root] : this.documents();
    for (const document of roots) {
      document
        .querySelectorAll<HTMLElement>("[data-vocab-line]")
        .forEach((element) => {
          element.classList.toggle(
            playing,
            !!this.active?.key && element.dataset.vocabLine === this.active.key,
          );
        });
    }
  }

  play(playback: Playback): void {
    const offers = speechOffers(this.app);
    const offer = choose(offers, this.selected());
    if (!offer) {
      this.stop();
      new Notice(t(offers.length ? "chooseSpeech" : "noSpeech"));
      return;
    }
    const previous = this.active;
    if (
      previous?.offer.provider === offer.provider &&
      previous.offer.instance === offer.instance
    ) {
      const line = playback.kind === "line" ? playback.lines[0] : undefined;
      const sameButton =
        playback.kind === previous.playback.kind &&
        playback.path === previous.playback.path &&
        playback.leaf === previous.playback.leaf &&
        playback.lines.length === previous.playback.lines.length &&
        playback.lines.every(
          ({ key }, index) => key === previous.playback.lines[index]?.key,
        );
      if (sameButton || (line && line.key === previous.key)) {
        this.stop();
        return;
      }
      if (line) {
        for (const [id, key] of previous.ids) {
          if (key === line.key && this.skip(previous, id)) return;
        }
      }
    }
    this.stop();
    const ids = new Map<string, string>();
    const items = playback.lines
      .filter(({ item }) => item.text.trim())
      .slice(0, SPEECH_PLAYBACK_LIMITS.items)
      .map(({ item, key }, index) => {
        const id = String(index);
        ids.set(id, key);
        return { ...item, id };
      });
    if (!items.length) return;
    const active: Active = { offer, playback, ids };
    this.active = active;
    try {
      const result = offer.provider.play(items, {
        callerPluginId: this.caller,
        sourcePath: playback.path,
        onEvent: (event) => this.event(active, event),
      });
      if (result.ok) active.handle = result.handle;
      else {
        this.active = undefined;
        // With NO_VOICE the message is the language code, not a sentence.
        this.tell(
          result.code === "NO_VOICE" ? undefined : result.message,
          errors[result.code],
        );
      }
    } catch {
      this.active = undefined;
      new Notice(t("speechInvalid"));
    }
  }

  private skip({ handle }: Active, id: string): boolean {
    try {
      return !!handle?.skipTo(id);
    } catch {
      return false;
    }
  }

  private tell(message: unknown, otherwise: Message): void {
    new Notice(typeof message === "string" && message ? message : t(otherwise));
  }

  private event(active: Active, event: SpeechPlaybackEvent): void {
    if (this.active !== active) return;
    if (event.type === "item-start") active.key = active.ids.get(event.itemId);
    else if (event.type === "item-end") {
      const next = active.ids.get(String(Number(event.itemId) + 1));
      // Only the pause after the last line is left: the same button plays again.
      if (next === undefined) this.active = undefined;
      else if (
        active.key === active.ids.get(event.itemId) &&
        next !== active.key
      )
        active.key = undefined;
    } else {
      this.active = undefined;
      if (event.type === "failed")
        this.tell(
          event.message,
          event.code === "TIMEOUT" ? "speechTimeout" : "VOICE_FAILED",
        );
    }
    this.updateHighlights();
  }

  verifyLeaf(): void {
    const playback = this.active?.playback;
    if (!playback?.leaf) return;
    let present = false;
    this.app.workspace.iterateAllLeaves((leaf) => {
      if (
        leaf === playback.leaf &&
        !leaf.isDeferred &&
        leaf.view instanceof MarkdownView &&
        leaf.view.file?.path === playback.path
      )
        present = true;
    });
    if (!present) this.stop();
  }

  stop(): void {
    const handle = this.active?.handle;
    this.active = undefined;
    try {
      handle?.stop();
    } catch {
      // A disappearing provider cannot prevent local cleanup.
    } finally {
      this.updateHighlights();
    }
  }
}
