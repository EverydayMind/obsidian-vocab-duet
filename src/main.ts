import { Notice, Plugin, type Editor } from "obsidian";
import { Ai } from "./ai";
import { http, type Http } from "./ai/http";
import { Confirm, type Question } from "./confirm";
import { pluginName, t } from "./i18n";
import { setLanguageMark } from "./language-mark";
import { Library } from "./library";
import { NoteView } from "./note-view";
import { Controller } from "./panel/controller";
import { PanelView, viewType } from "./panel/view";
import { chosenSpeech } from "./plugins";
import { Saver } from "./save";
import {
  currentNote,
  editorWord,
  SelectedWords,
  type SelectedWord,
} from "./selected-word";
import { readSettings, SettingsTab } from "./settings";
import { Speech } from "./speech";
import { Windows } from "./windows";

export default class VocabDuetPlugin extends Plugin {
  controller!: Controller;
  http: Http = http;
  private questions = new Set<Confirm>();
  private disposed = false;
  private reload = async () => {};

  override async onExternalSettingsChange(): Promise<void> {
    await this.reload();
  }

  override async onload(): Promise<void> {
    const settings = readSettings(await this.loadData());
    let settingsWrite = Promise.resolve();
    const persist = () => {
      const snapshot = {
        ...settings,
        notes: [...settings.notes],
        languages: settings.languages.map((language) => ({ ...language })),
        connections: settings.connections.map((connection) => ({
          ...connection,
        })),
      };
      settingsWrite = settingsWrite
        .then(() => this.saveData(snapshot))
        .catch(() => {
          new Notice(t("settingsFailed"));
        });
      return settingsWrite;
    };
    const { app } = this;
    const { vault, workspace } = app;
    const selected = new SelectedWords(app);
    const windows = new Windows(
      settings,
      (doc) => selected.capture(doc),
      (doc) => selected.forget(doc),
    );
    windows.add(workspace.containerEl.ownerDocument);
    // At the start of Obsidian there are no leaves yet.
    workspace.onLayoutReady(() => {
      if (this.disposed) return;
      workspace.iterateAllLeaves((leaf) =>
        windows.add(leaf.getContainer().doc),
      );
    });
    const library = new Library(app, settings, persist);
    const ai = new Ai(
      app,
      (request) => this.http(request),
      () => settings.connections,
      () => this.controller.settingsChanged(),
      () => (settings.effort === "default" ? undefined : settings.effort),
    );
    const speech = new Speech(
      app,
      this.manifest.id,
      () => chosenSpeech(app, settings.speechPlugin),
      () => windows.documents,
    );
    const confirm = (question: Question, signal?: AbortSignal) =>
      new Promise<boolean>((resolve) => {
        const modal = new Confirm(app, question, (accepted) => {
          this.questions.delete(modal);
          resolve(accepted);
        });
        this.questions.add(modal);
        signal?.addEventListener("abort", () => modal.close(), { once: true });
        modal.open();
      });
    const saver = new Saver(app, (path) =>
      confirm({
        title: t("confirmTrash"),
        about: path,
        accept: t("trash"),
        warning: true,
      }),
    );
    const notes = new NoteView(app, library, speech);
    const controller = (this.controller = new Controller(
      settings,
      library,
      ai,
      saver,
      persist,
      (request, signal) =>
        confirm(
          {
            title: t("confirmSend"),
            about: ai.label(),
            details: request,
            accept: t("send"),
          },
          signal,
        ),
    ));
    this.register(() => {
      this.disposed = true;
      library.dispose();
      controller.dispose();
      ai.dispose();
      for (const question of this.questions) question.close();
      speech.stop();
      notes.dispose();
      windows.dispose();
    });

    this.registerView(
      viewType,
      (leaf) =>
        new PanelView(leaf, controller, speech, ai, () => this.openSettings()),
    );
    this.registerMarkdownPostProcessor((element, ctx) =>
      notes.process(element, ctx),
    );
    const tab = new SettingsTab(
      app,
      this,
      settings,
      ai,
      async () => {
        controller.settingsChanged();
        await persist();
      },
      () => library.scanAll(),
    );
    this.addSettingTab(tab);
    // Another device changed the synced settings.
    this.reload = async () => {
      await settingsWrite;
      const data: unknown = await this.loadData();
      if (this.disposed || !data) return;
      const { connections, notes } = settings;
      Object.assign(settings, readSettings(data));
      const own = notes.filter(
        (path) => !settings.notes.includes(path) && vault.getFileByPath(path),
      );
      settings.notes = [...settings.notes, ...own];
      if (own.length) void persist();
      for (const { id } of connections) ai.update(id);
      windows.update();
      controller.settingsChanged();
      tab.refresh();
    };
    this.registerEvent(
      vault.on("rename", (file, oldPath) => {
        saver.renamed(oldPath, file.path);
        void library
          .renamed(file, oldPath)
          .catch(() => new Notice(t("findFailed")));
        controller.renamed(oldPath, file.path);
        controller.setCurrent(currentNote(app));
      }),
    );
    this.registerEvent(
      vault.on("delete", (file) => {
        void library.moved(file.path).catch(() => new Notice(t("findFailed")));
      }),
    );
    this.registerEvent(
      vault.on("modify", (file) => library.invalidate(file.path)),
    );
    const workspaceChanged = () => {
      controller.setCurrent(currentNote(app));
      speech.verifyLeaf();
    };
    this.registerEvent(workspace.on("layout-change", workspaceChanged));
    this.registerEvent(workspace.on("file-open", workspaceChanged));
    this.registerEvent(workspace.on("active-leaf-change", workspaceChanged));
    this.registerEvent(
      workspace.on("window-open", (_, win) => windows.add(win.document)),
    );
    this.registerEvent(
      workspace.on("window-close", (_, win) => {
        windows.remove(win.document);
        speech.verifyLeaf();
      }),
    );
    const open = () => {
      void this.openPanel();
    };
    const use = (word: SelectedWord) => {
      void controller.useSelected(word);
      open();
    };
    this.addRibbonIcon("languages", pluginName, open);
    this.addCommand({ id: "open", name: t("open"), callback: open });
    this.addCommand({
      id: "use-selected-word",
      name: t("selected"),
      checkCallback: (checking) => {
        const word = selected.get(activeDocument);
        if (word && !checking) use(word);
        return !!word;
      },
    });
    const setLanguage = (editor: Editor) =>
      setLanguageMark(
        app,
        editor,
        settings.languages.map(({ code }) => code),
      );
    this.addCommand({
      id: "set-language",
      name: t("setLanguage"),
      editorCallback: setLanguage,
    });
    this.registerEvent(
      workspace.on("editor-menu", (menu, editor) => {
        if (editor.somethingSelected())
          menu.addItem((item) =>
            item
              .setTitle(t("setLanguage"))
              .setIcon("languages")
              .onClick(() => setLanguage(editor)),
          );
        const word = editorWord(editor);
        if (word)
          menu.addItem((item) =>
            item
              .setTitle(t("selected"))
              .setIcon("languages")
              .onClick(() => use(word)),
          );
      }),
    );
    this.addCommand({
      id: "play-dialogue",
      name: t("playDialogue"),
      checkCallback: (checking) => notes.command("dialogue", checking),
    });
    this.addCommand({
      id: "play-word",
      name: t("playWordOrPassage"),
      checkCallback: (checking) => notes.command("word", checking),
    });
    this.addCommand({
      id: "stop",
      name: t("stop"),
      callback: () => speech.stop(),
    });
    const toggle = (key: "showTranslations" | "showReadings") => {
      settings[key] = !settings[key];
      windows.update();
      void persist();
    };
    this.addCommand({
      id: "toggle-translations",
      name: t("toggleTranslations"),
      callback: () => toggle("showTranslations"),
    });
    this.addCommand({
      id: "toggle-readings",
      name: t("toggleReadings"),
      callback: () => toggle("showReadings"),
    });
    this.addCommand({
      id: "undo-save",
      name: t("undoSave"),
      callback: async () => {
        const message = await controller.undo();
        if (message) new Notice(t(message));
      },
    });
  }

  private openSettings(): void {
    const { setting } = this.app as typeof this.app & {
      setting: { open(): void; openTabById(id: string): void };
    };
    setting.open();
    setting.openTabById(this.manifest.id);
  }

  private async openPanel(): Promise<void> {
    const { workspace } = this.app;
    let leaf = workspace.getLeavesOfType(viewType)[0];
    if (!leaf) {
      leaf = workspace.getRightLeaf(false) ?? undefined;
      if (!leaf) return;
      await leaf.setViewState({ type: viewType, active: true });
    }
    await workspace.revealLeaf(leaf);
  }
}
