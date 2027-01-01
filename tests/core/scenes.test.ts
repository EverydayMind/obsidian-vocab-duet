import { expect, test } from "vitest";
import { SCENES, sceneKey, sceneLabel } from "../../src/core/scenes";

test("round-trips known labels and preserves unknown labels", () => {
  for (const [key, label] of Object.entries(SCENES)) {
    expect(sceneKey(sceneLabel(key))).toBe(key);
    expect(sceneLabel(sceneKey(label))).toBe(label);
  }
  for (const unknown of ["", "달", "constructor", "__proto__"]) {
    expect(sceneKey(unknown)).toBe(unknown);
    expect(sceneLabel(unknown)).toBe(unknown);
  }
});
