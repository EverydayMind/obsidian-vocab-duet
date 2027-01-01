export let locale = "en";
export function setLocale(value: string): void {
  locale = value;
}
export function getLanguage(): string {
  return locale;
}
export function normalizePath(path: string): string {
  const clean = path
    .replace(/[\\/]+/gu, "/")
    .replace(/^\/|\/$/gu, "")
    .replace(/[\u00a0\u202f]/gu, " ");
  return (clean || "/").normalize("NFC");
}

export class TFile {
  stat = { mtime: 1 };
  extension: string;
  constructor(public path: string) {
    this.extension = path.split(".").at(-1) ?? "";
  }
}

export class TFolder {
  constructor(public path: string) {}
}
export class MarkdownView {
  readonly changes: { text: string; from: number; to: number }[] = [];
  readonly editor = {
    getValue: () => this.buffer,
    offsetToPos: (offset: number) => offset,
    replaceRange: (text: string, from: number, to = from) => {
      this.changes.push({ text, from, to });
      this.buffer = this.buffer.slice(0, from) + text + this.buffer.slice(to);
    },
  };

  constructor(
    public file: TFile,
    public buffer: string,
    private persist: (text: string) => void,
  ) {}
  getMode(): string {
    return "source";
  }
  async save(): Promise<void> {
    this.persist(this.buffer);
  }
}
export class PluginSettingTab {}
export class Setting {}
export class Notice {
  constructor(public message: string) {}
}
