import {
  FuzzySuggestModal,
  ItemView,
  Notice,
  type App,
  type TFile,
  type WorkspaceLeaf,
} from "obsidian";
import type { Ai } from "../ai";
import {
  connectionName,
  destination,
  planUsage,
  unencrypted,
} from "../ai/services";
import { ModelPicker } from "./model-picker";
import { languageName } from "../core/languages";
import { sceneIcon } from "../core/scenes";
import { pluginName, saveLabel, secondsLabel, t, uiLocale } from "../i18n";
import { currentNote } from "../selected-word";
import type { Speech } from "../speech";
import {
  action,
  check,
  clipboardButton,
  currentLabel,
  drawDraft,
  drawSaved,
  labeled,
} from "./content";
import type { Controller, Target } from "./controller";

export const viewType = "vocab-duet";

class ChooseNote extends FuzzySuggestModal<TFile> {
  constructor(
    app: App,
    private choose: (path: string) => void,
  ) {
    super(app);
    this.setPlaceholder(t("chooseNote"));
  }

  override getItems(): TFile[] {
    return this.app.vault.getMarkdownFiles();
  }

  override getItemText(file: TFile): string {
    return file.path;
  }

  override onChooseItem(file: TFile): void {
    this.choose(file.path);
  }
}

const focusable = "button, input, select, textarea, summary, a, [tabindex]";

function sameControl(a: Element, b: Element): boolean {
  return (
    a.tagName === b.tagName &&
    a.textContent === b.textContent &&
    ["aria-label", "type", "value"].every(
      (name) => a.getAttribute(name) === b.getAttribute(name),
    )
  );
}

/** Drawing replaces the controls, so the one in use gets its focus back. */
function keepFocus(panel: HTMLElement, draw: () => void): void {
  const active = panel.ownerDocument.activeElement;
  const section = panel.contains(active) ? active?.closest("section") : null;
  const same = () =>
    [...(section?.querySelectorAll<HTMLElement>(focusable) ?? [])].filter(
      (element) => active && sameControl(element, active),
    );
  const index = same().findIndex((element) => element === active);
  draw();
  if (index >= 0 && !active?.isConnected)
    same()[index]?.focus({ preventScroll: true });
}

let panelCount = 0;
export class PanelView extends ItemView {
  private unsubscribe?: () => void;
  private chooser?: ChooseNote;
  private picker?: ModelPicker;
  private timer = 0;
  private radioName = `vocab-duet-target-${++panelCount}`;

  constructor(
    leaf: WorkspaceLeaf,
    private controller: Controller,
    private speech: Speech,
    private ai: Ai,
    private openSettings: () => void,
  ) {
    super(leaf);
  }

  override getViewType(): string {
    return viewType;
  }
  override getDisplayText(): string {
    return pluginName;
  }
  override getIcon(): string {
    return "languages";
  }

  override async onOpen(): Promise<void> {
    this.contentEl.empty();
    const panel = this.contentEl.createDiv({ cls: "vocab-duet-panel" });
    const section = (name: string) =>
      panel.createEl("section", { cls: `vocab-duet-${name}` });
    const search = section("search");
    const word = labeled(search, t("word")).createEl("input", { type: "text" });
    const problem = search.createDiv({ attr: { role: "status" } });
    const language = labeled(search, t("language")).createEl("select");
    const find = () => {
      void this.controller.find();
    };
    word.addEventListener("input", () => this.controller.setWord(word.value));
    word.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.isComposing) {
        event.preventDefault();
        find();
      }
    });
    language.addEventListener("change", () => {
      void this.controller.setLanguage(language.value);
    });
    action(search, t("find"), find);
    const saved = section("saved");
    const request = section("request");
    const requestOptions = request.createDiv();
    const pasteArea = request.createDiv();
    const paste = labeled(pasteArea, t("paste")).createEl("textarea");
    paste.addEventListener("input", () => {
      this.controller.pasted = paste.value;
    });
    action(pasteArea, t("check"), () => {
      void this.controller.checkAnswer();
    });
    const draft = section("draft");
    const save = section("save");
    const targets = save.createDiv();
    const pathField = labeled(save, t("newPath"));
    const path = pathField.createEl("input", { type: "text" });
    path.addEventListener("input", () => {
      void this.controller.setNewPath(path.value);
    });
    const preview = save.createDiv();
    panel.tabIndex = -1;
    const top = action(panel, t("backToTop"), () => {
      this.contentEl.scrollTop = 0;
      // The next Tab starts at the top too.
      panel.focus({ preventScroll: true });
    });

    const addLink = (parent: HTMLElement, note: string) =>
      this.link(parent, note);
    const drawn = new Map<HTMLElement, unknown[]>();
    /** Drawing takes the text that is typed in a field, so only if needed. */
    const stale = (parent: HTMLElement, ...values: unknown[]) => {
      const before = drawn.get(parent);
      drawn.set(parent, values);
      return !before || values.some((value, index) => value !== before[index]);
    };
    const draw = () => {
      const control = this.controller;
      if (word.value !== control.word) word.value = control.word;
      const codes = control.languages;
      if (stale(language, codes.join(","))) {
        language.empty();
        for (const code of codes)
          language.createEl("option", {
            value: code,
            text: languageName(code, uiLocale()),
          });
      }
      language.value = control.language;
      problem.setText(control.queryProblem ? t(control.queryProblem) : "");
      if (stale(saved, control.findState, control.matches, control.language))
        drawSaved(saved, control, this.speech, addLink);
      this.drawRequest(requestOptions);
      request.hidden = !control.query && !control.running;
      pasteArea.hidden = !control.pasteOpen || !control.query;
      if (paste.value !== control.pasted) paste.value = control.pasted;
      const { raw, editing } = control;
      const rows = control.draft?.rows;
      if (stale(draft, rows, raw, editing, editing?.problem))
        drawDraft(draft, control, this.speech);
      save.hidden = !control.draft?.rows.length && !control.savedPath;
      this.drawTargets(targets);
      pathField.hidden = control.target !== "new";
      if (path.value !== control.newPath) path.value = control.newPath;
      this.drawPreview(preview);
      const found = control.findState === "ready" && control.matches.length;
      top.hidden = !found && !control.draft && raw === undefined;
      this.speech.updateHighlights(panel);
    };
    this.unsubscribe = this.controller.subscribe(() => keepFocus(panel, draw));
    this.controller.setCurrent(currentNote(this.app));
    draw();
  }

  override async onClose(): Promise<void> {
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    this.chooser?.close();
    this.picker?.close();
    window.clearInterval(this.timer);
    this.contentEl.empty();
  }

  private link(parent: HTMLElement, path: string): void {
    const link = parent.createEl("a", {
      text: path,
      cls: "internal-link",
      attr: { href: "#" },
    });
    link.addEventListener("click", (event) => {
      event.preventDefault();
      const file = this.app.vault.getFileByPath(path);
      if (file)
        void this.app.workspace
          .getLeaf(event.ctrlKey || event.metaKey)
          .openFile(file);
      else new Notice(t("missing"));
    });
  }

  private drawRequest(parent: HTMLElement): void {
    const control = this.controller;
    const knownOpen = parent.querySelector("details")?.open ?? false;
    window.clearInterval(this.timer);
    parent.empty();
    parent.createEl("h4", { text: t("request") });
    const connections = this.ai.connections();
    const connection = this.ai.selection()?.connection;
    const unavailable = connection && this.ai.problem(connection);
    if (connections.length) {
      const model = parent.createDiv({ cls: "vocab-duet-model" });
      action(model, this.ai.label(), () => {
        this.picker = new ModelPicker(this.app, this.ai);
        this.picker.open();
      });
      if (connection) {
        if (unavailable) {
          model.createDiv({
            text: `${connectionName(connection)} · ${t(unavailable)}`,
          });
        } else if (connection.kind === "chatgpt") {
          const status = model.createDiv({ text: t("planInUse") + " · " });
          status.createEl("a", { text: t("manageUsage"), href: planUsage });
        } else {
          model.createDiv({ text: destination(connection) });
          if (unencrypted(connection))
            model.createDiv({ text: t("unencrypted") });
        }
      }
    }
    const size = labeled(parent, t("size")).createEl("select");
    for (const value of ["quick", "full"] as const)
      size.createEl("option", { value, text: t(value) });
    size.value = control.size;
    size.addEventListener("change", () => {
      void control.setSize(size.value === "full" ? "full" : "quick");
    });
    const known = control.sendable;
    if (known.length) {
      check(parent, t("known"), control.includeKnown, (value) => {
        void control.setIncludeKnown(value);
      });
      if (control.includeKnown) {
        const details = parent.createEl("details");
        details.open = knownOpen;
        details.createEl("summary", { text: t("knownDetails") });
        const list = details.createEl("ol");
        for (const { usage, dialogues } of known) {
          const item = list.createEl("li", {
            text: `${usage.word} ${usage.pos} "${usage.meaning}" (${dialogues.length})`,
          });
          const situations = item.createEl("ul");
          for (const dialogue of dialogues)
            situations.createEl("li", {
              text: [sceneIcon(dialogue.scene), dialogue.situation]
                .filter(Boolean)
                .join(" "),
            });
        }
      }
    }
    const buttons = parent.createDiv({ cls: "vocab-duet-actions" });
    if (
      unavailable ||
      (!connection && connections.every((item) => this.ai.problem(item)))
    )
      action(
        buttons,
        t(connections.length ? "openSettings" : "connectAi"),
        this.openSettings,
      );
    else if (connection)
      action(buttons, t("make"), () => {
        void control.generate();
      }).disabled =
        control.running || !control.query || control.findState === "loading";
    if (control.query && control.findState !== "loading")
      clipboardButton(buttons, t("copyRequest"), () => control.copyRequest());
    action(buttons, t("paste"), () => {
      control.togglePaste();
      if (control.pasteOpen)
        this.contentEl
          .querySelector<HTMLTextAreaElement>(".vocab-duet-request textarea")
          ?.focus();
    });
    if (control.running) {
      buttons.createSpan({ text: t("running"), attr: { role: "status" } });
      this.showTime(buttons);
      action(buttons, t("cancel"), () => control.cancel());
    }
    if (control.requestMessage)
      parent.createDiv({
        text: control.requestMessage,
        attr: { role: "status" },
      });
  }

  /** Outside the status, so that no screen reader announces every second. */
  private showTime(parent: HTMLElement): void {
    const time = parent.createSpan({ cls: "vocab-duet-time" });
    const show = () => time.setText(secondsLabel(this.controller.seconds));
    show();
    this.timer = window.setInterval(show, 1000);
  }

  private drawTargets(parent: HTMLElement): void {
    parent.empty();
    const control = this.controller;
    const radio = (target: Target, label: string, disabled = false) => {
      const field = parent.createEl("label", { cls: "vocab-duet-choice" });
      const input = field.createEl("input", {
        type: "radio",
        value: target,
        attr: { name: this.radioName },
      });
      input.checked = control.target === target;
      input.disabled = disabled;
      input.addEventListener("change", () => {
        void control.selectTarget(target);
        if (target === "other" && !control.otherPath) this.chooseNote();
      });
      field.createSpan({ text: label });
    };
    radio("new", t("newNote"));
    radio("current", currentLabel(control.currentPath), !control.currentPath);
    radio("other", t("otherNote"));
    if (control.target === "other")
      action(parent, t("chooseNote"), () => this.chooseNote());
  }

  private chooseNote(): void {
    this.chooser = new ChooseNote(this.app, (path) => {
      void this.controller.selectTarget("other", path);
    });
    this.chooser.open();
  }

  private drawPreview(parent: HTMLElement): void {
    const control = this.controller;
    const wasOpen = parent.querySelector("details")?.open ?? false;
    parent.empty();
    if (control.path)
      parent.createDiv({ text: control.plan?.path ?? control.path });
    if (control.plan) {
      const details = parent.createEl("details");
      details.open = wasOpen;
      details.createEl("summary", { text: t("addition") });
      details.createEl("pre", {
        text: control.plan.addition,
        cls: "vocab-duet-addition",
      });
    }
    for (const message of [control.saveProblem, control.saveMessage]) {
      if (message)
        parent.createDiv({ text: t(message), attr: { role: "status" } });
    }
    if (control.count) {
      action(parent, saveLabel(control.count), () => {
        void control.save();
      }).disabled = control.saving || !control.plan;
    }
    if (control.savedPath) {
      const result = parent.createDiv({ cls: "vocab-duet-actions" });
      this.link(result, control.savedPath);
      action(result, t("undo"), () => {
        void control.undo().then((message) => {
          if (message) new Notice(t(message));
        });
      });
    }
  }
}
