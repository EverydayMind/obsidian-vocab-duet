import { defineConfig, globalIgnores } from "eslint/config";
import obsidianmd from "eslint-plugin-obsidianmd";

// The community directory runs these rules on every release. It lints without
// @types/node, so tsconfig.json has "types": [] as well.
export default defineConfig([
  globalIgnores([
    "node_modules",
    "dist",
    "main.js",
    "examples",
    "**/*.mjs",
    "contracts",
  ]),
  ...obsidianmd.configs.recommended,
  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
]);
