import {
  FuzzySuggestModal,
  Modal,
  Notice,
  Platform,
  SecretComponent,
  type App,
  type Setting,
} from "obsidian";
import type { Ai } from "./ai";
import { secretId } from "./ai/chatgpt/oauth";
import { AiError } from "./ai/formats";
import {
  addressOf,
  addressProblem,
  connectionName,
  editableAddress,
  optionalKey,
  kinds,
  planUsage,
  serviceAddress,
  serviceName,
  services,
  unencrypted,
  type Connection,
  type Kind,
} from "./ai/services";
import { t } from "./i18n";
import { ModelPicker } from "./panel/model-picker";
import type { Settings } from "./settings";

class ChooseService extends FuzzySuggestModal<Kind> {
  constructor(
    app: App,
    private options: Kind[],
    private choose: (kind: Kind) => void,
  ) {
    super(app);
    this.setPlaceholder(t("addAiService"));
  }

  override getItems(): Kind[] {
    return this.options;
  }

  override getItemText(kind: Kind): string {
    return serviceName(kind);
  }

  override onChooseItem(kind: Kind): void {
    this.choose(kind);
  }
}

class PlanWelcome extends Modal {
  override onOpen(): void {
    this.setTitle(t("planInUse"));
    this.contentEl.createEl("a", { text: t("manageUsage"), href: planUsage });
    this.contentEl
      .createDiv({ cls: "modal-button-container" })
      .createEl("button", { text: t("ok"), cls: "mod-cta" })
      .addEventListener("click", () => this.close());
  }
}

/** The other devices use the same name, so a new one would break them. */
function sameKey(connection: Connection): string {
  return `${t("missingKey")} ${t("sameKeyName")} ${connection.secret}`;
}

export class AiSettings {
  private picker?: ModelPicker;
  private servicePicker?: ChooseService;
  private welcome?: PlanWelcome;
  private signingOut = false;

  constructor(
    private app: App,
    private settings: Settings,
    private ai: Ai,
    private redraw: () => void,
    private persist: () => Promise<void>,
  ) {}

  close(): void {
    this.picker?.close();
    this.servicePicker?.close();
    this.welcome?.close();
  }

  pick(row: Setting): void {
    const ready = this.settings.connections.length > 0;
    if (!ready) row.setDesc(t("addServiceFirst"));
    row.addButton((button) =>
      button
        .setButtonText(this.ai.label())
        .setDisabled(!ready)
        .onClick(() => {
          this.picker = new ModelPicker(this.app, this.ai, this.redraw);
          this.picker.open();
        }),
    );
  }

  add(row: Setting): void {
    row.addButton((button) =>
      button.setButtonText(t("addAiService")).onClick(() => {
        const options = kinds.filter(
          (kind) =>
            (kind !== "chatgpt" || Platform.isDesktop) &&
            (kind === "server" ||
              !this.settings.connections.some(
                (connection) => connection.kind === kind,
              )),
        );
        this.servicePicker = new ChooseService(this.app, options, (kind) => {
          let id: string = kind;
          if (kind === "server") {
            let number = 1;
            while (
              this.settings.connections.some(
                ({ id }) => id === `server-${number}`,
              )
            )
              number++;
            id = `server-${number}`;
          }
          this.settings.connections.push({ id, kind });
          this.redraw();
          this.changed(id);
        });
        this.servicePicker.open();
      }),
    );
  }

  connection(row: Setting, connection: Connection): void {
    const { kind, id } = connection;
    if (kind === "chatgpt") this.plan(row);
    if (editableAddress(kind)) {
      this.describeAddress(row, connection);
      this.address(row, connection);
    }
    if (optionalKey(kind)) row.setClass("vocab-duet-server");
    if (services[kind].keyPage || optionalKey(kind)) this.key(row, connection);
    // Its account is on the computer, and the settings are synced.
    if (kind === "chatgpt" && !Platform.isDesktop) return;
    row.addButton((button) =>
      button
        .setButtonText(t("remove"))
        .setDisabled(kind === "chatgpt" && this.signingOut)
        .onClick(async () => {
          if (kind === "chatgpt" && !(await this.signOut(true))) return;
          this.settings.connections = this.settings.connections.filter(
            (other) => other.id !== id,
          );
          this.redraw();
          this.changed(id);
        }),
    );
  }

  private changed(id: string): void {
    this.ai.update(id);
    void this.persist();
  }

  private address(row: Setting, connection: Connection): void {
    if (connection.kind === "server")
      row.addText((input) =>
        input
          .setPlaceholder(t("serviceName"))
          .setValue(connection.name ?? "")
          .onChange((value) => {
            connection.name = value.trim() || undefined;
            row.setName(connectionName(connection));
            this.changed(connection.id);
          }),
      );
    row.addText((input) => {
      input
        .setPlaceholder("http://192.168.0.2:8000/v1")
        .setValue(addressOf(connection))
        .onChange((value) => {
          const address = serviceAddress(connection.kind, value) ?? "";
          if (address !== connection.address) {
            connection.address = address;
            this.changed(connection.id);
          }
          this.describeAddress(row, connection);
        });
      input.inputEl.addEventListener("blur", () => {
        if (addressOf(connection)) input.setValue(addressOf(connection));
      });
    });
  }

  private describeAddress(row: Setting, connection: Connection): void {
    const problem = addressProblem(connection);
    row.setDesc(
      [
        problem && t(problem),
        unencrypted(connection) && t("unencrypted"),
        this.ai.problem(connection) === "missingKey" && sameKey(connection),
        optionalKey(connection.kind) && !connection.secret && t("optionalKey"),
      ]
        .filter(Boolean)
        .join(" "),
    );
  }

  private describeKey(
    row: Setting,
    connection: Connection,
    keyPage: string,
  ): void {
    if (!keyPage) {
      this.describeAddress(row, connection);
    } else if (!this.ai.problem(connection)) {
      row.setDesc(t("keySaved"));
    } else if (connection.secret) {
      row.setDesc(sameKey(connection));
    } else {
      const help = row.descEl.ownerDocument.createDocumentFragment();
      help.append(t("keyStepStart"));
      help.createEl("a", { href: keyPage, text: t("keyPage") });
      help.append(t("keyStepEnd"));
      row.setDesc(help);
    }
  }

  private key(row: Setting, connection: Connection): void {
    const { keyPage } = services[connection.kind];
    this.describeKey(row, connection, keyPage);
    const secret = new SecretComponent(this.app, row.controlEl);
    secret.setValue(connection.secret ?? "").onChange((id) => {
      connection.secret = id === secretId ? undefined : id || undefined;
      if (id && !connection.secret) secret.setValue("");
      this.describeKey(row, connection, keyPage);
      this.changed(connection.id);
    });
  }

  private plan(row: Setting): void {
    if (!Platform.isDesktop) {
      row.setDesc(t("desktopOnly"));
      return;
    }
    const view = this.ai.chatgpt.view();
    if (this.signingOut) {
      row.setDesc(t("signingOut"));
    } else if (view.signingIn) {
      row
        .setDesc(t("finishInBrowser"))
        .addButton((button) =>
          button
            .setButtonText(t("cancel"))
            .onClick(() => this.ai.chatgpt.cancelSignIn()),
        );
    } else if (view.allowed) {
      const desc = row.descEl.ownerDocument.createDocumentFragment();
      desc.append(
        [view.email, t("planInUse")].filter(Boolean).join(" · ") + " · ",
      );
      desc.createEl("a", { text: t("manageUsage"), href: planUsage });
      row.setDesc(desc);
      this.signOutButton(row);
    } else if (view.signedIn) {
      row.setDesc(t("planPermission"));
      this.signInButton(row, "consent");
      this.signOutButton(row);
    } else {
      row.setDesc(t("planDisclosure"));
      this.signInButton(row, "continue");
      if (view.registered) this.signInButton(row, "switch");
    }
  }

  private signOutButton(row: Setting): void {
    row.addButton((button) =>
      button.setButtonText(t("signOut")).onClick(() => this.signOut()),
    );
  }

  private signInButton(
    row: Setting,
    mode: "continue" | "consent" | "switch",
  ): void {
    const label =
      mode === "consent"
        ? "allowPlan"
        : mode === "switch"
          ? "switchAccount"
          : "continueChatgpt";
    row.addButton((button) =>
      button.setButtonText(t(label)).onClick(async () => {
        const signingIn = this.ai.chatgpt.signIn(mode);
        this.redraw();
        try {
          if ((await signingIn) && (await this.ai.chatgpt.welcome())) {
            this.welcome = new PlanWelcome(this.app);
            this.welcome.open();
          }
        } catch (error) {
          new Notice(
            error instanceof AiError ? error.message : t("signInFailed"),
          );
        } finally {
          this.redraw();
        }
      }),
    );
  }

  private async signOut(forget = false): Promise<boolean> {
    if (this.signingOut) return false;
    this.signingOut = true;
    this.redraw();
    try {
      if (!(await this.ai.chatgpt.signOut(forget)))
        new Notice(t("revokeUnconfirmed"));
      return true;
    } catch (error) {
      new Notice(
        error instanceof AiError ? error.message : t("settingsFailed"),
      );
      return false;
    } finally {
      this.signingOut = false;
      this.redraw();
    }
  }
}
