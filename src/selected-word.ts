import {
  MarkdownView,
  type App,
  type Editor,
  type WorkspaceLeaf,
} from "obsidian";
import { cleanQuery, languageTag } from "./core/languages";
import { selectionLanguage } from "./core/text-language";

export interface SelectedWord {
  text: string;
  language?: string;
}

export function currentNote(app: App): string {
  const file = app.workspace.getActiveFile();
  return file?.extension.toLowerCase() === "md" ? file.path : "";
}

export function editorWord(editor: Editor): SelectedWord | undefined {
  const text = editor.getSelection();
  if (!cleanQuery(text).ok) return;
  const from = editor.getCursor("from");
  const to = editor.getCursor("to");
  const last = to.line > from.line && to.ch === 0 ? to.line - 1 : to.line;
  const language = selectionLanguage(
    editor.getValue().split(/\r?\n/u),
    from.line,
    last,
  );
  return { text, language };
}

export function markdownLeaf(
  app: App,
  element: Element,
): WorkspaceLeaf | undefined {
  let match: WorkspaceLeaf | undefined;
  app.workspace.iterateAllLeaves((leaf) => {
    if (
      !leaf.isDeferred &&
      leaf.view instanceof MarkdownView &&
      leaf.view.containerEl.contains(element)
    )
      match = leaf;
  });
  return match;
}

const embed = ".internal-embed";

function readingLanguage(range: Range): string | undefined {
  const element = (node: Node) =>
    node.nodeType === Node.ELEMENT_NODE
      ? (node as Element)
      : node.parentElement;
  const from = element(range.startContainer);
  const to = element(range.endContainer);
  const mark = from?.closest("[lang]");
  const callout = from?.closest(".callout");
  if (
    !callout?.matches('.callout[data-callout^="vocab-" i]') ||
    from?.closest(embed) ||
    to?.closest(embed) ||
    !mark ||
    !callout.contains(mark) ||
    to?.closest("[lang]") !== mark ||
    to.closest(".callout") !== callout
  )
    return;
  return languageTag(mark.getAttribute("lang") ?? "");
}

const overlay = ".prompt, .menu, .modal";

export class SelectedWords {
  private recent = new Map<Document, SelectedWord>();

  constructor(private app: App) {}

  capture(doc: Document): void {
    const selection = doc.getSelection();
    const node = selection?.anchorNode;
    const origin =
      node?.nodeType === Node.ELEMENT_NODE
        ? (node as Element)
        : node?.parentElement;
    if (
      selection &&
      !selection.isCollapsed &&
      origin?.closest(".markdown-preview-view")
    ) {
      const leaf = markdownLeaf(this.app, origin);
      const range = selection.getRangeAt(0);
      const preview = origin.closest(".markdown-preview-view");
      const view = leaf?.view;
      if (
        view instanceof MarkdownView &&
        preview?.contains(range.startContainer) &&
        preview.contains(range.endContainer) &&
        // A word with its readings is short; do not copy a whole note.
        range.toString().length <= 400
      ) {
        const fragment = range.cloneContents();
        fragment
          .querySelectorAll("rt, rp, button")
          .forEach((element) => element.remove());
        const text = fragment.textContent ?? "";
        if (
          cleanQuery(text).ok &&
          !fragment.querySelector(embed) &&
          !origin.closest("rt, rp, button")
        ) {
          this.recent.set(doc, { text, language: readingLanguage(range) });
          return;
        }
      }
    }
    if (!this.inOverlay(doc)) this.recent.delete(doc);
  }

  private inOverlay(doc: Document): boolean {
    return !!doc.activeElement?.closest(overlay);
  }

  forget(doc: Document): void {
    this.recent.delete(doc);
  }

  get(doc: Document): SelectedWord | undefined {
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    if (view?.getMode() === "source") {
      const selected = editorWord(view.editor);
      if (selected) return selected;
    }
    const selection = doc.getSelection();
    if (selection && !selection.isCollapsed) this.capture(doc);
    return selection && (!selection.isCollapsed || this.inOverlay(doc))
      ? this.recent.get(doc)
      : undefined;
  }
}
