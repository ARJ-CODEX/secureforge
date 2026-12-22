import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
const require = createRequire(import.meta.url);
const Core = require("../core.js");
const root = fileURLToPath(new URL("..", import.meta.url));
const read = f => fs.readFileSync(path.join(root, f), "utf8");

test("passphrase default and guidance meet the 80-bit target", () => {
  const app = read("app.js");
  assert.match(app, /words: 12, separator/);
  assert.match(app, /max: "12", value: String\(gen\.words\)/);
  assert.doesNotMatch(app, /5\+ words/);
  for (let i = 0; i < 25; i++) {
    const phrase = Core.generatePassphrase(undefined, "-", true, true);
    const parts = phrase.split("-");
    assert.equal(parts.length, 13, "12 generated words plus appended number");
    assert.match(parts[12], /^[0-9]{1,2}$/);
    assert.ok(Core.entropyBits(phrase) >= 80, phrase);
  }
  for (const f of ["guide.js", "GUIDE.md"]) {
    assert.match(read(f), /12 generated words/);
    assert.match(read(f), /about 91 bits/);
  }
});

test("master-password fields disable browser autocomplete", () => {
  const app = read("app.js");
  const masterLines = app.split("\n").filter(line =>
    /aria-label": "(?:Backup master|Master|Confirm master|Current master|New master|Confirm new master) password"/.test(line));
  assert.equal(masterLines.length, 7);
  for (const line of masterLines) assert.match(line, /autocomplete: "off"/, line);
  assert.equal((app.match(/autocomplete: "new-password"/g) || []).length, 1,
    "only the vault item password keeps new-password semantics");
  assert.doesNotMatch(app, /autocomplete: "current-password"/);
});

test("copySecret refuses to copy while the vault is locked", async () => {
  const app = read("app.js");
  const start = app.indexOf("function clearClipboardTimer()");
  const end = app.indexOf("// ---------- Vault list ----------", start);
  assert.ok(start > 0 && end > start);
  let writes = 0;
  const toasts = [];
  const sandbox = {
    session: null, clipboardTimer: null, clipboardValue: null,
    toast: (m, e) => toasts.push([m, !!e]), markActivity() {},
    h: () => ({}), setTimeout: () => 1, clearTimeout: () => {},
    document: { hasFocus: () => true, body: { appendChild() {} } },
    navigator: { clipboard: {
      writeText: async () => { writes++; },
      readText: async () => ""
    } }
  };
  vm.createContext(sandbox);
  vm.runInContext(app.slice(start, end) + "\n;this.__copy = copySecret;", sandbox);
  await sandbox.__copy("s3cret-value", "Password");
  assert.equal(writes, 0, "no clipboard write behind the lock screen");
  assert.deepEqual(toasts, [["Unlock the vault before copying a secret.", true]]);
});

test("storage clear from another tab locks this tab", () => {
  const app = read("app.js");
  const start = app.indexOf('window.addEventListener("storage"');
  const end = app.indexOf('document.addEventListener("visibilitychange"', start);
  assert.ok(start > 0 && end > start);
  let handler = null;
  const locks = [];
  const envelope = { marker: "v1" };
  const sandbox = {
    STORE_KEY: "vault", session: { vault: {} }, envelope,
    window: { addEventListener: (name, fn) => { if (name === "storage") handler = fn; } },
    lockApp: message => locks.push(message)
  };
  vm.createContext(sandbox);
  vm.runInContext(app.slice(start, end), sandbox);
  assert.equal(typeof handler, "function");
  handler({ key: "unrelated", newValue: null });
  handler({ key: "vault", newValue: JSON.stringify(envelope) });
  assert.deepEqual(locks, [], "unrelated and identical writes do not lock");
  handler({ key: null, newValue: null }); // localStorage.clear() in another tab
  assert.equal(locks.length, 1, "clear-all locks instead of resurrecting the vault");
  handler({ key: "vault", newValue: JSON.stringify({ marker: "v2" }) });
  assert.equal(locks.length, 2, "changed vault still locks");
});
