import { Notice, type App, type Editor } from "obsidian";
import { languageMarkTarget, planLanguageMark } from "./core/text-language";
import { t } from "./i18n";
import { ChooseLanguage, offeredLanguages } from "./settings";

const remove = "";

class ChooseMark extends ChooseLanguage {
  override getItemText(code: string): string {
    return code === remove ? t("removeLanguageMark") : super.getItemText(code);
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
  const choices = [
    ...(target.language ? [target.language] : []),
    ...(target.removable ? [remove] : []),
    ...languages,
    ...offeredLanguages,
  ];
  new ChooseMark(app, [...new Set(choices)], [], (tag) => {
    if (editor.getValue() !== value) {
      new Notice(t("markChanged"));
      return;
    }
    const plan = planLanguageMark(lines, from.line, last, tag || null);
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
