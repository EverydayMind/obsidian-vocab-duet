import { setIcon } from "obsidian";
import { parseMarkup, type Segment } from "./core/markup";
import { t, type Message } from "./i18n";
import type { Playback } from "./speech";

export function appendSegments(
  parent: HTMLElement,
  segments: readonly Segment[],
): void {
  for (const { text, reading, marked } of segments) {
    const target = marked ? parent.createEl("strong") : parent;
    if (!reading) target.append(text);
    else {
      const ruby = target.createEl("ruby", { text, cls: "vocab-duet-ruby" });
      ruby.createEl("rt", { text: reading });
    }
  }
}

export function markup(parent: HTMLElement, text: string): void {
  appendSegments(parent, parseMarkup(text) ?? [{ text }]);
}

export function quiet(event: Event): void {
  event.stopPropagation();
  event.preventDefault();
}

export function translation(element: HTMLElement): () => void {
  const was = element.getAttribute("tabindex");
  element.tabIndex = 0;
  element.classList.add("vocab-duet-translation");
  const hidden = () =>
    element.ownerDocument.body.classList.contains(
      "vocab-duet-hide-translations",
    );
  const onMouseDown = (event: MouseEvent) => {
    if (hidden()) quiet(event);
  };
  const reveal = (event: Event) => {
    if (
      !hidden() ||
      (event.type === "keydown" && (event as KeyboardEvent).key !== "Enter")
    )
      return;
    quiet(event);
    element.classList.toggle("vocab-duet-revealed");
  };
  element.addEventListener("mousedown", onMouseDown);
  element.addEventListener("click", reveal);
  element.addEventListener("keydown", reveal);
  return () => {
    element.classList.remove("vocab-duet-translation", "vocab-duet-revealed");
    if (was === null) element.removeAttribute("tabindex");
    else element.setAttribute("tabindex", was);
    element.removeEventListener("mousedown", onMouseDown);
    element.removeEventListener("click", reveal);
    element.removeEventListener("keydown", reveal);
  };
}

const playLabel: Record<Playback["kind"], Message> = {
  word: "playWord",
  headword: "headword",
  dialogue: "playDialogue",
  line: "line",
};

export function playButton(
  parent: HTMLElement,
  kind: Playback["kind"],
  play: () => void,
  label = t(playLabel[kind]),
): HTMLButtonElement {
  const button = parent.createEl("button", {
    cls: "vocab-duet-play",
    attr: {
      type: "button",
      "data-play": kind,
      "aria-label": label,
    },
  });
  setIcon(button, "play");
  button.addEventListener("mousedown", quiet);
  // Older versions of Obsidian take two quick clicks in the reading view for a
  // double click, which opens the editor.
  button.addEventListener("pointerup", (event) => event.preventDefault());
  button.addEventListener("click", (event) => {
    quiet(event);
    play();
  });
  return button;
}
