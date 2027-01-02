import type { DraftRow } from "../core/compare";
import { compareDraft, groupUsages } from "../core/compare";
import {
  cleanQuery,
  detect,
  learningLanguage,
  scriptCheck,
} from "../core/languages";
import { parseMarkup } from "../core/markup";
import { formatGroups } from "../core/note-format";
import { buildRequest, requestAsText } from "../core/prompt";
import { readReply, type Draft } from "../core/reply";
import { noteName } from "../core/save-plan";
import type { Dialogue, LanguageCode, UsageGroup } from "../core/types";
import type { Ai } from "../ai";
import { t, type Message } from "../i18n";
import type { Library, Match } from "../library";
import { movedPath, type SavePlan, type Saver } from "../save";
import type { SelectedWord } from "../selected-word";
import { translationLanguage, type Settings } from "../settings";

export type Target = "new" | "current" | "other";
type FindState = "idle" | "loading" | "ready" | "failed";
export const editFields = [
  "situation",
  "question",
  "questionTranslation",
  "answer",
  "answerTranslation",
] as const;
export type EditFields = Pick<Dialogue, (typeof editFields)[number]>;

interface DraftState {
  value: Draft;
  translation: string;
  asked: number;
  rows: DraftRow[];
}

interface RequestInput {
  query: string;
  language: LanguageCode;
  translation: string;
  known: UsageGroup[];
  request: ReturnType<typeof buildRequest>;
}

export class Controller {
  word = "";
  query = "";
  language: LanguageCode;
  languagePicked = false;
  size: Settings["size"];
  queryProblem?: Message;
  matches: Match[] = [];
  findState: FindState = "idle";
  running = false;
  private started = 0;
  requestMessage = "";
  pasteOpen = false;
  pasted = "";
  raw?: string;
  draft?: DraftState;
  editing?: { index: number; fields: EditFields; problem?: Message };
  target: Target = "new";
  newPath = "";
  currentPath = "";
  otherPath = "";
  plan?: SavePlan;
  saveProblem?: Message;
  saveMessage?: Message;
  savedPath?: string;
  saving = false;

  private editedPath = false;
  private languageBeforeMark?: LanguageCode;
  private createdPath?: string;
  private revision = 0;
  private findRevision = 0;
  private saveRevision = 0;
  private listeners = new Set<() => void>();
  private disposed = false;
  private copyInput?: RequestInput;
  private asking?: AbortController;

  constructor(
    private settings: Settings,
    private library: Pick<Library, "find" | "remember">,
    private ai: Pick<Ai, "generate" | "cancel">,
    private saver: Pick<Saver, "plan" | "save" | "undo">,
    private persist: () => Promise<void>,
    private confirmSend: (
      request: string,
      signal: AbortSignal,
    ) => Promise<boolean>,
  ) {
    this.language = settings.language;
    this.size = settings.size;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    if (!this.disposed) for (const listener of this.listeners) listener();
  }

  dispose(): void {
    this.disposed = true;
    this.asking?.abort();
    this.revision++;
    this.saveRevision++;
    this.ai.cancel();
    this.listeners.clear();
  }

  private reset(): void {
    if (this.running) this.ai.cancel();
    this.asking?.abort();
    this.revision++;
    this.findRevision++;
    this.saveRevision++;
    this.query = "";
    this.editedPath = false;
    this.matches = [];
    this.findState = "idle";
    this.queryProblem = undefined;
    this.requestMessage = "";
    this.raw = undefined;
    this.pasted = "";
    this.pasteOpen = false;
    this.copyInput = undefined;
    this.draft = undefined;
    this.editing = undefined;
    this.plan = undefined;
    this.saveProblem = undefined;
    this.saveMessage = undefined;
    this.savedPath = undefined;
  }

  setWord(word: string): void {
    if (word === this.word) return;
    this.restoreLanguage();
    this.reset();
    this.word = word;
    if (!this.languagePicked)
      this.language = detect(
        word,
        this.language,
        this.languages,
        translationLanguage(this.settings),
      );
    this.notify();
  }

  async useSelected({ text, language }: SelectedWord): Promise<void> {
    const marked = language && learningLanguage(language, this.languages);
    if (marked) {
      this.languageBeforeMark ??= this.language;
      if (text !== this.word || marked !== this.language) this.reset();
      this.word = text;
      this.language = marked;
    } else {
      if (this.restoreLanguage()) this.reset();
      this.setWord(text);
    }
    await this.find();
  }

  private restoreLanguage(): boolean {
    if (!this.languageBeforeMark) return false;
    this.language = this.languages.includes(this.languageBeforeMark)
      ? this.languageBeforeMark
      : this.settings.language;
    this.languageBeforeMark = undefined;
    return true;
  }

  async setLanguage(language: LanguageCode): Promise<void> {
    if (!this.languages.includes(language)) return;
    this.changeLanguage(language);
    await this.persist();
  }

  private changeLanguage(language: LanguageCode): void {
    this.languageBeforeMark = undefined;
    this.languagePicked = true;
    this.language = language;
    this.settings.language = language;
    this.reset();
    this.notify();
  }

  get languages(): string[] {
    return this.settings.languages.map(({ code }) => code);
  }

  private defaultPath(): string {
    const folder = this.settings.languages.find(
      ({ code }) => code === this.language,
    )?.folder;
    return [folder, noteName(this.query) + ".md"].filter(Boolean).join("/");
  }

  settingsChanged(): void {
    this.asking?.abort();
    if (!this.languages.includes(this.language) && this.restoreLanguage())
      this.reset();
    if (!this.languages.includes(this.language)) {
      this.changeLanguage(this.languages[0]!);
      return;
    }
    if (!this.languages.includes(this.settings.language))
      this.settings.language = this.language;
    const path = this.defaultPath();
    if (this.query && !this.editedPath && this.newPath !== path) {
      this.newPath = path;
      if (this.target === "new") {
        void this.refreshPlan();
        return;
      }
    }
    this.notify();
  }

  async setSize(size: Settings["size"]): Promise<void> {
    this.size = size;
    this.settings.size = size;
    this.notify();
    await this.persist();
  }

  setCurrent(path: string): void {
    if (this.currentPath === path) return;
    this.currentPath = path;
    if (this.target === "current") void this.refreshPlan();
    else this.notify();
  }

  renamed(oldPath: string, newPath: string): void {
    const moved = (path: string) => movedPath(path, oldPath, newPath);
    const { path } = this;
    this.otherPath = moved(this.otherPath);
    if (this.query && !this.editedPath) this.newPath = this.defaultPath();
    this.savedPath &&= moved(this.savedPath);
    this.createdPath &&= moved(this.createdPath);
    if (this.path === path) this.notify();
    else void this.refreshPlan();
  }

  async find(): Promise<void> {
    const result = cleanQuery(this.word);
    if (!result.ok) {
      this.queryProblem = result.reason;
      this.notify();
      return;
    }
    const { query } = result;
    const language = this.language;
    const same = this.query === query;
    const find = ++this.findRevision;
    const stillFinding = () => !this.disposed && find === this.findRevision;
    this.query = query;
    this.word = query;
    this.queryProblem = undefined;
    if (!this.languageBeforeMark && this.settings.language !== language) {
      this.settings.language = language;
      void this.persist();
    }
    this.findState = "loading";
    this.notify();
    try {
      const matches = await this.library.find(language, query);
      if (!stillFinding()) return;
      this.matches = matches;
      this.findState = "ready";
      if (!same) {
        if (!this.editedPath) this.newPath = this.defaultPath();
        this.otherPath = matches[0]?.file.path ?? "";
        this.target = this.otherPath ? "other" : "new";
      }
      if (this.draft) {
        this.compare(this.draft);
        await this.refreshPlan();
      }
    } catch {
      if (stillFinding()) {
        this.findState = "failed";
        this.matches = [];
      }
    }
    if (stillFinding()) this.notify();
  }

  /** Keeps what the person chose for rows that stay worth saving. */
  private compare(draft: DraftState): void {
    draft.rows = compareDraft(draft.value, this.known).map((row, index) => {
      const before = draft.rows[index];
      return before && before.status !== "same" && row.status !== "same"
        ? { ...row, selected: before.selected }
        : row;
    });
  }

  get known(): UsageGroup[] {
    return groupUsages(
      this.matches.flatMap(({ blocks }) =>
        blocks.flatMap(({ usage, dialogues }) =>
          usage
            ? [{ usage, dialogues: dialogues.map(({ dialogue }) => dialogue) }]
            : [],
        ),
      ),
    );
  }

  /** New dialogues would take over what a hand-typed usage leaves out. */
  get sendable(): UsageGroup[] {
    return this.known.filter(({ usage }) => usage.pos && usage.meaning);
  }

  get includeKnown(): boolean {
    return this.settings.includeKnown;
  }

  async setIncludeKnown(include: boolean): Promise<void> {
    this.settings.includeKnown = include;
    this.notify();
    await this.persist();
  }

  private input(): RequestInput | undefined {
    if (!this.query || this.findState === "loading") return;
    const { query, language } = this;
    const translation = translationLanguage(this.settings);
    const known = this.includeKnown ? this.sendable : [];
    return {
      query,
      language,
      translation,
      known,
      request: buildRequest({
        query,
        language,
        translation,
        known,
        size: this.size,
      }),
    };
  }

  copyRequest(): string | undefined {
    const input = this.input();
    if (!input) return;
    this.copyInput = input;
    return requestAsText(input.request);
  }

  togglePaste(): void {
    this.pasteOpen = !this.pasteOpen;
    this.notify();
  }

  async checkAnswer(): Promise<void> {
    const input = this.copyInput ?? this.input();
    if (!input) return;
    // The person chose this answer; the other one must not replace it later.
    if (this.running) {
      this.ai.cancel();
      this.revision++;
    }
    await this.accept(this.pasted, input);
    if (this.raw !== undefined) return;
    this.pasteOpen = false;
    this.pasted = "";
    this.notify();
  }

  async generate(): Promise<void> {
    const input = this.input();
    if (!input || this.running) return;
    if (!this.settings.sendWithoutAsking && !(await this.ask(input.request)))
      return;
    const revision = this.revision;
    this.running = true;
    this.started = Date.now();
    this.requestMessage = "";
    this.notify();
    try {
      const result = await this.ai.generate(input.request);
      if (this.disposed || revision !== this.revision) return;
      if (!result.ok) this.requestMessage = result.message;
      else await this.accept(result.text, input, result.truncated);
    } catch {
      if (!this.disposed && revision === this.revision)
        this.requestMessage = t("generationFailed");
    } finally {
      this.running = false;
      this.notify();
    }
  }

  /** The question closes when the word, the model or the settings change. */
  private async ask({
    systemPrompt,
    userPrompt,
  }: RequestInput["request"]): Promise<boolean> {
    this.asking?.abort();
    const asking = (this.asking = new AbortController());
    // What comes from the person is shown first.
    const accepted = await this.confirmSend(
      `${userPrompt}\n\n${systemPrompt}`,
      asking.signal,
    );
    if (this.asking === asking) this.asking = undefined;
    return accepted && !asking.signal.aborted;
  }

  cancel(): void {
    this.ai.cancel();
  }

  get seconds(): number {
    return Math.max(0, Math.floor((Date.now() - this.started) / 1000));
  }

  private async accept(
    text: string,
    input: RequestInput,
    cutOff = false,
  ): Promise<void> {
    const result = readReply(text, input);
    if (!result.ok) {
      this.requestMessage = t(
        result.problem === "empty" ? "replyEmpty" : result.problem,
      );
      this.raw = text;
      this.notify();
      return;
    }
    this.raw = undefined;
    this.requestMessage = "";
    this.editing = undefined;
    const value = result.draft;
    value.truncated ||= cutOff;
    this.draft = {
      value,
      translation: input.translation,
      asked: input.request.asked,
      rows: compareDraft(value, this.known),
    };
    await this.refreshPlan();
  }

  startEdit(index: number): void {
    const row = this.draft?.rows[index];
    const item =
      row && this.draft?.value.groups[row.group]?.dialogues[row.dialogue];
    if (!item) return;
    this.editing = { index, fields: { ...item } };
    this.notify();
  }

  cancelEdit(): void {
    this.editing = undefined;
    this.notify();
  }

  async confirmEdit(): Promise<void> {
    const { editing, draft } = this;
    const row = editing && draft?.rows[editing.index];
    const item = row && draft?.value.groups[row.group]?.dialogues[row.dialogue];
    if (!editing || !draft || !row || !item) return;
    const check = scriptCheck(this.language, draft.translation);
    for (const field of editFields) {
      const value = editing.fields[field].trim();
      const parsed = parseMarkup(value);
      editing.problem = !value
        ? "editEmpty"
        : !parsed
          ? "editMarkup"
          : !parsed.some(({ text }) => text.trim())
            ? "editEmpty"
            : !(field === "question" || field === "answer"
                  ? check.learned(value)
                  : field === "situation" || check.translation(value))
              ? "editScript"
              : undefined;
      if (editing.problem) {
        this.notify();
        return;
      }
    }
    for (const field of editFields)
      item[field] = editing.fields[field].trim().replace(/[\r\n]+/gu, " ");
    this.compare(draft);
    this.editing = undefined;
    await this.refreshPlan();
  }

  async selectRow(index: number, selected: boolean): Promise<void> {
    if (!this.draft?.rows[index]) return;
    this.draft.rows = this.draft.rows.map((row, at) =>
      at === index ? { ...row, selected } : row,
    );
    await this.refreshPlan();
  }

  async selectTarget(target: Target, path?: string): Promise<void> {
    this.target = target;
    if (path !== undefined) this.otherPath = path;
    this.saveMessage = undefined;
    await this.refreshPlan();
  }

  async setNewPath(path: string): Promise<void> {
    this.editedPath = true;
    this.newPath = path;
    this.saveMessage = undefined;
    await this.refreshPlan();
  }

  get path(): string {
    return this.target === "new"
      ? this.newPath
      : this.target === "current"
        ? this.currentPath
        : this.otherPath;
  }

  get count(): number {
    return this.draft?.rows.filter(({ selected }) => selected).length ?? 0;
  }

  private async refreshPlan(): Promise<void> {
    const revision = ++this.saveRevision;
    this.plan = undefined;
    this.saveProblem = undefined;
    this.notify();
    const { draft, path } = this;
    if (!draft || !path || !this.count) return;
    const groups = draft.value.groups.flatMap(({ usage, dialogues }, group) => {
      const chosen = dialogues.filter((_, dialogue) =>
        draft.rows.some(
          (row) =>
            row.group === group && row.dialogue === dialogue && row.selected,
        ),
      );
      return chosen.length ? [{ usage, dialogues: chosen }] : [];
    });
    const result = await this.saver.plan(
      path,
      this.target === "new",
      formatGroups(groups, this.query, this.language),
    );
    if (revision !== this.saveRevision) return;
    if (result.ok) this.plan = result.value;
    else this.saveProblem = result.problem;
    this.notify();
  }

  async save(): Promise<void> {
    const plan = this.plan;
    if (!plan || this.saving) return;
    const revision = this.revision;
    const { target, newPath } = this;
    this.saving = true;
    this.saveMessage = undefined;
    this.notify();
    try {
      const result = await this.saver.save(plan);
      if (result.ok) {
        // First the paths: a rename from now on has to find them.
        if (revision === this.revision) {
          this.savedPath = result.value;
          if (!plan.file) {
            this.createdPath = result.value;
            if (this.target === target && this.newPath === newPath) {
              this.target = "other";
              this.otherPath = result.value;
            }
          }
        }
        await this.library.remember(result.value).catch(() => undefined);
        if (revision === this.revision) await this.find();
        // The plan that was carried out must not be offered again.
        if (this.plan === plan) await this.refreshPlan();
      } else if (revision === this.revision) {
        this.saveMessage = result.problem;
        if (result.problem === "changed" || result.problem === "collision")
          await this.refreshPlan();
      }
    } finally {
      this.saving = false;
      this.notify();
    }
  }

  async undo(): Promise<Message | undefined> {
    const result = await this.saver.undo();
    if (!result.ok) return result.problem;
    const path = result.value;
    if (!path) return;
    if (this.savedPath === path) this.savedPath = undefined;
    if (this.createdPath === path) {
      this.createdPath = undefined;
      if (this.path === path) {
        this.target = "new";
        this.newPath = path;
      }
    }
    if (this.query) await this.find();
    return "undone";
  }
}
