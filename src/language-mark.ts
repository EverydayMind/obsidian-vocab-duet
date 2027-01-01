import { FuzzySuggestModal, Notice, type App, type Editor } from "obsidian";
import { languageName } from "./core/languages";
import { languageMarkTarget, planLanguageMark } from "./core/text-language";
import { t, uiLocale } from "./i18n";

class LanguageMarkPicker extends FuzzySuggestModal<string | null> {
  constructor(
    app: App,
    private choices: (string | null)[],
    private current: string | undefined,
    private apply: (tag: string | null) => void,
  ) {
    super(app);
    this.setPlaceholder(t("setLanguage"));
  }

  getItems(): (string | null)[] {
    return this.choices;
  }

  getItemText(tag: string | null): string {
    if (tag === null) return t("removeLanguageMark");
    return languageName(tag, uiLocale()) + (tag === this.current ? " ✓" : "");
  }

  onChooseItem(tag: string | null): void {
    this.apply(tag);
  }
}

export function setLanguageMark(
  app: App,
  editor: Editor,
  languages: readonly string[],
): void {
  const value = editor.getValue();
  const lines = value.split(/\r?\n/u);
  const from = editor.getCursor("from");
  const to = editor.getCursor("to");
  const last = to.line > from.line && to.ch === 0 ? to.line - 1 : to.line;
  const target = languageMarkTarget(lines, from.line, last);
  if (!target.ok) {
    new Notice(t(target.reason));
    return;
  }
  const choices: (string | null)[] = [...languages];
  if (target.language && languages.includes(target.language)) {
    choices.splice(choices.indexOf(target.language), 1);
    choices.unshift(target.language);
  }
  if (target.removable) choices.push(null);
  new LanguageMarkPicker(app, choices, target.language, (tag) => {
    if (editor.getValue() !== value) {
      new Notice(t("markChanged"));
      return;
    }
    const plan = planLanguageMark(lines, from.line, last, tag);
    if (!plan.ok) {
      new Notice(t(plan.reason));
      return;
    }
    const start = { line: plan.first, ch: 0 };
    editor.transaction({
      changes: [
        {
          from: start,
          to: { line: plan.last, ch: lines[plan.last]!.length },
          text: plan.lines.join("\n"),
        },
      ],
      selection: {
        from: start,
        to: {
          line: plan.first + plan.lines.length - 1,
          ch: plan.lines.at(-1)!.length,
        },
      },
    });
  }).open();
}
