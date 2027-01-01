// Builds the plugin and runs every suite in an isolated Obsidian, two at a
// time. `npm run test:e2e -- reading` runs only the suites with that name.
import { spawn, spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";

const HELPERS = ["run.mjs", "harness.mjs", "speech.mjs", "answers.mjs"];
const wanted = process.argv.slice(2);
const suites = readdirSync(import.meta.dirname)
  .filter((file) => file.endsWith(".mjs") && !HELPERS.includes(file))
  .filter((file) => !wanted.length || wanted.some((w) => file.startsWith(w)));

const built = spawnSync("npm run --silent build", {
  shell: true,
  stdio: "inherit",
});
if (built.status) process.exit(built.status);

let failed = false;
const queue = [...suites];
const worker = async () => {
  for (let file; (file = queue.shift());)
    await new Promise((resolve) => {
      const child = spawn(process.execPath, [`${import.meta.dirname}/${file}`]);
      let output = "";
      for (const stream of [child.stdout, child.stderr])
        stream.on("data", (chunk) => (output += chunk));
      child.on("close", (code) => {
        process.stdout.write(output);
        if (code) failed = true;
        resolve();
      });
    });
};
await Promise.all([worker(), worker()]);
process.exitCode = failed ? 1 : 0;
