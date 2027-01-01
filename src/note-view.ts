import {
  MarkdownRenderChild,
  MarkdownView,
  type App,
  type MarkdownPostProcessorContext,
} from "obsidian";
import { queryKey } from "./core/languages";
import { align } from "./core/markup";
import {
  calloutLanguage,
  entryMarker,
  readEntries,
  readNote,
  type Entry,
  type SavedBlock,
} from "./core/note-format";
import type { LanguageCode } from "./core/types";
import type { Library } from "./library";
import { appendSegments, playButton, translation } from "./render";
import { markdownLeaf } from "./selected-word";
import {
  spokenDialogue,
  spokenHeadword,
  type Playback,
  type Speech,
  type Spoken,
} from "./speech";

const selector = '.callout[data-callout^="vocab-" i]';
const nested = "ul, ol, button, rt, rp";

function ownText(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? "";
  if (node.nodeType !== Node.ELEMENT_NODE) return "";
  const element = node as Element;
  if (element.matches(nested)) return "";
  const content = [...element.childNodes].map(ownText).join("");
  return element.matches("strong") ? `**${content}**` : content;
}

function entry(li: HTMLElement): Entry {
  let depth = 0;
  for (let parent = li.parentElement; parent; parent = parent.parentElement) {
    if (parent.matches("li")) depth++;
    if (parent.matches(".callout")) break;
  }
  return { depth, text: ownText(li).trim() };
}

function rubies(element: HTMLElement, restore: (() => void)[]): void {
  const walker = element.ownerDocument.createTreeWalker(
    element,
    NodeFilter.SHOW_TEXT,
  );
  const nodes: Text[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement;
    if (
      !parent ||
      (parent.closest("li") && parent.closest("li") !== element) ||
      parent.closest("ruby, button, code, pre") ||
      !node.textContent?.includes("{")
    )
      continue;
    nodes.push(node as Text);
  }
  for (const node of nodes) {
    const text = node.data;
    const tokens = [...text.matchAll(/\{([^{}|*]+)\|([^{}|*]+)\}/gu)];
    if (!tokens.length) continue;
    const span = element.createSpan();
    let from = 0;
    for (const match of tokens) {
      const [token, base = "", reading = ""] = match;
      span.append(text.slice(from, match.index));
      appendSegments(span, align(base, reading));
      from = match.index + token.length;
    }
    span.append(text.slice(from));
    node.replaceWith(span);
    restore.push(() => span.replaceWith(node));
  }
}

function blockLines(block: SavedBlock, path: string): Spoken[] {
  return [
    ...(block.usage ? [spokenHeadword(block.usage, block.language, path)] : []),
    ...block.dialogues.flatMap(({ dialogue }) =>
      spokenDialogue(dialogue, block.language, path),
    ),
  ];
}

function wordLines(
  blocks: SavedBlock[],
  language: LanguageCode,
  title: string,
  path: string,
): Spoken[] {
  const key = queryKey(title);
  return blocks
    .filter(
      (block) =>
        block.language === language &&
        (queryKey(block.query) === key ||
          (block.usage && queryKey(block.usage.word) === key)),
    )
    .flatMap((block) => blockLines(block, path));
}

class RenderedNote extends MarkdownRenderChild {
  readonly restore: (() => void)[] = [];
  override onunload(): void {
    for (const undo of this.restore.reverse()) undo();
  }
}

export class NoteView {
  private rendered = new Map<HTMLElement, RenderedNote>();
  private disposed = false;

  constructor(
    private app: App,
    private library: Library,
    private speech: Speech,
  ) {}

  async process(
    element: HTMLElement,
    ctx: MarkdownPostProcessorContext,
  ): Promise<void> {
    const callouts = [...element.querySelectorAll<HTMLElement>(selector)];
    if (element.matches(selector)) callouts.unshift(element);
    if (!callouts.length) return;
    const file = this.app.vault.getFileByPath(ctx.sourcePath);
    const blocks = file ? await this.library.blocks(file).catch(() => []) : [];
    if (this.disposed) return;
    for (const callout of callouts) {
      if (this.rendered.has(callout)) continue;
      this.decorate(callout, ctx, blocks);
    }
    this.speech.updateHighlights(element);
  }

  private decorate(
    callout: HTMLElement,
    ctx: MarkdownPostProcessorContext,
    blocks: SavedBlock[],
  ): void {
    const name = callout.dataset.callout ?? "";
    const language = calloutLanguage(name);
    if (!language) return;
    const items = [
      ...callout.querySelectorAll<HTMLElement>(".callout-content li"),
    ].filter((item) => item.closest(".callout") === callout);
    const entries = items.map(entry);
    const title = callout.querySelector<HTMLElement>(
      ":scope > .callout-title .callout-title-inner",
    );
    const renderedTitle = title?.textContent?.trim() ?? "";
    const key = queryKey(renderedTitle);
    const position = ctx.getSectionInfo(callout)?.lineStart;
    const matching = blocks.filter(
      (block) => block.language === language && queryKey(block.query) === key,
    );
    const block =
      matching.find(
        (block) =>
          position !== undefined &&
          block.firstLine <= position &&
          position <= block.lastLine,
      ) ?? matching[0];
    const titleText =
      block?.query ??
      (key === queryKey(name.replace(/-/g, " ")) ? "" : renderedTitle);
    const { usage, dialogues } = readEntries(entries, titleText);
    if (!usage && !dialogues.length) return;
    const child = new RenderedNote(callout);
    this.rendered.set(callout, child);
    child.restore.push(() => this.rendered.delete(callout));
    ctx.addChild(child);

    const sourcePath = ctx.sourcePath;
    const button = (
      parent: HTMLElement,
      kind: Playback["kind"],
      lines: Spoken[],
    ) => {
      if (!lines.length) return;
      const element = playButton(parent, kind, () => {
        this.speech.play({
          kind,
          lines,
          path: sourcePath,
          leaf: markdownLeaf(this.app, callout),
        });
      });
      const list = parent.querySelector(":scope > ul, :scope > ol");
      if (list) parent.insertBefore(element, list);
      child.restore.push(() => element.remove());
    };
    const bind = (
      element: HTMLElement,
      line: Spoken,
      kind: "headword" | "line",
    ) => {
      rubies(element, child.restore);
      let text = element.querySelector<HTMLElement>(":scope > p");
      if (!text) {
        text = element.ownerDocument.createElement("span");
        const nodes = [];
        for (const node of element.childNodes) {
          if (
            node.nodeType === Node.ELEMENT_NODE &&
            (node as Element).matches("ul, ol")
          )
            break;
          nodes.push(node);
        }
        element.prepend(text);
        text.append(...nodes);
        const wrapper = text;
        child.restore.push(() => wrapper.replaceWith(...wrapper.childNodes));
      }
      text.dataset.vocabLine = line.key;
      text.lang = language;
      const row = text;
      child.restore.push(() => {
        delete row.dataset.vocabLine;
        row.removeAttribute("lang");
        row.classList.remove("vocab-duet-playing");
      });
      button(text, kind, [line]);
    };
    if (title && titleText && usage) {
      title.lang = language;
      child.restore.push(() => title.removeAttribute("lang"));
      button(
        title,
        "word",
        block
          ? wordLines(blocks, language, block.query, sourcePath)
          : [
              spokenHeadword(usage, language, sourcePath),
              ...dialogues.flatMap(({ dialogue }) =>
                spokenDialogue(dialogue, language, sourcePath),
              ),
            ],
      );
    }
    const headword =
      items[entries.findIndex(({ text }) => entryMarker(text).kind === "word")];
    if (headword && usage)
      bind(headword, spokenHeadword(usage, language, sourcePath), "headword");
    for (const [index, { text }] of entries.entries()) {
      const item = items[index];
      if (item && entryMarker(text).kind === "reading") {
        item.classList.add("vocab-duet-reading");
        child.restore.push(() => item.classList.remove("vocab-duet-reading"));
      }
    }
    for (const {
      dialogue,
      question,
      answer,
      situation,
      questionTranslation,
      answerTranslation,
    } of dialogues) {
      const lines = spokenDialogue(dialogue, language, sourcePath);
      const [q, a] = lines;
      const questionEl = items[question];
      const answerEl = items[answer];
      for (const index of [questionTranslation, answerTranslation]) {
        const item = items[index];
        if (item) child.restore.push(translation(item));
      }
      const situationEl = items[situation];
      if (situationEl)
        button(
          situationEl.querySelector<HTMLElement>(":scope > p") ?? situationEl,
          "dialogue",
          lines,
        );
      if (q && questionEl) bind(questionEl, q, "line");
      if (a && answerEl) bind(answerEl, a, "line");
    }
  }

  command(kind: "dialogue" | "word", checking: boolean): boolean {
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    if (!view?.file) return false;
    const path = view.file.path;
    if (view.getMode() === "source") {
      const blocks = readNote(view.editor.getValue());
      const cursor = view.editor.getCursor().line;
      const block = blocks.find(
        ({ firstLine, lastLine }) => firstLine <= cursor && cursor <= lastLine,
      );
      const dialogue = block?.dialogues.find(
        ({ firstLine, lastLine }) => firstLine <= cursor && cursor <= lastLine,
      );
      const lines =
        block &&
        (kind === "word"
          ? block.query
            ? wordLines(blocks, block.language, block.query, path)
            : block.usage
              ? blockLines(block, path)
              : []
          : dialogue &&
            spokenDialogue(dialogue.dialogue, block.language, path));
      if (lines?.length) {
        if (!checking) this.speech.play({ kind, lines, path, leaf: view.leaf });
        return true;
      }
    }
    const buttons = [
      ...view.contentEl.querySelectorAll<HTMLButtonElement>(
        `button.vocab-duet-play[data-play="${kind}"]`,
      ),
    ];
    const viewport = view.contentEl.getBoundingClientRect();
    const button = buttons.find((element) => {
      const rect = element.getBoundingClientRect();
      return (
        rect.height > 0 &&
        rect.bottom > viewport.top &&
        rect.top < viewport.bottom
      );
    });
    if (button && !checking) button.click();
    return !!button;
  }

  dispose(): void {
    this.disposed = true;
    for (const child of this.rendered.values()) child.unload();
    this.rendered.clear();
  }
}
