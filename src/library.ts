import { TFile, type App, type TAbstractFile } from "obsidian";
import { queryKey } from "./core/languages";
import { readNote, type SavedBlock } from "./core/note-format";
import type { LanguageCode } from "./core/types";
import type { Settings } from "./settings";

export interface Match {
  file: TFile;
  blocks: SavedBlock[];
}
interface Cached {
  file: TFile;
  mtime: number;
  blocks: SavedBlock[];
}

export class Library {
  private cache = new Map<string, Cached>();
  private disposed = false;

  constructor(
    private app: App,
    private settings: Settings,
    private persist: () => Promise<void>,
  ) {}

  dispose(): void {
    this.disposed = true;
  }

  invalidate(path: string): void {
    this.cache.delete(path);
  }

  /** False only if Obsidian knows the note and found no callout in it. */
  private hasCallout(file: TFile): boolean {
    const cache = this.app.metadataCache.getFileCache(file);
    return !cache || !!cache.sections?.some(({ type }) => type === "callout");
  }

  async blocks(file: TFile): Promise<SavedBlock[]> {
    const {
      path,
      stat: { mtime },
    } = file;
    const existing = this.cache.get(path);
    if (existing?.file === file && existing.mtime === mtime)
      return existing.blocks;
    const blocks = readNote(await this.app.vault.read(file));
    if (file.path === path && file.stat.mtime === mtime)
      this.cache.set(path, { file, mtime, blocks });
    return blocks;
  }

  async find(language: LanguageCode, query: string): Promise<Match[]> {
    const { vault } = this.app;
    const folders = this.settings.languages.map(({ folder }) => folder);
    const files = new Set(
      vault
        .getMarkdownFiles()
        .filter(
          (file) =>
            folders.some(
              (folder) => !folder || file.path.startsWith(folder + "/"),
            ) && this.hasCallout(file),
        ),
    );
    for (const path of this.settings.notes) {
      const file = vault.getFileByPath(path);
      if (file?.extension.toLowerCase() === "md") files.add(file);
    }
    const key = queryKey(query);
    const matches: Match[] = [];
    for (const file of files) {
      let saved: SavedBlock[];
      try {
        saved = await this.blocks(file);
      } catch (error) {
        // A note that was deleted in the meantime has nothing saved.
        if (vault.getFileByPath(file.path) !== file) continue;
        throw error;
      }
      const blocks = saved.filter(
        (block) =>
          block.language === language &&
          block.usage &&
          (queryKey(block.query) === key || queryKey(block.usage.word) === key),
      );
      if (blocks.length) matches.push({ file, blocks });
    }
    return matches.filter(
      ({ file }) => vault.getFileByPath(file.path) === file,
    );
  }

  async remember(path: string): Promise<void> {
    this.invalidate(path);
    if (!this.settings.notes.includes(path)) {
      this.settings.notes.push(path);
      await this.persist();
    }
  }

  async moved(oldPath: string, newPath?: string): Promise<void> {
    const includes = (path: string) =>
      path === oldPath || path.startsWith(oldPath + "/");
    const relocate = (path: string) =>
      newPath === undefined ? [] : [newPath + path.slice(oldPath.length)];
    for (const [path, cached] of this.cache) {
      if (!includes(path)) continue;
      this.cache.delete(path);
      const [destination] = relocate(path);
      if (destination !== undefined && cached.file.path === destination)
        this.cache.set(destination, cached);
    }
    let changed = false;
    if (this.settings.notes.some(includes)) {
      this.settings.notes = [
        ...new Set(
          this.settings.notes.flatMap((path) =>
            includes(path) ? relocate(path) : [path],
          ),
        ),
      ];
      changed = true;
    }
    // A deleted folder stays the chosen one; the next save creates it again.
    if (newPath !== undefined) {
      for (const language of this.settings.languages) {
        if (!includes(language.folder)) continue;
        language.folder = newPath + language.folder.slice(oldPath.length);
        changed = true;
      }
    }
    if (changed) await this.persist();
  }

  renamed(file: TAbstractFile, oldPath: string): Promise<void> {
    return this.moved(oldPath, file.path);
  }

  async scanAll(): Promise<void> {
    const known = new Set(this.settings.notes);
    for (const file of this.app.vault.getMarkdownFiles()) {
      if (
        file instanceof TFile &&
        !known.has(file.path) &&
        this.hasCallout(file) &&
        (await this.blocks(file)).some(
          ({ usage, dialogues }) => usage || dialogues.length,
        ) &&
        !this.settings.notes.includes(file.path)
      ) {
        this.settings.notes.push(file.path);
      }
      await new Promise<void>((resolve) => {
        window.setTimeout(resolve, 0);
      });
      if (this.disposed) return;
    }
    await this.persist();
  }
}
