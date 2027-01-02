import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { formatGroups } from "../src/core/note-format";
import { Library } from "../src/library";
import { readSettings } from "../src/settings";
import { group } from "./core/examples";
import { fakeVault } from "./fake-vault";
import { setLocale } from "./obsidian-stub";

const block = formatGroups([group], "요금", "en");
beforeEach(() => {
  vi.stubGlobal("window", globalThis);
});
afterEach(() => {
  vi.unstubAllGlobals();
  setLocale("en");
});

test("repairs broken settings, preserves unknown fields and localizes the default folder", () => {
  setLocale("ko");
  expect(
    readSettings({
      folder: 1,
      notes: ["a.md", false, "../b.md", "a.md", "x.txt"],
      language: "ko",
      size: "big",
      aiPlugin: null,
      speechPlugin: [],
      showTranslations: 1,
      showReadings: false,
      future: { flag: true },
    }),
  ).toEqual({
    folder: "어휘",
    effort: "low",
    languages: [
      { code: "en", folder: "어휘/영어" },
      { code: "ja", folder: "어휘/일본어" },
    ],
    translation: "",
    notes: ["a.md"],
    language: "en",
    size: "quick",
    connections: [],
    speechPlugin: "",
    includeKnown: true,
    sendWithoutAsking: true,
    showTranslations: true,
    showReadings: false,
    future: { flag: true },
  });
  expect(
    [false, "no", undefined].map(
      (sendWithoutAsking) =>
        readSettings({ sendWithoutAsking }).sendWithoutAsking,
    ),
  ).toEqual([false, true, true]);
  for (const [saved, effort] of [
    [undefined, "low"],
    ["max", "low"],
    ["high", "high"],
    ["default", "default"],
  ])
    expect(readSettings({ effort: saved }).effort).toBe(effort);
  expect(readSettings(null).folder).toBe("어휘");
  expect(readSettings({ folder: "" }).folder).toBe("");
  expect(readSettings({ folder: "/" }).folder).toBe("어휘");
  expect(readSettings({ folder: "단어//영어/" }).folder).toBe("단어/영어");
});

test("finds lazily by title and headword, caching per path and mtime", async () => {
  const vault = fakeVault();
  const internal = vault.create("Vocabulary/영어/charge.md", block);
  vault.create("reference.md", block);
  vault.create("ignored.md", block);
  const settings = readSettings({ notes: ["reference.md"] });
  const library = new Library(vault.app, settings, vi.fn());
  expect(vault.read).not.toHaveBeenCalled();
  expect(
    (await library.find("en", " CHARGE ")).map(({ file }) => file.path),
  ).toEqual([internal.path, "reference.md"]);
  expect(await library.find("ja", "charge")).toEqual([]);
  expect(await library.find("en", "요금")).toHaveLength(2);
  expect(vault.read).toHaveBeenCalledTimes(2);
  vault.writeNote(internal, "No callouts.");
  expect(await library.find("en", "charge")).toHaveLength(1);
  expect(vault.read).toHaveBeenCalledTimes(3);
});

test("follows file and folder renames and removes deleted paths", async () => {
  const vault = fakeVault();
  const original = vault.create("Vocabulary/영어/charge.md", block);
  const other = vault.create("elsewhere/charge.md", block);
  const settings = readSettings({ notes: [original.path, other.path] });
  const persist = vi.fn(async () => {});
  const library = new Library(vault.app, settings, persist);
  await library.find("en", "charge");
  vault.rename(original.path, "Vocabulary/영어/fee.md");
  await library.moved("Vocabulary/영어/charge.md", original.path);
  vault.rename("Vocabulary", "Words");
  await library.moved("Vocabulary", "Words");
  expect(settings.folder).toBe("Vocabulary");
  expect(settings.languages.map(({ folder }) => folder)).toEqual([
    "Words/영어",
    "Words/일본어",
  ]);
  expect(settings.notes).toEqual(["Words/영어/fee.md", "elsewhere/charge.md"]);
  expect(await library.find("en", "charge")).toHaveLength(2);
  expect(vault.read).toHaveBeenCalledTimes(2);
  vault.remove(other.path);
  await library.moved(other.path);
  expect(settings.notes).toEqual(["Words/영어/fee.md"]);
  expect(await library.find("en", "charge")).toHaveLength(1);
  vault.remove(original.path);
  await library.moved("Words");
  expect(settings.folder).toBe("Vocabulary");
  expect(settings.languages.map(({ folder }) => folder)).toEqual([
    "Words/영어",
    "Words/일본어",
  ]);
  expect(settings.notes).toEqual([]);
  expect(persist).toHaveBeenCalledTimes(4);
});

test("skips a note that is deleted during the search", async () => {
  const vault = fakeVault();
  const gone = vault.create("Vocabulary/영어/a.md", block);
  const kept = vault.create("Vocabulary/영어/b.md", block);
  const library = new Library(vault.app, readSettings({}), vi.fn());
  vault.read.mockImplementationOnce(async () => {
    vault.remove(gone.path);
    throw new Error("File missing");
  });
  expect(
    (await library.find("en", "charge")).map(({ file }) => file.path),
  ).toEqual([kept.path]);
});

test("leaves out a note that is deleted after it was read", async () => {
  const vault = fakeVault();
  const gone = vault.create("Vocabulary/영어/a.md", block);
  const kept = vault.create("Vocabulary/영어/b.md", block);
  const library = new Library(vault.app, readSettings({}), vi.fn());
  vault.read.mockResolvedValueOnce(block).mockImplementationOnce(async () => {
    vault.remove(gone.path);
    return block;
  });
  expect(
    (await library.find("en", "charge")).map(({ file }) => file.path),
  ).toEqual([kept.path]);
});

test("does not read a note of the whole vault that has no callout", async () => {
  const vault = fakeVault();
  const fresh = vault.create("fresh.md", block);
  vault.plain.add(vault.create("diary.md", "No callouts."));
  const library = new Library(
    vault.app,
    readSettings({ languages: [{ code: "en", folder: "" }] }),
    vi.fn(),
  );
  expect(await library.find("en", "charge")).toHaveLength(1);
  expect(vault.read.mock.calls.map(([file]) => file.path)).toEqual([
    fresh.path,
  ]);
});

test("scan skips notes without callouts and registers ours", async () => {
  const vault = fakeVault();
  const ours = vault.create("elsewhere.md", block);
  const ordinary = vault.create("ordinary.md", "> [!note] Not ours");
  vault.create("not-indexed.md", block);
  vault.create("passage.md", "> [!vocab-en] English\n> A paragraph.");
  vault.plain.add(vault.create("diary.md", "No callouts."));
  vault.callouts.add(ours);
  vault.callouts.add(ordinary);
  const settings = readSettings({});
  const library = new Library(vault.app, settings, vi.fn());
  await library.scanAll();
  expect(settings.notes).toEqual(["elsewhere.md", "not-indexed.md"]);
  expect(vault.read.mock.calls.map(([file]) => file.path)).toEqual([
    "elsewhere.md",
    "ordinary.md",
    "not-indexed.md",
    "passage.md",
  ]);
});

test("migrates old folders and selects defaults using the interface language", () => {
  expect(readSettings({ folder: "Words/", language: "ja" })).toMatchObject({
    folder: "Words",
    translation: "",
    language: "ja",
    languages: [
      { code: "en", folder: "Words/영어" },
      { code: "ja", folder: "Words/일본어" },
    ],
  });
  expect(readSettings(null)).toMatchObject({
    translation: "",
    language: "ja",
    languages: [{ code: "ja", folder: "Vocabulary/Japanese" }],
  });
  setLocale("ja");
  expect(readSettings(null).languages).toEqual([
    { code: "en", folder: "Vocabulary/英語" },
  ]);
});

test("canonicalizes saved language settings and repairs invalid entries", () => {
  expect(
    readSettings({
      language: "zh-hant",
      translation: "ko-v1",
      languages: [
        false,
        { code: "en-v1" },
        { code: "ZH-hant", folder: "" },
        { code: "zh-Hant", folder: "Duplicate" },
        { code: "fr", folder: "../bad" },
      ],
    }),
  ).toMatchObject({
    language: "zh-Hant",
    translation: "",
    languages: [
      { code: "zh-Hant", folder: "" },
      { code: "fr", folder: "Vocabulary/French" },
    ],
  });
});

test("searches overlapping folders once and follows each ancestor rename", async () => {
  const vault = fakeVault();
  const file = vault.create("Words/French/charge.md", block);
  const settings = readSettings({
    languages: [
      { code: "en", folder: "Words" },
      { code: "fr", folder: "Words/French" },
      { code: "ja", folder: "Words" },
    ],
    notes: [file.path],
  });
  const library = new Library(vault.app, settings, vi.fn());
  expect(await library.find("en", "charge")).toHaveLength(1);
  expect(vault.read).toHaveBeenCalledOnce();
  vault.rename("Words", "Study");
  await library.moved("Words", "Study");
  expect(settings.languages.map(({ folder }) => folder)).toEqual([
    "Study",
    "Study/French",
    "Study",
  ]);
  expect(await library.find("en", "charge")).toHaveLength(1);
});
