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
  readonly editor = { getValue: () => this.buffer };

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
export class FuzzySuggestModal {}
export class Setting {}
export class Notice {
  constructor(public message: string) {}
}

export const Platform = { isDesktop: true };
export class Modal {}
export class SecretComponent {}
export function prepareFuzzySearch() {}
export function requestUrl() {
  throw new Error("Replace the network in tests");
}
