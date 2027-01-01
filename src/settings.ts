import {
  normalizePath,
  Notice,
  PluginSettingTab,
  Setting,
  type App,
  type Plugin,
  type SettingDefinitionRender,
} from "obsidian";
import { describe } from "./ai";
import type { LanguageCode } from "./core/types";
import { isKorean, t } from "./i18n";
import { speechOffers, textOffers } from "./plugins";

export interface Settings extends Record<string, unknown> {
  folder: string;
  notes: string[];
  language: LanguageCode;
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
    !value.split("/").some((part) => part === "." || part === "..") &&
    !value.startsWith("/")
  );
}

/** `normalizePath` turns an empty path into "/", which is no folder of notes. */
function folderPath(value: string): string {
  return value.trim() && normalizePath(value).replace(/^\/$/u, "");
}

export function readSettings(data: unknown): Settings {
  const raw =
    data && typeof data === "object" && !Array.isArray(data)
      ? (data as Record<string, unknown>)
      : {};
  return {
    ...raw,
    folder: path(raw.folder)
      ? folderPath(raw.folder)
      : isKorean()
        ? "어휘"
        : "Vocabulary",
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
    language: raw.language === "ja" ? "ja" : "en",
    size: raw.size === "full" ? "full" : "quick",
    aiPlugin: typeof raw.aiPlugin === "string" ? raw.aiPlugin : "",
    speechPlugin: typeof raw.speechPlugin === "string" ? raw.speechPlugin : "",
    showTranslations:
      typeof raw.showTranslations === "boolean" ? raw.showTranslations : true,
    showReadings:
      typeof raw.showReadings === "boolean" ? raw.showReadings : true,
  };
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
      { name: t("folder"), render: (row) => this.folder(row) },
      { name: t("aiPlugin"), render: (row) => this.ai(row) },
      { name: t("speechPlugin"), render: (row) => this.speech(row) },
      { name: t("saved"), render: (row) => this.scan(row) },
    ];
  }

  private folder(row: Setting): void {
    row.setDesc(t("folderInfo")).addText((input) =>
      input.setValue(this.settings.folder).onChange(async (value) => {
        if (!path(value)) return;
        this.settings.folder = folderPath(value);
        await this.persist();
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
