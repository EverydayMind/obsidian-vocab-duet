import {
  FuzzySuggestModal,
  type FuzzyMatch,
  normalizePath,
  Notice,
  PluginSettingTab,
  requireApiVersion,
  Setting,
  type App,
  type Plugin,
  type SettingDefinitionRender,
} from "obsidian";
import type { Ai } from "./ai";
import { AiSettings } from "./ai-settings";
import {
  connectionName,
  efforts,
  readConnections,
  type Connection,
  type Effort,
} from "./ai/services";
import { languageName, languageTag, primary } from "./core/languages";
import { isKorean, t, uiLocale } from "./i18n";
import { validFolder } from "./core/save-plan";
import { chooseSpeech, chosenSpeech, speechOffers } from "./plugins";

interface LearnedLanguage {
  code: string;
  folder: string;
}

export const offeredLanguages =
  "en es fr de it pt-BR pt-PT nl sv da nb fi is pl cs sk hu ro bg el ru uk sr-Cyrl sr-Latn hr sl et lv lt tr ar he fa hi bn ur ta th vi id ms fil ja ko zh-CN zh-TW yue sw ca".split(
    " ",
  );

export interface Settings extends Record<string, unknown> {
  folder: string;
  notes: string[];
  languages: LearnedLanguage[];
  language: string;
  translation: string;
  size: "quick" | "full";
  connections: Connection[];
  /** How long a model may think; `default` leaves that to the model. */
  effort: Effort | "default";
  /** Chosen in 0.1.0 for all devices; each device now has its own choice. */
  speechPlugin: string;
  includeKnown: boolean;
  sendWithoutAsking: boolean;
  showTranslations: boolean;
  showReadings: boolean;
}

function path(value: unknown): value is string {
  return (
    typeof value === "string" &&
    !/[\\:\p{Cc}]/u.test(value) &&
    !value
      .trim()
      .split("/")
      .some((part) => part === "." || part === "..") &&
    !value.trimStart().startsWith("/")
  );
}

/** `normalizePath` turns an empty path into "/", which is no folder of notes. */
function folderPath(value: string): string {
  return value.trim() && normalizePath(value).replace(/^\/$/u, "");
}

export function translationLanguage(settings: Settings): string {
  return settings.translation || uiLocale();
}

function settingTag(value: unknown): string | undefined {
  return typeof value === "string" ? languageTag(value) : undefined;
}

function languageFolder(base: string, name: string): string {
  return [base, name].filter(Boolean).join("/");
}

function readLanguages(items: unknown, base: string): LearnedLanguage[] {
  if (!Array.isArray(items)) return [];
  const languages = new Map<string, LearnedLanguage>();
  for (const item of items as unknown[]) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const { code: raw, folder } = item as Record<string, unknown>;
    const code = settingTag(raw);
    if (!code || languages.has(code)) continue;
    languages.set(code, {
      code,
      folder: path(folder)
        ? folderPath(folder)
        : languageFolder(base, languageName(code, uiLocale())),
    });
  }
  return [...languages.values()];
}

const effortChoices = [...efforts, "default"] as const;

export function readSettings(data: unknown): Settings {
  const raw =
    data && typeof data === "object" && !Array.isArray(data)
      ? (data as Record<string, unknown>)
      : {};
  const base = isKorean() ? "어휘" : "Vocabulary";
  const folder = path(raw.folder) ? folderPath(raw.folder) : base;
  const translation = settingTag(raw.translation) ?? "";
  const languages = readLanguages(raw.languages, base);
  const migrating = data === raw && !("languages" in raw);
  if (!languages.length) {
    for (const code of ["en", "ja"]) {
      if (!migrating && primary(translation || uiLocale()) === code) continue;
      languages.push({
        code,
        folder: languageFolder(
          migrating ? folder : base,
          languageName(code, migrating ? "ko" : uiLocale()),
        ),
      });
    }
  }
  const selected = settingTag(raw.language);
  const { aiPlugin: _oldAi, ...saved } = raw;
  return {
    ...saved,
    folder,
    languages,
    translation,
    notes: Array.isArray(raw.notes)
      ? [
          ...new Set(
            raw.notes
              .filter(path)
              .filter((item) => /\.md$/iu.test(item))
              .map(normalizePath),
          ),
        ]
      : [],
    language:
      languages.find(({ code }) => code === selected)?.code ??
      languages[0]!.code,
    size: raw.size === "full" ? "full" : "quick",
    connections: readConnections(raw.connections),
    effort: effortChoices.find((effort) => effort === raw.effort) ?? "low",
    speechPlugin: typeof raw.speechPlugin === "string" ? raw.speechPlugin : "",
    includeKnown:
      typeof raw.includeKnown === "boolean" ? raw.includeKnown : true,
    sendWithoutAsking: raw.sendWithoutAsking !== false,
    showTranslations:
      typeof raw.showTranslations === "boolean" ? raw.showTranslations : true,
    showReadings:
      typeof raw.showReadings === "boolean" ? raw.showReadings : true,
  };
}

export class ChooseLanguage extends FuzzySuggestModal<string> {
  constructor(
    app: App,
    private codes: string[],
    private excluded: string[],
    private choose: (code: string) => void,
  ) {
    super(app);
    this.setPlaceholder(t("chooseLanguage"));
  }

  override getItems(): string[] {
    return this.codes;
  }

  override getItemText(code: string): string {
    if (!code) return obsidianLanguage();
    const local = languageName(code, uiLocale());
    const native = Intl.DisplayNames.supportedLocalesOf(code).length
      ? languageName(code, code)
      : local;
    return [local, ...(local === native ? [] : [native]), code].join(" · ");
  }

  override getSuggestions(query: string): FuzzyMatch<string>[] {
    const choices = super.getSuggestions(query);
    const code = languageTag(query);
    if (code && !this.codes.includes(code) && !this.excluded.includes(code)) {
      choices.push({ item: code, match: { score: 0, matches: [] } });
    }
    return choices;
  }

  override onChooseItem(code: string): void {
    this.choose(code);
  }
}

function obsidianLanguage(): string {
  return `${t("obsidianLanguage")} (${languageName(uiLocale(), uiLocale())})`;
}

export class SettingsTab extends PluginSettingTab {
  private aiSettings: AiSettings;
  constructor(
    app: App,
    plugin: Plugin,
    private settings: Settings,
    ai: Ai,
    private persist: () => Promise<void>,
    private scanAll: () => Promise<void>,
  ) {
    super(app, plugin);
    this.aiSettings = new AiSettings(
      app,
      settings,
      ai,
      () => this.redraw(),
      persist,
    );
  }

  override hide(): void {
    this.aiSettings.close();
  }

  refresh(): void {
    if (this.containerEl.isConnected) this.redraw();
  }

  override display(): void {
    this.containerEl.empty();
    for (const definition of this.definitions()) {
      definition.render(new Setting(this.containerEl).setName(definition.name));
    }
  }

  override getSettingDefinitions(): SettingDefinitionRender[] {
    return this.definitions();
  }

  private definitions(): { name: string; render: (row: Setting) => void }[] {
    return [
      ...this.settings.languages.map((language) => ({
        name: `${languageName(language.code, uiLocale())} (${language.code})`,
        render: (row: Setting) => this.folder(row, language),
      })),
      { name: t("addLanguage"), render: (row) => this.addLanguage(row) },
      {
        name: t("translationLanguage"),
        render: (row) => this.translation(row),
      },
      {
        name: "AI",
        render: (row) => {
          row.setHeading();
        },
      },
      { name: t("model"), render: (row) => this.aiSettings.pick(row) },
      { name: t("effort"), render: (row) => this.effort(row) },
      ...this.settings.connections.map((connection) => ({
        name: connectionName(connection),
        render: (row: Setting) => this.aiSettings.connection(row, connection),
      })),
      { name: t("addAiService"), render: (row) => this.aiSettings.add(row) },
      { name: t("sendWithoutAsking"), render: (row) => this.sending(row) },
      { name: t("speechPlugin"), render: (row) => this.speech(row) },
      { name: t("saved"), render: (row) => this.scan(row) },
    ];
  }

  private redraw(): void {
    requireApiVersion("1.13.0") ? this.update() : this.display();
  }

  private folder(row: Setting, language: LearnedLanguage): void {
    row
      .setDesc(t("folderInfo"))
      .addText((input) => {
        let before = language.folder;
        input.setValue(before).onChange(async (value) => {
          const text = value.replaceAll("\\", "/");
          const valid =
            path(text) &&
            folderPath(text)
              .split("/")
              .every(
                (part, index, parts) =>
                  (!part && parts.length === 1) ||
                  validFolder(part) ||
                  this.app.vault.getFolderByPath(
                    parts.slice(0, index + 1).join("/"),
                  ),
              );
          row.setDesc(t(valid ? "folderInfo" : "badFolder"));
          // Not the part that was typed before the name went wrong.
          language.folder = valid ? folderPath(text) : before;
          await this.persist();
        });
        input.inputEl.addEventListener("focus", () => {
          before = language.folder;
        });
        input.inputEl.addEventListener("blur", () => {
          input.setValue(language.folder);
        });
      })
      .addButton((button) =>
        button
          .setButtonText(t("remove"))
          .setDisabled(this.settings.languages.length === 1)
          .onClick(async () => {
            if (this.settings.languages.length === 1) return;
            this.settings.languages = this.settings.languages.filter(
              ({ code }) => code !== language.code,
            );
            this.redraw();
            await this.persist();
          }),
      );
  }

  private addLanguage(row: Setting): void {
    row.addButton((button) =>
      button.setButtonText(t("addLanguage")).onClick(() => {
        const excluded = this.settings.languages.map(({ code }) => code);
        new ChooseLanguage(
          this.app,
          offeredLanguages.filter((code) => !excluded.includes(code)),
          excluded,
          (code) => {
            const base = isKorean() ? "어휘" : "Vocabulary";
            this.settings.languages = [
              ...this.settings.languages,
              {
                code,
                folder: languageFolder(base, languageName(code, uiLocale())),
              },
            ];
            this.redraw();
            void this.persist();
          },
        ).open();
      }),
    );
  }

  private translation(row: Setting): void {
    const { translation } = this.settings;
    row.addButton((button) =>
      button
        .setButtonText(
          translation
            ? languageName(translation, uiLocale())
            : obsidianLanguage(),
        )
        .onClick(() => {
          new ChooseLanguage(
            this.app,
            [
              ...new Set([
                "",
                ...offeredLanguages,
                ...(translation ? [translation] : []),
              ]),
            ],
            [],
            (code) => {
              this.settings.translation = code;
              this.redraw();
              void this.persist();
            },
          ).open();
        }),
    );
  }

  private effort(row: Setting): void {
    row.setDesc(t("effortInfo")).addDropdown((select) => {
      for (const effort of effortChoices)
        select.addOption(effort, t(`effort_${effort}`));
      select.setValue(this.settings.effort).onChange(async (value) => {
        this.settings.effort =
          effortChoices.find((effort) => effort === value) ?? "low";
        await this.persist();
      });
    });
  }

  private sending(row: Setting): void {
    row.setDesc(t("sendWithoutAskingInfo")).addToggle((toggle) =>
      toggle
        .setValue(this.settings.sendWithoutAsking)
        .onChange(async (value) => {
          this.settings.sendWithoutAsking = value;
          await this.persist();
        }),
    );
  }

  private speech(speech: Setting): void {
    const voices = speechOffers(this.app);
    const chosen = chosenSpeech(this.app, this.settings.speechPlugin);
    if (!voices.length) speech.setDesc(t("noSpeech"));
    speech.addDropdown((select) => {
      select.addOption("", t("automatic"));
      for (const offer of voices) select.addOption(offer.id, offer.name);
      if (chosen && !voices.some(({ id }) => id === chosen))
        select.addOption(chosen, t("unavailable"));
      select
        .setValue(chosen)
        .onChange((value) => chooseSpeech(this.app, value));
    });
  }

  private scan(row: Setting): void {
    row.setDesc(t("scanInfo")).addButton((button) =>
      button.setButtonText(t("scan")).onClick(async () => {
        button.setDisabled(true).setButtonText(t("scanning"));
        try {
          await this.scanAll();
          new Notice(t("scanned"));
        } catch {
          new Notice(t("scanFailed"));
        } finally {
          button.setDisabled(false).setButtonText(t("scan"));
        }
      }),
    );
  }
}
