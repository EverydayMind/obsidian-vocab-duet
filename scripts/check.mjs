// Every check a change has to pass, in parallel. Prints one line per check and
// the output of the ones that failed.
import { spawn } from "node:child_process";

const checks = ["typecheck", "lint", "format", "test", "build"];
const run = (name) =>
  new Promise((resolve) => {
    const began = Date.now();
    let output = "";
    const child = spawn(`npm run --silent ${name}`, { shell: true });
    for (const stream of [child.stdout, child.stderr])
      stream.on("data", (chunk) => (output += chunk));
    child.on("close", (code) => {
      const seconds = ((Date.now() - began) / 1000).toFixed(1);
      console.log(`${code ? "FAIL" : "ok  "} ${name} (${seconds} s)`);
      if (code) console.log(output.trimEnd());
      resolve(code);
    });
  });
const codes = await Promise.all(checks.map(run));
process.exitCode = codes.some(Boolean) ? 1 : 0;
