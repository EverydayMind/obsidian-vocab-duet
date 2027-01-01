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
  openBlock,
  recordSave,
  undoState,
  type SaveRecord,
} from "./core/save-plan";
import type { Message } from "./i18n";

const storageKey = "vocab-duet-last-save";
const lf = (text: string) => text.replace(/\r\n/gu, "\n");
const caseKey = (path: string) => path.toLowerCase();

function editorOffset(text: string, length: number): number {
  let offset = 0;
  for (let count = 0; count < length; count++) {
    offset += text.startsWith("\r\n", offset) ? 2 : 1;
  }
  return offset;
}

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
        const name = index === parts.length - 1 ? part.slice(0, -3) : part;
        return !name || name.startsWith(".") || noteName(name) !== name;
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

  private async change(
    file: TFile,
    path: string,
    before: string,
    after: string,
    append: boolean,
    diskBefore = before,
  ): Promise<string> {
    const { vault } = this.app;
    const current = await vault.read(file);
    if (vault.getFileByPath(path) !== file) throw new Conflict();
    const editors = this.editors(file);
    const [view] = editors;
    if (view) {
      if (current !== diskBefore && lf(current) !== lf(before))
        throw new Conflict();
      if (editors.some(({ editor }) => lf(editor.getValue()) !== lf(before))) {
        // Flush only an unambiguous editor so the next preview can reflect its text.
        if (append && editors.length === 1) await view.save();
        throw new Conflict();
      }
      await view.save();
      const flushed = await vault.read(file);
      const buffer = view.editor.getValue();
      const loaded = this.editors(file);
      if (
        vault.getFileByPath(path) !== file ||
        view.file !== file ||
        !loaded.includes(view) ||
        loaded.some(({ editor }) => lf(editor.getValue()) !== lf(before)) ||
        lf(flushed) !== lf(before) ||
        lf(buffer) !== lf(before)
      )
        throw new Conflict();
      const end = view.editor.offsetToPos(buffer.length);
      if (append) view.editor.replaceRange(lf(after.slice(before.length)), end);
      else
        view.editor.replaceRange(
          "",
          view.editor.offsetToPos(editorOffset(buffer, lf(after).length)),
          end,
        );
      await view.save();
    } else {
      if (current !== before) throw new Conflict();
      await vault.process(file, (text) => {
        if (
          vault.getFileByPath(path) !== file ||
          text !== before ||
          this.editors(file).length
        )
          throw new Conflict();
        return after;
      });
    }
    const written = await vault.read(file);
    if (
      (view ? lf(written) !== lf(after) : written !== after) ||
      file.path !== path
    )
      throw new Error("Write verification failed");
    return written;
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
    path: string,
    addition: string,
  ): Promise<Outcome<never>> {
    try {
      const file = this.app.vault.getFileByPath(path);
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
    const { path, before, diskBefore, addition, file } = plan;
    try {
      let written: string;
      if (file && before !== null) {
        written = await this.change(
          file,
          path,
          before,
          before + addition,
          true,
          diskBefore ?? before,
        );
      } else {
        const valid = this.newPath(path);
        if (!valid.ok) return valid;
        await this.folders(path);
        if (this.collides(path)) return failure("collision");
        const created = await this.app.vault.create(path, addition);
        written = await this.app.vault.read(created);
        if (written !== addition || created.path !== path)
          throw new Error("Write verification failed");
      }
      this.app.saveLocalStorage(
        storageKey,
        recordSave(path, before, written, Date.now()),
      );
      return success(path);
    } catch (error) {
      return error instanceof Conflict
        ? failure("changed")
        : await this.writeProblem(path, addition);
    } finally {
      this.busy = false;
    }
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
    let path = "";
    let removed = "";
    try {
      const record = this.lastSave();
      if (!record) return failure("noUndo");
      path = record.path;
      const file = this.app.vault.getFileByPath(path);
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
          this.editors(file).some(
            ({ editor }) => lf(editor.getValue()) !== lf(current),
          )
        )
          return failure("undoChanged");
        await this.app.fileManager.trashFile(file);
        if (this.app.vault.getFileByPath(path))
          throw new Error("Trash verification failed");
      } else {
        await this.change(file, path, current, state.text, false);
      }
      this.app.saveLocalStorage(storageKey, null);
      return success(path);
    } catch (error) {
      return error instanceof Conflict
        ? failure("undoChanged")
        : await this.writeProblem(path, removed);
    } finally {
      this.busy = false;
    }
  }
}
