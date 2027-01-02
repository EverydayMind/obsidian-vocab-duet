import {
  Component,
  MarkdownRenderChild,
  MarkdownRenderer,
  MarkdownView,
  type App,
  type MarkdownPostProcessorContext,
} from "obsidian";
import { queryKey } from "./core/languages";
import { align, type Segment } from "./core/markup";
import {
  calloutLanguage,
  entryMarker,
  readEntries,
  readNote,
  type Entry,
  type SavedBlock,
} from "./core/note-format";
import { editorPassage, learnedLine } from "./core/text-language";
import type { LanguageCode } from "./core/types";
import { t } from "./i18n";
import type { Library } from "./library";
import { appendSegments, playButton, translation } from "./render";
import { markdownLeaf } from "./selected-word";
import {
  spokenDialogue,
  spokenHeadword,
  spokenParagraph,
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
    const item = parent?.closest("li");
    if (
      !parent ||
      (item && item !== element && element.contains(item)) ||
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

function segmentsOf(node: Node): Segment[] {
  if (node.nodeType === Node.TEXT_NODE) {
    // With strict line breaks a new line of the note is only white space here.
    const text = (node.textContent ?? "").replace(/\s+/gu, (space) =>
      space.includes("\n") ? "\n" : " ",
    );
    const newLine = node.previousSibling?.nodeName === "BR";
    return [{ text: newLine ? text.trimStart() : text }];
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return [];
  const element = node as Element;
  if (element.matches("button, rt, rp, .internal-embed, .footnote-ref"))
    return [];
  if (element.matches("br")) return [{ text: "\n" }];
  const segments = [...element.childNodes].flatMap(segmentsOf);
  const reading =
    element.matches("ruby") && element.querySelector("rt")?.textContent?.trim();
  return reading
    ? [{ text: segments.map(({ text }) => text).join(""), reading }]
    : segments;
}

/** The element with the text of a list item, without the lists in it. */
function itemText(item: HTMLElement, restore: (() => void)[]): HTMLElement {
  const paragraph = item.querySelector<HTMLElement>(":scope > p");
  if (paragraph) return paragraph;
  const nodes: Node[] = [];
  for (const node of item.childNodes) {
    if (
      node.nodeType === Node.ELEMENT_NODE &&
      (node as Element).matches("ul, ol")
    )
      break;
    nodes.push(node);
  }
  const text = item.ownerDocument.createElement("span");
  item.prepend(text);
  text.append(...nodes);
  restore.push(() => text.replaceWith(...text.childNodes));
  return text;
}

/** Takes the lines with the sign of another language out of the marked text. */
function unmarkOtherLines(element: HTMLElement, restore: (() => void)[]): void {
  let line: ChildNode[] = [];
  const end = () => {
    const [first] = line;
    if (first && !learnedLine(line.map(ownText).join("").trim(), true)) {
      const span = element.ownerDocument.createElement("span");
      span.lang = "";
      first.before(span);
      span.append(...line);
      restore.push(() => span.replaceWith(...span.childNodes));
    }
    line = [];
  };
  for (const node of [...element.childNodes]) {
    if (node.nodeName === "BR") end();
    else line.push(node);
  }
  end();
}

interface Paragraph {
  element: HTMLElement;
  lines: Spoken[];
}

/** The paragraphs of a callout without any dialogue, in its language. */
function passage(
  callout: HTMLElement,
  language: LanguageCode,
  path: string,
  position: number | undefined,
  restore: (() => void)[] = [],
): Paragraph[] {
  const block = "p, h1, h2, h3, h4, h5, h6";
  return [
    ...callout.querySelectorAll<HTMLElement>(
      `.callout-content :is(${block}, li:not(:has(> :is(${block}))))`,
    ),
  ]
    .filter((own) => own.closest(".callout, .internal-embed") === callout)
    .map((block, index) => {
      rubies(block, restore);
      const element = block.matches("li") ? itemText(block, restore) : block;
      const segments = segmentsOf(element);
      const identity = [position, index, segments.map(({ text }) => text)];
      const lines = spokenParagraph(segments, language, path, identity);
      if (lines.length) unmarkOtherLines(element, restore);
      return { element, lines };
    })
    .filter(({ lines }) => lines.length);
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
    const restore: (() => void)[] = [];
    const paragraphs =
      usage || dialogues.length
        ? []
        : passage(callout, language, ctx.sourcePath, position, restore);
    if (!usage && !dialogues.length && !paragraphs.length) {
      for (const undo of restore.reverse()) undo();
      return;
    }
    const child = new RenderedNote(callout);
    this.rendered.set(callout, child);
    child.restore.push(() => this.rendered.delete(callout), ...restore);
    ctx.addChild(child);

    const sourcePath = ctx.sourcePath;
    const button = (
      parent: HTMLElement,
      kind: Playback["kind"],
      lines: Spoken[],
      label?: string,
    ) => {
      if (!lines.length) return;
      const play = () =>
        this.speech.play({
          kind,
          lines,
          path: sourcePath,
          leaf: markdownLeaf(this.app, callout),
        });
      const element = playButton(parent, kind, play, label);
      const list = parent.querySelector(":scope > ul, :scope > ol");
      if (list) parent.insertBefore(element, list);
      child.restore.push(() => element.remove());
    };
    const mark = (element: HTMLElement, key?: string) => {
      element.lang = language;
      if (key) element.dataset.vocabLine = key;
      child.restore.push(() => {
        element.removeAttribute("lang");
        delete element.dataset.vocabLine;
        element.classList.remove("vocab-duet-playing");
      });
    };
    const bind = (
      element: HTMLElement,
      line: Spoken,
      kind: "headword" | "line",
    ) => {
      rubies(element, child.restore);
      const text = itemText(element, child.restore);
      mark(text, line.key);
      button(text, kind, [line]);
    };
    for (const { element, lines } of paragraphs) {
      mark(element, lines[0]?.key);
      if (paragraphs.length > 1 || !title)
        button(element, "line", lines, t("playParagraph"));
    }
    if (title && paragraphs.length) {
      mark(title);
      button(
        title,
        "word",
        paragraphs.flatMap(({ lines }) => lines),
        t("playPassage"),
      );
    }
    if (title && titleText && usage) {
      mark(title);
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
        ({ firstLine, lastLine, usage, dialogues }) =>
          firstLine <= cursor &&
          cursor <= lastLine &&
          (usage || dialogues.length),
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
      const passage =
        kind === "word" &&
        editorPassage(view.editor.getValue().split("\n"), cursor);
      if (passage) {
        if (!checking) void this.playPassage(view, path, passage);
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

  /** The editor has only the source of the text around the cursor. */
  private async playPassage(
    view: MarkdownView,
    path: string,
    { first, lines }: { first: number; lines: string[] },
  ): Promise<void> {
    const element = createDiv();
    const component = new Component();
    component.load();
    await MarkdownRenderer.render(
      this.app,
      lines.join("\n"),
      element,
      path,
      component,
    ).finally(() => component.unload());
    const callout = element.querySelector<HTMLElement>(selector);
    const language = calloutLanguage(callout?.dataset.callout ?? "");
    if (!callout || !language || this.disposed || view.file?.path !== path)
      return;
    this.speech.play({
      kind: "word",
      lines: passage(callout, language, path, first).flatMap(
        ({ lines }) => lines,
      ),
      path,
      leaf: view.leaf,
    });
  }

  dispose(): void {
    this.disposed = true;
    for (const child of this.rendered.values()) child.unload();
    this.rendered.clear();
  }
}
