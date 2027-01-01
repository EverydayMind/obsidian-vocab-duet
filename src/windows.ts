import type { Settings } from "./settings";

export class Windows {
  private listeners = new Map<Document, () => void>();

  constructor(
    private settings: Settings,
    private capture: (doc: Document) => void,
    private forget: (doc: Document) => void,
  ) {}

  get documents(): Iterable<Document> {
    return this.listeners.keys();
  }

  add(doc: Document): void {
    if (this.listeners.has(doc)) return;
    const capture = () => this.capture(doc);
    doc.addEventListener("selectionchange", capture);
    doc.addEventListener("focusin", capture);
    this.listeners.set(doc, () => {
      doc.removeEventListener("selectionchange", capture);
      doc.removeEventListener("focusin", capture);
    });
    this.update();
  }

  update(): void {
    for (const doc of this.documents) {
      doc.body.classList.toggle(
        "vocab-duet-hide-translations",
        !this.settings.showTranslations,
      );
      doc.body.classList.toggle(
        "vocab-duet-hide-readings",
        !this.settings.showReadings,
      );
    }
  }

  remove(doc: Document): void {
    this.listeners.get(doc)?.();
    this.listeners.delete(doc);
    doc.body.classList.remove(
      "vocab-duet-hide-translations",
      "vocab-duet-hide-readings",
    );
    this.forget(doc);
  }

  dispose(): void {
    for (const doc of this.documents) this.remove(doc);
  }
}
