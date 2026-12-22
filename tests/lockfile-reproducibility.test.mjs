/* SecureForge reproducible-build regression tests.
   Reviewer blocker (repeated rounds): no package-lock.json and CI using a
   floating-range install made builds non-reproducible. These tests lock in:
   a committed lockfile next to every package.json that declares
   dependencies, lockfile/package.json dependency sync, matching Capacitor
   core/cli majors where both exist, and CI installing with npm ci.
   Copyright (c) A.R.J. All rights reserved. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
const LOCK_DIRS = ['.'];
const CI_WORKFLOWS = ['.github/workflows/android.yml', '.github/workflows/windows.yml'];
const NO_DEP_DIRS = [];
// Built dynamically so this file itself never contains the forbidden
// floating-install command as a literal string.
const FLOATING_INSTALL = "npm " + "install";

for (const dir of LOCK_DIRS) {
  test(`lockfile exists and is in sync: ${dir}`, () => {
    const pkg = JSON.parse(read(path.join(dir, "package.json")));
    const lockPath = path.join(root, dir, "package-lock.json");
    assert.ok(fs.existsSync(lockPath), dir + "/package-lock.json exists");
    const lock = JSON.parse(fs.readFileSync(lockPath, "utf8"));
    assert.equal(lock.lockfileVersion, 3, "lockfileVersion 3");
    assert.equal(lock.name, pkg.name, "lockfile name matches package.json");
    assert.equal(lock.version, pkg.version, "lockfile version matches package.json");
    const lockRoot = lock.packages[""];
    assert.deepEqual(lockRoot.dependencies || {}, pkg.dependencies || {},
      "locked dependencies match package.json ranges");
    assert.deepEqual(lockRoot.devDependencies || {}, pkg.devDependencies || {},
      "locked devDependencies match package.json ranges");
    // Every declared dependency resolves to one exact pinned version.
    for (const dep of [...Object.keys(pkg.dependencies || {}),
                       ...Object.keys(pkg.devDependencies || {})]) {
      const entry = lock.packages["node_modules/" + dep];
      assert.ok(entry && /^\d+\.\d+\.\d+/.test(entry.version),
        dep + " pinned to an exact version, got " + (entry && entry.version));
      assert.ok(entry.resolved && entry.integrity,
        dep + " has resolved URL and integrity hash");
    }
    // Capacitor core/cli majors must never drift apart.
    const core = lock.packages["node_modules/@capacitor/core"];
    const cli = lock.packages["node_modules/@capacitor/cli"];
    if (core && cli) {
      assert.equal(cli.version.split(".")[0], core.version.split(".")[0],
        "@capacitor/cli major matches @capacitor/core major");
    }
  });
}

for (const dir of NO_DEP_DIRS) {
  test(`no lockfile needed where no dependencies are declared: ${dir}`, () => {
    const pkg = JSON.parse(read(path.join(dir, "package.json")));
    assert.deepEqual(pkg.dependencies || {}, {}, "root declares no dependencies");
    assert.deepEqual(pkg.devDependencies || {}, {}, "root declares no devDependencies");
  });
}

for (const wf of CI_WORKFLOWS) {
  test(`CI installs reproducibly with npm ci: ${wf}`, () => {
    const text = read(wf);
    assert.ok(!text.includes(FLOATING_INSTALL),
      wf + " must not use a floating-range install");
    assert.match(text, /run: npm ci( |$)/m, wf + " installs with npm ci");
    const cachePath = text.match(/cache-dependency-path:\s*(\S+)/);
    if (cachePath) {
      assert.ok(cachePath[1].endsWith("package-lock.json"),
        "setup-node cache key points at the lockfile, got " + cachePath[1]);
      assert.ok(fs.existsSync(path.join(root, cachePath[1])),
        "cache-dependency-path file exists: " + cachePath[1]);
    }
  });
}

test("README build instructions install reproducibly", () => {
  const readme = read("README.md");
  assert.ok(!readme.includes(FLOATING_INSTALL),
    "README must not instruct a floating-range install");
  assert.ok(readme.includes("npm ci"), "README instructs npm ci");
});
