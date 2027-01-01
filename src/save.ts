import {
  MarkdownView,
  normalizePath,
  TFolder,
  type App,
  type TFile,
} from "obsidian";
import {
  additionFor,
  noteName,
  validFolder,
  openBlock,
  recordSave,
  undoState,
  type SaveRecord,
} from "./core/save-plan";
import type { Message } from "./i18n";

const storageKey = "vocab-duet-last-save";
const lf = (text: string) => text.replace(/\r\n/gu, "\n");
const caseKey = (path: string) => path.toLowerCase();

export interface SavePlan {
  path: string;
  file: TFile | null;
  before: string | null;
  diskBefore: string | null;
  addition: string;
}

export type Outcome<T> =
  { ok: true; value: T } | { ok: false; problem: Message };
const success = <T>(value: T): Outcome<T> => ({ ok: true, value });
const failure = (problem: Message): Outcome<never> => ({ ok: false, problem });
class Conflict extends Error {}

/** Where a note is after it, or a folder above it, got another path. */
export function movedPath(
  path: string,
  oldPath: string,
  newPath: string,
): string {
  return path === oldPath || path.startsWith(oldPath + "/")
    ? newPath + path.slice(oldPath.length)
    : path;
}

export class Saver {
  private busy = false;

  constructor(
    private app: App,
    private confirmTrash: (path: string) => Promise<boolean>,
  ) {}

  private collides(path: string): boolean {
    const key = caseKey(path);
    return this.app.vault
      .getAllLoadedFiles()
      .some((file) => caseKey(file.path) === key);
  }

  private newPath(input: string): Outcome<string> {
    const raw = input.split("/");
    const path = normalizePath(input);
    const parts = path.split("/");
    const config = caseKey(normalizePath(this.app.vault.configDir));
    if (
      raw.some((part) => !part || part.startsWith(".")) ||
      !/\.md$/iu.test(path) ||
      parts.some((part, index) => {
        if (index === parts.length - 1) {
          const name = part.slice(0, -3);
          return !name || noteName(name) !== name;
        }
        const folder = parts.slice(0, index + 1).join("/");
        return (
          part.startsWith(".") ||
          (!validFolder(part) && !this.app.vault.getAbstractFileByPath(folder))
        );
      }) ||
      caseKey(path) === config ||
      caseKey(path).startsWith(config + "/")
    )
      return failure("badPath");
    if (this.collides(path)) return failure("collision");
    return success(path);
  }

  async plan(
    path: string,
    create: boolean,
    block: string,
  ): Promise<Outcome<SavePlan>> {
    if (create) {
      const result = this.newPath(path);
      return result.ok
        ? success({
            path: result.value,
            file: null,
            before: null,
            diskBefore: null,
            addition: additionFor("", block),
          })
        : result;
    }
    const file = this.app.vault.getFileByPath(path);
    if (file?.extension.toLowerCase() !== "md") return failure("missing");
    try {
      const diskBefore = await this.app.vault.read(file);
      const buffers = this.editors(file).map(({ editor }) => editor.getValue());
      const [buffer] = buffers;
      const before =
        buffer !== undefined &&
        lf(buffer) !== lf(diskBefore) &&
        buffers.every((value) => lf(value) === lf(buffer))
          ? buffer
          : diskBefore;
      const open = openBlock(before);
      return open
        ? failure(open)
        : success({
            path,
            file,
            before,
            diskBefore,
            addition: additionFor(before, block),
          });
    } catch {
      return failure("previewFailed");
    }
  }

  private editors(file: TFile): MarkdownView[] {
    const views: MarkdownView[] = [];
    this.app.workspace.iterateAllLeaves((leaf) => {
      if (leaf.isDeferred) return;
      const view = leaf.view;
      if (
        view instanceof MarkdownView &&
        view.file === file &&
        view.getMode() === "source"
      )
        views.push(view);
    });
    return views;
  }

  /**
   * Writes `after` if the note is still what the preview showed: in the vault
   * and in every editor. One way for open and closed notes: an edit through an
   * editor is written later, and a sync program can be faster.
   */
  private async change(
    file: TFile,
    path: string,
    before: string,
    after: string,
    diskBefore = before,
  ): Promise<void> {
    const { vault } = this.app;
    const check = () => {
      if (
        vault.getFileByPath(path) !== file ||
        this.editors(file).some(
          ({ editor }) => lf(editor.getValue()) !== lf(before),
        )
      )
        throw new Conflict();
    };
    const disk = await vault.read(file);
    check();
    if (disk !== before && disk !== diskBefore) throw new Conflict();
    // The preview showed text that Obsidian has not written yet.
    if (disk !== before) await this.editors(file)[0]?.save();
    await vault.process(file, (text) => {
      check();
      if (text !== before) throw new Conflict();
      return after;
    });
    await this.verify(file, after);
  }

  private async verify(file: TFile, text: string): Promise<void> {
    if ((await this.app.vault.read(file)) !== text)
      throw new Error("Write verification failed");
  }

  private async folders(path: string): Promise<void> {
    const parts = path.split("/").slice(0, -1);
    let parent = "";
    for (const part of parts) {
      parent += (parent ? "/" : "") + part;
      const existing = this.app.vault.getAbstractFileByPath(parent);
      if (existing instanceof TFolder) continue;
      if (existing || this.collides(parent)) throw new Conflict();
      await this.app.vault.createFolder(parent);
    }
  }

  private async writeProblem(
    file: TFile | null,
    addition: string,
  ): Promise<Outcome<never>> {
    try {
      const present =
        !!file &&
        lf(await this.app.vault.read(file)).includes(lf(addition).trim());
      return failure(present ? "writePresent" : "writeAbsent");
    } catch {
      return failure("writeUnknown");
    }
  }

  async save(plan: SavePlan): Promise<Outcome<string>> {
    if (this.busy) return failure("saveBusy");
    this.busy = true;
    const { path, before, diskBefore, addition } = plan;
    const after = (before ?? "") + addition;
    let { file } = plan;
    try {
      if (file && before !== null) {
        await this.change(file, path, before, after, diskBefore ?? before);
      } else {
        const valid = this.newPath(path);
        if (!valid.ok) return valid;
        await this.folders(path);
        if (this.collides(path)) return failure("collision");
        file = await this.app.vault.create(path, after);
        await this.verify(file, after);
      }
      // The note can have been renamed while it was written.
      this.app.saveLocalStorage(
        storageKey,
        recordSave(file.path, before, after, Date.now()),
      );
      return success(file.path);
    } catch (error) {
      return error instanceof Conflict
        ? failure("changed")
        : await this.writeProblem(
            file ?? this.app.vault.getFileByPath(path),
            addition,
          );
    } finally {
      this.busy = false;
    }
  }

  /** The last save can still be undone after its note was renamed. */
  renamed(oldPath: string, newPath: string): void {
    const record = this.lastSave();
    const path = record && movedPath(record.path, oldPath, newPath);
    if (path && path !== record.path)
      this.app.saveLocalStorage(storageKey, { ...record, path });
  }

  private lastSave(): SaveRecord | undefined {
    const record = this.app.loadLocalStorage(
      storageKey,
    ) as Partial<SaveRecord> | null;
    if (
      record &&
      typeof record.path === "string" &&
      typeof record.created === "boolean" &&
      typeof record.lengthBefore === "number" &&
      Number.isSafeInteger(record.lengthBefore) &&
      record.lengthBefore >= 0 &&
      typeof record.before === "string" &&
      typeof record.after === "string" &&
      typeof record.savedAt === "number"
    )
      return record as SaveRecord;
  }

  async undo(): Promise<Outcome<string | null>> {
    if (this.busy) return failure("saveBusy");
    this.busy = true;
    let file: TFile | null = null;
    let removed = "";
    try {
      const record = this.lastSave();
      if (!record) return failure("noUndo");
      const path = record.path;
      file = this.app.vault.getFileByPath(path);
      const current = file ? await this.app.vault.read(file) : null;
      const state = undoState(record, current);
      if (!file || current === null || state.state === "missing")
        return failure("missing");
      if (
        state.state !== "ready" ||
        this.editors(file).some(
          ({ editor }) => lf(editor.getValue()) !== lf(current),
        )
      )
        return failure("undoChanged");
      removed = current.slice(state.text.length);
      if (record.created) {
        if (!(await this.confirmTrash(path))) return success(null);
        if (this.app.vault.getFileByPath(path) !== file)
          return failure("missing");
        if (
          undoState(record, await this.app.vault.read(file)).state !==
            "ready" ||
          this.app.vault.getFileByPath(path) !== file ||
          this.editors(file).some(
            ({ editor }) => lf(editor.getValue()) !== lf(current),
          )
        )
          return failure("undoChanged");
        await this.app.fileManager.trashFile(file);
        if (this.app.vault.getFileByPath(file.path) === file)
          throw new Error("Trash verification failed");
      } else {
        await this.change(file, path, current, state.text);
      }
      this.app.saveLocalStorage(storageKey, null);
      return success(file.path);
    } catch (error) {
      return error instanceof Conflict
        ? failure("undoChanged")
        : await this.writeProblem(file, removed);
    } finally {
      this.busy = false;
    }
  }
}
