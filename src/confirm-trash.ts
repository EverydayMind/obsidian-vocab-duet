import { Modal, type App } from "obsidian";
import { t } from "./i18n";

export class ConfirmTrash extends Modal {
  private approved = false;

  constructor(
    app: App,
    private path: string,
    private done: (approved: boolean) => void,
  ) {
    super(app);
  }

  override onOpen(): void {
    this.setTitle(t("confirmTrash"));
    this.contentEl.createEl("p", { text: this.path });
    const buttons = this.contentEl.createDiv({ cls: "modal-button-container" });
    buttons
      .createEl("button", { text: t("cancel") })
      .addEventListener("click", () => this.close());
    buttons
      .createEl("button", { text: t("trash"), cls: "mod-warning" })
      .addEventListener("click", () => {
        this.approved = true;
        this.close();
      });
  }

  override onClose(): void {
    this.contentEl.empty();
    this.done(this.approved);
  }
}
