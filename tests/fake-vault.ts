import type { App, TFile as VaultFile } from "obsidian";
import { vi } from "vitest";
import { MarkdownView, TFile, TFolder } from "./obsidian-stub";

/** The stub has only the fields that the plugin reads. */
export function asFile(file: TFile): VaultFile {
  return file as unknown as VaultFile;
}

export function fakeVault() {
  const entries = new Map<string, TFile | TFolder>();
  const content = new Map<TFile, string>();
  const local = new Map<string, unknown>();
  const leaves: { view: MarkdownView; isDeferred: boolean }[] = [];
  const callouts = new Set<TFile>();
  /** Notes that Obsidian has read and found no callout in. */
  const plain = new Set<TFile>();
  const state: {
    beforeProcess?: (file: TFile) => void;
    afterWrite?: (file: TFile) => void;
  } = {};
  function writeNote(file: TFile, text: string): void {
    content.set(file, text);
    file.stat.mtime++;
  }
  function create(path: string, text: string): TFile {
    if (entries.has(path)) throw new Error("Path exists");
    const file = new TFile(path);
    entries.set(path, file);
    content.set(file, text);
    return file;
  }
  function getFileByPath(path: string): TFile | null {
    const item = entries.get(path);
    return item instanceof TFile ? item : null;
  }
  function readContent(file: TFile): string {
    const text = content.get(file);
    if (text === undefined) throw new Error("File missing");
    return text;
  }
  function remove(path: string): void {
    const item = entries.get(path);
    if (item instanceof TFile) content.delete(item);
    entries.delete(path);
  }
  function rename(from: string, to: string): void {
    for (const [path, item] of [...entries]) {
      if (path !== from && !path.startsWith(from + "/")) continue;
      entries.delete(path);
      item.path = to + path.slice(from.length);
      entries.set(item.path, item);
    }
  }
  function open(
    file: TFile,
    buffer = readContent(file).replace(/\r\n/gu, "\n"),
    isDeferred = false,
  ): MarkdownView {
    const view = new MarkdownView(file, buffer, (text) =>
      writeNote(file, text),
    );
    leaves.push({ view, isDeferred });
    return view;
  }
  const read = vi.fn(async (file: TFile) => readContent(file));
  const process = vi.fn(
    async (file: TFile, transform: (text: string) => string) => {
      state.beforeProcess?.(file);
      const before = readContent(file).replace(/\r\n/gu, "\n");
      const text = transform(readContent(file));
      writeNote(file, text);
      // Obsidian loads the new text into every editor without unsaved changes.
      for (const { view, isDeferred } of leaves)
        if (!isDeferred && view.file === file && view.buffer === before)
          view.buffer = text.replace(/\r\n/gu, "\n");
      state.afterWrite?.(file);
      return text;
    },
  );
  const trashFile = vi.fn(async (file: TFile) => remove(file.path));
  const registry = {
    plugins: Object.create(null) as Record<string, unknown>,
    enabledPlugins: new Set<string>(),
  };
  const app = {
    vault: {
      configDir: ".obsidian",
      getFileByPath,
      read,
      process,
      getMarkdownFiles: () =>
        [...content.keys()].filter(
          (file) => file.extension.toLowerCase() === "md",
        ),
      getAllLoadedFiles: () => [...entries.values()],
      getAbstractFileByPath: (path: string) => entries.get(path),
      create: async (path: string, text: string) => {
        const file = create(path, text);
        state.afterWrite?.(file);
        return file;
      },
      createFolder: async (path: string) => {
        entries.set(path, new TFolder(path));
      },
    },
    fileManager: { trashFile },
    workspace: {
      iterateAllLeaves: (iterate: (leaf: (typeof leaves)[number]) => void) =>
        leaves.forEach(iterate),
    },
    metadataCache: {
      getFileCache: (file: TFile) =>
        callouts.has(file)
          ? { sections: [{ type: "callout" }] }
          : plain.has(file)
            ? { sections: [{ type: "paragraph" }] }
            : null,
    },
    loadLocalStorage: (key: string) => local.get(key) ?? null,
    saveLocalStorage: (key: string, value: unknown) => local.set(key, value),
    plugins: registry,
  } as unknown as App;

  return {
    app,
    callouts,
    plain,
    create,
    entries,
    leaves,
    local,
    open,
    process,
    read,
    readContent,
    registry,
    remove,
    rename,
    state,
    trashFile,
    writeNote,
  };
}
