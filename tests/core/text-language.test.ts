import { expect, test } from "vitest";
import { learningLanguage, writtenIn } from "../../src/core/languages";
import {
  editorPassage,
  languageMarkTarget,
  planLanguageMark,
  selectionLanguage,
} from "../../src/core/text-language";

test("wraps whole paragraphs and keeps only the inner blanks", () => {
  const lines = [
    "---",
    "title: Example",
    "---",
    "# Heading",
    "Primera línea.",
    "Segunda línea.",
    "",
    "Otro párrafo.",
    "  ",
    "***",
    "After.",
  ];
  expect(planLanguageMark(lines, 5, 8, "es")).toEqual({
    ok: true,
    first: 4,
    last: 7,
    lines: [
      "> [!vocab-es] español",
      "> Primera línea.",
      "> Segunda línea.",
      ">",
      "> Otro párrafo.",
    ],
  });
  expect(planLanguageMark(lines, 5, 5, "es")).toMatchObject({
    first: 4,
    last: 5,
  });
  expect(
    planLanguageMark(["Title", "====", "Text."], 2, 2, "en"),
  ).toMatchObject({ first: 2, last: 2 });
});

test("retags just the header, preserving the fold sign and custom title", () => {
  expect(
    planLanguageMark(["> [!vocab-es]- español  ", "> Hola."], 1, 1, "fr"),
  ).toEqual({
    ok: true,
    first: 0,
    last: 0,
    lines: ["> [!vocab-fr]- français"],
  });
  expect(
    planLanguageMark(["> [!vocab-es]+ Una casa", "> - 📖 casa"], 1, 1, "fr"),
  ).toMatchObject({ lines: ["> [!vocab-fr]+ Una casa"] });
});

test("can remove a passage mark and detect prose for the editor command", () => {
  const passage = [
    "> [!vocab-es] español",
    "> Hola, mundo.",
    ">",
    "> Hasta luego.",
  ];
  expect(editorPassage(passage, 3)).toEqual({ first: 0, lines: passage });
  expect(planLanguageMark(passage, 1, 1, null)).toEqual({
    ok: true,
    first: 0,
    last: 3,
    lines: ["Hola, mundo.", "", "Hasta luego."],
  });
  for (const [is, ...body] of [
    [false, "> - 📖 casa", ">", "> Hola."],
    [false, "> - Q: ¿Qué tal?", "> - A: Bien.", ">", "> Hola."],
    [true, "> - Una lista", ">   - otra"],
    [true, "> A. Camus nació en Argelia."],
    [true, "> > Otra cita"],
  ] as [boolean, ...string[]][]) {
    const lines = [passage[0]!, ...body];
    expect(!!editorPassage(lines, 0)).toBe(is);
    expect(languageMarkTarget(lines, 0, 0)).toMatchObject({ removable: is });
  }
});

/** The note after the command. */
const marked = (
  note: string,
  line: number,
  tag: string | null = "es",
  last = line,
) => {
  const lines = note.split("\n");
  const plan = planLanguageMark(lines, line, last, tag);
  if (!plan.ok) return plan.reason;
  lines.splice(plan.first, plan.last - plan.first + 1, ...plan.lines);
  return lines.join("\n");
};
const head = "> [!vocab-es] español\n";

test("keeps headings, rules and list items whole", () => {
  expect(marked("Hola\n===\nFin.", 0)).toBe(head + "> Hola\n> ===\nFin.");
  expect(marked("Hola\n---\nFin.", 1)).toBe(head + "> Hola\n> ---\nFin.");
  expect(marked("# Hola\nFin.", 0)).toBe(head + "> # Hola\nFin.");
  const list = "- uno\n\n  sigue\n\n- dos";
  const wrapped = head + "> - uno\n>\n>   sigue\n\n- dos";
  expect(marked(list, 0)).toBe(wrapped);
  expect(marked(list, 2)).toBe(wrapped);
  expect(marked("Hola.\n\n\tcode()", 2)).toBe("markBlock");
});

test("removes the mark without a loss or a change of the other text", () => {
  expect(marked("> [!vocab-es] Mi viaje\n> Hola.", 1, null)).toBe(
    "Mi viaje\n\nHola.",
  );
  expect(marked("> [!vocab-es] Mi viaje", 0, null)).toBe("Mi viaje");
  expect(marked("> [!vocab-es] español", 0, null)).toBe("");
  expect(marked("> Otra cita.\n" + head + "> Hola.", 2, null)).toBe(
    "> Otra cita.\n\nHola.",
  );
  expect(marked("# Uno\n" + head + "> Hola.", 2, null)).toBe("# Uno\nHola.");
  expect(marked(head + "> ---\n> a: b\n> ---", 2, null)).toBe(
    "\n---\na: b\n---",
  );
  expect(marked(head + "> Hola.\n> ~~~\n> code\n\nFin.", 1, null)).toBe(
    "markBlock",
  );
});

test.each([
  [["", "  "], 0, 1, "markBlank"],
  [["---", "title: Test", "---", "Text."], 2, 3, "markFrontmatter"],
  [["\uFEFF---", "title: Test", "---"], 0, 0, "markFrontmatter"],
  [["~~~", "code", "~~~"], 1, 1, "markBlock"],
  [["%%", "comment", "%%"], 1, 1, "markBlock"],
  [["<!--", "comment", "-->"], 1, 1, "markBlock"],
  [["$$", "math", "$$"], 1, 1, "markBlock"],
  [["> [!note] Title", "> Text."], 1, 1, "markQuote"],
  [["> [!vocab-es] español", "> > Otra cita"], 1, 1, "markQuote"],
  [
    ["> [!vocab-es] español", "> Hola.", "> [!vocab-fr] français", "> Salut."],
    1,
    3,
    "markQuote",
  ],
] as const)("refuses an unsafe edit in %j", (lines, first, last, reason) => {
  expect(planLanguageMark(lines, first, last, "es")).toEqual({
    ok: false,
    reason,
  });
});

test("gets the callout tag only on learned-language lines", () => {
  const lines = [
    "> [!vocab-es-MX] casa",
    "> Un párrafo.",
    "> 한국어 메모.",
    ">",
    "> - 📖 casa",
    "> - 💡 집",
    "> - 🎬 En casa",
    ">   - 👩 ¿Dónde?",
    ">     - 🌐 어디?",
    ">     - A translation",
    ">   - A: Aquí.",
    "> - Otra línea",
    "> > Otra cita",
    "",
    "Outside.",
  ];
  expect(lines.map((_, index) => selectionLanguage(lines, index))).toEqual(
    lines.map((_, index) =>
      [0, 4, 7, 10].includes(index) ? "es-MX" : undefined,
    ),
  );
});

test("takes all lines of a passage without a sign for another language", () => {
  const lines = [
    "> [!vocab-es] español",
    "> - Uno",
    ">   - Dos",
    "> 🌐 One",
    "> | Tres | Cuatro |",
  ];
  expect(lines.map((_, index) => selectionLanguage(lines, index))).toEqual([
    "es",
    "es",
    "es",
    undefined,
    "es",
  ]);
  expect(selectionLanguage(lines, 1, 2)).toBe("es");
  expect(selectionLanguage(lines, 2, 3)).toBeUndefined();
});

test("uses an exact learning tag or a single same-language same-script match", () => {
  expect(learningLanguage("es-MX", ["es", "es-MX"])).toBe("es-MX");
  expect(learningLanguage("es-AR", ["fr", "es-MX"])).toBe("es-MX");
  expect(learningLanguage("es-AR", ["es", "es-MX"])).toBeUndefined();
  expect(learningLanguage("zh-TW", ["zh-Hans", "zh-Hant"])).toBe("zh-Hant");
  expect(learningLanguage("sr-Latn", ["sr"])).toBeUndefined();
  expect(writtenIn("2019", "es")).toBe(true);
  expect(writtenIn("casa는 집이라는 뜻", "es")).toBe(false);
  expect(writtenIn("Я люблю Obsidian", "ru")).toBe(true);
  expect(writtenIn("𠮷", "ja")).toBe(true);
  expect(writtenIn("Wi-Fiのパスワード", "ja")).toBe(true);
  expect(writtenIn("한국어", "qaa")).toBe(true);
});
