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
import { describe } from "./ai";
import { languageName, languageTag, primary } from "./core/languages";
import { isKorean, t, uiLocale } from "./i18n";
import { speechOffers, textOffers } from "./plugins";

interface LearnedLanguage {
  code: string;
  folder: string;
}

const offered =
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
  aiPlugin: string;
  speechPlugin: string;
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
  return {
    ...raw,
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
    aiPlugin: typeof raw.aiPlugin === "string" ? raw.aiPlugin : "",
    speechPlugin: typeof raw.speechPlugin === "string" ? raw.speechPlugin : "",
    showTranslations:
      typeof raw.showTranslations === "boolean" ? raw.showTranslations : true,
    showReadings:
      typeof raw.showReadings === "boolean" ? raw.showReadings : true,
  };
}

class ChooseLanguage extends FuzzySuggestModal<string> {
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
  constructor(
    app: App,
    plugin: Plugin,
    private settings: Settings,
    private persist: () => Promise<void>,
    private scanAll: () => Promise<void>,
  ) {
    super(app, plugin);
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
      { name: t("aiPlugin"), render: (row) => this.ai(row) },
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
      .addText((input) =>
        input.setValue(language.folder).onChange(async (value) => {
          if (!path(value)) return;
          language.folder = folderPath(value);
          await this.persist();
        }),
      )
      .addButton((button) =>
        button
          .setButtonText(t("removeLanguage"))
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
          offered.filter((code) => !excluded.includes(code)),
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
                ...offered,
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

  private ai(ai: Setting): void {
    const texts = textOffers(this.app);
    if (!texts.length) ai.setDesc(t("noAi"));
    ai.addDropdown((select) => {
      select.addOption("", t("automatic"));
      for (const offer of texts) {
        select.addOption(offer.id, offer.name);
        void describe(offer).then((info) => {
          const option = [...select.selectEl.options].find(
            ({ value }) => value === offer.id,
          );
          if (option)
            option.text = `${offer.name} (${info?.modelName || t("unavailable")})`;
        });
      }
      if (
        this.settings.aiPlugin &&
        !texts.some(({ id }) => id === this.settings.aiPlugin)
      )
        select.addOption(this.settings.aiPlugin, t("unavailable"));
      select.setValue(this.settings.aiPlugin).onChange(async (value) => {
        this.settings.aiPlugin = value;
        await this.persist();
      });
    });
  }

  private speech(speech: Setting): void {
    const voices = speechOffers(this.app);
    if (!voices.length) speech.setDesc(t("noSpeech"));
    speech.addDropdown((select) => {
      select.addOption("", t("automatic"));
      for (const offer of voices) select.addOption(offer.id, offer.name);
      if (
        this.settings.speechPlugin &&
        !voices.some(({ id }) => id === this.settings.speechPlugin)
      )
        select.addOption(this.settings.speechPlugin, t("unavailable"));
      select.setValue(this.settings.speechPlugin).onChange(async (value) => {
        this.settings.speechPlugin = value;
        await this.persist();
      });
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
