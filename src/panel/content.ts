import { Notice } from "obsidian";
import { sameUsage } from "../core/compare";
import { align } from "../core/markup";
import { sceneIcon } from "../core/scenes";
import type { Dialogue, LanguageCode, Usage } from "../core/types";
import { isKorean, t } from "../i18n";
import { appendSegments, markup, playButton, translation } from "../render";
import {
  spokenDialogue,
  spokenHeadword,
  type Speech,
  type Spoken,
} from "../speech";
import { editFields, type Controller } from "./controller";

export function action(
  parent: HTMLElement,
  label: string,
  run: () => void,
): HTMLButtonElement {
  const button = parent.createEl("button", {
    text: label,
    attr: { type: "button" },
  });
  button.addEventListener("click", run);
  return button;
}

export function labeled(parent: HTMLElement, label: string): HTMLLabelElement {
  const field = parent.createEl("label", { cls: "vocab-duet-field" });
  field.createSpan({ text: label });
  return field;
}

export function check(
  parent: HTMLElement,
  label: string,
  value: boolean,
  run: (value: boolean) => void,
): HTMLInputElement {
  const field = parent.createEl("label", { cls: "vocab-duet-choice" });
  const input = field.createEl("input", {
    type: "checkbox",
    attr: { "aria-label": label },
  });
  input.checked = value;
  if (label) field.createSpan({ text: label });
  input.addEventListener("change", () => run(input.checked));
  return input;
}

export function clipboardButton(
  parent: HTMLElement,
  label: string,
  text: () => string | undefined,
): void {
  let field: HTMLTextAreaElement | undefined;
  const copyValue = async () => {
    const value = text();
    const win = parent.ownerDocument.defaultView;
    if (value === undefined || !win) return;
    try {
      if (!win.navigator.clipboard?.writeText)
        throw new Error("Clipboard unavailable");
      await win.navigator.clipboard.writeText(value);
      new Notice(t("copied"));
    } catch {
      if (!parent.isConnected) return;
      field ??= parent.createEl("textarea", {
        cls: "vocab-duet-copy-text",
        attr: { readonly: true, "aria-label": t("copy") },
      });
      field.value = value;
      field.focus();
      field.select();
      new Notice(t("copyFailed"));
    }
  };
  action(parent, label, () => {
    void copyValue();
  });
}

function heading(
  parent: HTMLElement,
  usage: Usage,
  language: LanguageCode,
  path: string | undefined,
  speech: Speech,
): void {
  const title = parent.createEl("h5", { attr: { lang: language } });
  if (
    language.split("-")[0] === "ja" &&
    /^[ぁ-ゖァ-ヺー]+$/u.test(usage.reading)
  )
    appendSegments(title, align(usage.word, usage.reading));
  else title.append(usage.word);
  const line = spokenHeadword(usage, language, path ?? "draft");
  title.dataset.vocabLine = line.key;
  playButton(title, "headword", () =>
    speech.play({ kind: "headword", lines: [line], path }),
  );
  const details = parent.createDiv({
    text: [usage.pos, usage.meaning].filter(Boolean).join(" · "),
  });
  if (usage.reading)
    details.createSpan({
      text: ` · ${usage.reading}`,
      cls: "vocab-duet-reading",
    });
  if (usage.note) parent.createDiv({ text: usage.note });
}

function exchange(
  parent: HTMLElement,
  dialogue: Dialogue,
  language: LanguageCode,
  path: string | undefined,
  speech: Speech,
): Spoken[] {
  const lines = spokenDialogue(dialogue, language, path ?? "draft");
  const title = parent.createDiv({ cls: "vocab-duet-situation" });
  const icon = sceneIcon(dialogue.scene);
  if (icon) title.append(icon + " ");
  markup(title, dialogue.situation);
  playButton(title, "dialogue", () =>
    speech.play({ kind: "dialogue", lines, path }),
  );
  for (const [index, line] of lines.entries()) {
    const row = parent.createDiv({ attr: { dir: "auto", lang: language } });
    row.dataset.vocabLine = line.key;
    markup(row, index === 0 ? dialogue.question : dialogue.answer);
    playButton(row, "line", () =>
      speech.play({ kind: "line", lines: [line], path }),
    );
    const translated = parent.createDiv({ attr: { dir: "auto" } });
    markup(
      translated,
      index === 0 ? dialogue.questionTranslation : dialogue.answerTranslation,
    );
    translation(translated);
  }
  return lines;
}

export type Link = (parent: HTMLElement, path: string) => void;

export function drawSaved(
  parent: HTMLElement,
  controller: Controller,
  speech: Speech,
  link: Link,
): void {
  parent.empty();
  if (controller.findState === "idle") return;
  const title = parent.createEl("h4", { text: t("saved") });
  if (controller.findState !== "ready" || !controller.matches.length) {
    parent.createDiv({
      text: t(
        controller.findState === "loading"
          ? "finding"
          : controller.findState === "failed"
            ? "findFailed"
            : "noneSaved",
      ),
      attr: { role: "status" },
    });
    return;
  }
  const all: Spoken[] = [];
  const paths = new Set<string>();
  playButton(
    title,
    "word",
    () =>
      speech.play({
        kind: "word",
        lines: all,
        path: paths.size === 1 ? [...paths][0] : undefined,
      }),
    t("all"),
  );
  for (const { usage } of controller.known) {
    const group = parent.createDiv({ cls: "vocab-duet-usage" });
    const related = controller.matches.flatMap(({ file, blocks }) =>
      blocks
        .filter((block) => block.usage && sameUsage(block.usage, usage))
        .map((block) => ({ path: file.path, block })),
    );
    const firstPath = related[0]?.path;
    heading(group, usage, controller.language, firstPath, speech);
    all.push(spokenHeadword(usage, controller.language, firstPath ?? ""));
    for (const { path, block } of related) {
      paths.add(path);
      link(group, path);
      for (const { dialogue } of block.dialogues) {
        const row = group.createDiv({ cls: "vocab-duet-card" });
        all.push(...exchange(row, dialogue, controller.language, path, speech));
      }
    }
  }
}

export function drawDraft(
  parent: HTMLElement,
  controller: Controller,
  speech: Speech,
): void {
  parent.empty();
  const draft = controller.draft;
  if (!draft && controller.raw === undefined) return;
  parent.createEl("h4", { text: t("draft") });
  if (controller.raw !== undefined) {
    parent.createEl("pre", { text: controller.raw });
    clipboardButton(parent, t("copy"), () => controller.raw);
  }
  if (!draft) return;
  const { value, asked, rows } = draft;
  if (value.message) parent.createDiv({ text: value.message });
  const facts = parent.createEl("dl", { cls: "vocab-duet-facts" });
  const counts = [
    [t("asked"), String(asked)],
    [t("received"), String(value.received)],
    [t("dropped"), String(value.dropped)],
  ];
  if (value.truncated) counts.push([t("truncated"), "✓"]);
  for (const [label = "", data = ""] of counts) {
    facts.createEl("dt", { text: label });
    facts.createEl("dd", { text: data });
  }
  for (const [groupIndex, { usage, dialogues }] of value.groups.entries()) {
    const group = parent.createDiv({ cls: "vocab-duet-usage" });
    heading(group, usage, controller.language, undefined, speech);
    for (const [index, row] of rows.entries()) {
      if (row.group !== groupIndex) continue;
      const dialogue = dialogues[row.dialogue];
      if (!dialogue) continue;
      const card = group.createDiv({
        cls: "vocab-duet-row vocab-duet-card",
      });
      const controls = card.createDiv({ cls: "vocab-duet-actions" });
      const checkbox = check(controls, "", row.selected, (selected) => {
        void controller.selectRow(index, selected);
      });
      checkbox.setAttribute(
        "aria-label",
        `${t("save")} ${t("dialogue")} ${index + 1}`,
      );
      if (row.status !== "new")
        controls.createSpan({
          text: t(row.status),
          cls: "vocab-duet-badge",
        });
      exchange(card, dialogue, controller.language, undefined, speech);
      if (controller.editing?.index === index) {
        const editor = controller.editing;
        for (const field of editFields) {
          const input = labeled(card, t(field)).createEl("textarea");
          input.value = editor.fields[field];
          input.addEventListener("input", () => {
            editor.fields[field] = input.value;
          });
        }
        if (editor.problem)
          card.createDiv({ text: t(editor.problem), attr: { role: "alert" } });
        action(card, t("confirmEdit"), () => {
          void controller.confirmEdit();
        });
        action(card, t("cancel"), () => controller.cancelEdit());
      } else {
        action(card, t("edit"), () => {
          controller.startEdit(index);
          parent.querySelector("textarea")?.focus();
        });
      }
    }
  }
}

export function currentLabel(path: string): string {
  if (!path) return t("openNote");
  return isKorean()
    ? `${path} ${t("currentNote")}`
    : `${t("currentNote")} ${path}`;
}
