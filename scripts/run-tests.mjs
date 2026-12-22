/* Cross-platform test runner. Copyright (c) A.R.J. All rights reserved.
   `node --test tests/*.test.mjs` relies on the shell expanding the glob,
   which cmd.exe on Windows does not do (and older Node test runners do
   not expand it either), so `npm test` failed there. Discover the test
   files here and hand them to the Node test runner explicitly. */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const testsDir = path.join(root, "tests");
const files = fs.readdirSync(testsDir)
  .filter(f => f.endsWith(".test.mjs"))
  .sort()
  .map(f => path.join(testsDir, f));
if (!files.length) {
  console.error("No test files found in " + testsDir);
  process.exit(1);
}
// Forward extra args (e.g. --test-name-pattern) to the runner.
const result = spawnSync(process.execPath,
  ["--test", ...process.argv.slice(2), ...files],
  { stdio: "inherit", cwd: root });
if (result.error) {
  console.error("Could not start the test runner: " + result.error.message);
  process.exit(1);
}
process.exit(result.status === null ? 1 : result.status);
