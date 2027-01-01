import { collapseSpaces, queryKey } from "./languages";
import { parseMarkup } from "./markup";
import type { Draft } from "./reply";
import type { Dialogue, Usage, UsageGroup } from "./types";

export function sameUsage(a: Usage, b: Usage): boolean {
  return (
    queryKey(a.word) === queryKey(b.word) &&
    collapseSpaces(a.reading) === collapseSpaces(b.reading) &&
    collapseSpaces(a.pos) === collapseSpaces(b.pos) &&
    collapseSpaces(a.meaning) === collapseSpaces(b.meaning)
  );
}

export function groupUsages(groups: readonly UsageGroup[]): UsageGroup[] {
  const result: UsageGroup[] = [];
  for (const { usage, dialogues } of groups) {
    const match = result.find((group) => sameUsage(group.usage, usage));
    if (match) match.dialogues.push(...dialogues);
    else result.push({ usage, dialogues: [...dialogues] });
  }
  return result;
}

export interface DraftRow {
  group: number;
  dialogue: number;
  status: "new" | "same" | "same-question" | "same-scene";
  selected: boolean;
}

function lineKey(line: string): string {
  return queryKey(
    parseMarkup(line)
      ?.map(({ text }) => text)
      .join("") ?? line,
  );
}

export function compareDraft(
  draft: Draft,
  known: readonly UsageGroup[],
): DraftRow[] {
  const seen = new Map<string, Set<string>>();
  function remember({ question, answer }: Dialogue): void {
    const key = lineKey(question);
    const answers = seen.get(key) ?? new Set<string>();
    answers.add(lineKey(answer));
    seen.set(key, answers);
  }
  for (const { dialogues } of known)
    for (const dialogue of dialogues) remember(dialogue);
  return draft.groups.flatMap(({ usage, dialogues }, group) => {
    const scenes = new Set(
      known
        .filter((item) => sameUsage(item.usage, usage))
        .flatMap((item) => item.dialogues.map(({ scene }) => scene)),
    );
    return dialogues.map((item, dialogue) => {
      const answers = seen.get(lineKey(item.question));
      let status: DraftRow["status"] = "new";
      if (answers?.has(lineKey(item.answer))) status = "same";
      else if (answers) status = "same-question";
      else if (item.scene && scenes.has(item.scene)) status = "same-scene";
      remember(item);
      return { group, dialogue, status, selected: status !== "same" };
    });
  });
}
