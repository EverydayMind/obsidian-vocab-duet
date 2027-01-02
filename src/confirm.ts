import { Modal, type App } from "obsidian";
import { t } from "./i18n";

export interface Question {
  title: string;
  about: string;
  /** Long text that the person can read before answering. */
  details?: string;
  accept: string;
  warning?: boolean;
}

export class Confirm extends Modal {
  private accepted = false;

  constructor(
    app: App,
    private question: Question,
    private done: (accepted: boolean) => void,
  ) {
    super(app);
  }

  override onOpen(): void {
    const { title, about, details, accept, warning } = this.question;
    this.setTitle(title);
    this.contentEl.createEl("p", { text: about });
    if (details !== undefined)
      this.contentEl.createEl("pre", {
        text: details,
        cls: "vocab-duet-details",
        attr: { tabindex: "0" },
      });
    const buttons = this.contentEl.createDiv({ cls: "modal-button-container" });
    buttons
      .createEl("button", { text: t("cancel") })
      .addEventListener("click", () => this.close());
    buttons
      .createEl("button", {
        text: accept,
        cls: warning ? "mod-warning" : "mod-cta",
      })
      .addEventListener("click", () => {
        this.accepted = true;
        this.close();
      });
  }

  override onClose(): void {
    this.contentEl.empty();
    this.done(this.accepted);
  }
}
