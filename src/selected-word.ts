import {
  getLinkpath,
  MarkdownView,
  type App,
  type Editor,
  type TFile,
  type WorkspaceLeaf,
} from "obsidian";
import { cleanQuery } from "./core/languages";

export interface SelectedWord {
  text: string;
  /** The note it comes from. Its path can change before it is sent. */
  file?: TFile | null;
}

export function currentNote(app: App): string {
  const file = app.workspace.getActiveFile();
  return file?.extension.toLowerCase() === "md" ? file.path : "";
}

export function editorWord(
  editor: Editor,
  file?: TFile | null,
): SelectedWord | undefined {
  const text = editor.getSelection();
  return cleanQuery(text).ok ? { text, file } : undefined;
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

/** Text of an embedded note belongs to that note, not to the one around it. */
function sourceOf(
  app: App,
  element: Element | null | undefined,
  host: TFile | null,
): TFile | null {
  const inside = element?.closest(embed);
  if (!inside) return host;
  const around = sourceOf(app, inside.parentElement, host);
  const path = getLinkpath(inside.getAttribute("src") ?? "");
  return around && path
    ? app.metadataCache.getFirstLinkpathDest(path, around.path)
    : around;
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
        const file = sourceOf(this.app, origin, view.file);
        if (
          file &&
          cleanQuery(text).ok &&
          !fragment.querySelector(embed) &&
          !origin.closest("rt, rp, button")
        ) {
          this.recent.set(doc, { text, file });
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
      const selected = editorWord(view.editor, view.file);
      if (selected) return selected;
    }
    const selection = doc.getSelection();
    if (selection && !selection.isCollapsed) this.capture(doc);
    return selection && (!selection.isCollapsed || this.inOverlay(doc))
      ? this.recent.get(doc)
      : undefined;
  }
}
