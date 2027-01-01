import {
  MarkdownRenderChild,
  MarkdownView,
  type App,
  type MarkdownPostProcessorContext,
} from "obsidian";
import { queryKey } from "./core/languages";
import { align } from "./core/markup";
import {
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

const selector =
  '.callout[data-callout="vocab-en-v1"], .callout[data-callout="vocab-ja-v1"]';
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
  if (!block.usage) return [];
  return [
    spokenHeadword(block.usage, block.language, path),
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
    const language = callout.dataset.callout === "vocab-ja-v1" ? "ja" : "en";
    const items = [
      ...callout.querySelectorAll<HTMLElement>(".callout-content li"),
    ].filter((item) => item.closest(".callout") === callout);
    const entries = items.map(entry);
    const { usage, dialogues } = readEntries(entries);
    if (!usage) return;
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
      element.dataset.vocabLine = line.key;
      child.restore.push(() => {
        delete element.dataset.vocabLine;
        element.classList.remove("vocab-duet-playing");
      });
      rubies(element, child.restore);
      button(element, kind, [line]);
    };
    const title = callout.querySelector<HTMLElement>(".callout-title-inner");
    if (title) {
      const position = ctx.getSectionInfo(callout)?.lineStart;
      const key = queryKey(title.textContent ?? "");
      const matching = blocks.filter(
        (block) => block.language === language && queryKey(block.query) === key,
      );
      const block =
        matching.find(
          (block) =>
            position !== undefined &&
            block.firstLine <= position &&
            position <= block.lastLine,
        ) ??
        matching.find(
          (block) =>
            block.usage?.word === usage.word &&
            block.usage.meaning === usage.meaning &&
            block.dialogues[0]?.dialogue.question ===
              dialogues[0]?.dialogue.question,
        ) ??
        matching[0];
      if (block)
        button(
          title,
          "word",
          wordLines(blocks, language, block.query, sourcePath),
        );
    }
    const headword =
      items[entries.findIndex(({ text }) => text.startsWith("표제어 · "))];
    if (headword)
      bind(headword, spokenHeadword(usage, language, sourcePath), "headword");
    for (const [index, { text }] of entries.entries()) {
      const item = items[index];
      if (item && /^(질문 뜻|대답 뜻) · /u.test(text))
        child.restore.push(translation(item));
      if (item && text.startsWith("발음 · ")) {
        item.classList.add("vocab-duet-reading");
        child.restore.push(() => item.classList.remove("vocab-duet-reading"));
      }
    }
    for (const { dialogue, question, answer } of dialogues) {
      const lines = spokenDialogue(dialogue, language, sourcePath);
      const [q, a] = lines;
      const questionEl = items[question];
      const answerEl = items[answer];
      const prior = entries.slice(0, question);
      const reverseIndex = prior
        .reverse()
        .findIndex(({ text }) => text.startsWith("상황 · "));
      const situationIndex =
        reverseIndex < 0 ? -1 : question - 1 - reverseIndex;
      const situationEl = items[situationIndex];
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
          ? wordLines(blocks, block.language, block.query, path)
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
