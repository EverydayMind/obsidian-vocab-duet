import { expect, test } from "vitest";
import { SCENES, sceneKey, sceneIcon } from "../../src/core/scenes";

test("round-trips known labels and preserves unknown labels", () => {
  for (const [key, label] of Object.entries(SCENES)) {
    expect(sceneKey(sceneIcon(key))).toBe(key);
    expect(sceneIcon(sceneKey(label))).toBe(label);
  }
  for (const unknown of ["", "달", "constructor", "__proto__"]) {
    expect(sceneKey(unknown)).toBe("");
    expect(sceneIcon(unknown)).toBe("");
  }
});
