import { Notice, Plugin } from "obsidian";
import { Ai } from "./ai";
import { ConfirmTrash } from "./confirm-trash";
import { pluginName, t } from "./i18n";
import { Library } from "./library";
import { NoteView } from "./note-view";
import { Controller } from "./panel/controller";
import { PanelView, viewType } from "./panel/view";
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
  private trashModal?: ConfirmTrash;
  private disposed = false;

  override async onload(): Promise<void> {
    const settings = readSettings(await this.loadData());
    let settingsWrite = Promise.resolve();
    const persist = () => {
      const snapshot = {
        ...settings,
        notes: [...settings.notes],
        languages: settings.languages.map((language) => ({ ...language })),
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
    const ai = new Ai(app, this.manifest.id, () => settings.aiPlugin);
    const speech = new Speech(
      app,
      this.manifest.id,
      () => settings.speechPlugin,
      () => windows.documents,
    );
    const saver = new Saver(
      app,
      (path) =>
        new Promise<boolean>((resolve) => {
          this.trashModal = new ConfirmTrash(app, path, (approved) => {
            this.trashModal = undefined;
            resolve(approved);
          });
          this.trashModal.open();
        }),
    );
    const notes = new NoteView(app, library, speech);
    const controller = (this.controller = new Controller(
      settings,
      library,
      ai,
      saver,
      persist,
    ));
    this.register(() => {
      this.disposed = true;
      library.dispose();
      controller.dispose();
      this.trashModal?.close();
      speech.stop();
      notes.dispose();
      windows.dispose();
    });

    this.registerView(
      viewType,
      (leaf) => new PanelView(leaf, controller, speech),
    );
    this.registerMarkdownPostProcessor((element, ctx) =>
      notes.process(element, ctx),
    );
    this.addSettingTab(
      new SettingsTab(
        app,
        this,
        settings,
        async () => {
          controller.settingsChanged();
          await persist();
          await controller.refreshConnection();
        },
        () => library.scanAll(),
      ),
    );
    this.registerEvent(
      vault.on("rename", (file, oldPath) => {
        ai.moved(file);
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
        ai.moved(file);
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
    this.registerEvent(
      workspace.on("editor-menu", (menu, editor, info) => {
        const word = editorWord(editor, info.file);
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
      name: t("playWord"),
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

  private async openPanel(): Promise<void> {
    const { workspace } = this.app;
    let leaf = workspace.getLeavesOfType(viewType)[0];
    if (!leaf) {
      leaf = workspace.getRightLeaf(false) ?? undefined;
      if (!leaf) return;
      await leaf.setViewState({ type: viewType, active: true });
    } else {
      void this.controller.refreshConnection();
    }
    await workspace.revealLeaf(leaf);
  }
}
