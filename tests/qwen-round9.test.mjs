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

test("import: invalid rows are counted and reported, not silently dropped", () => {
  const csv = "title,username,password\nGood,u,p\n,u2,p2\nAlso good,u3,p3\n";
  const report = Core.parsePlainImportReport(csv);
  assert.equal(report.items.length, 2);
  assert.equal(report.skippedInvalid, 1);
  assert.equal(report.totalRows, 3);
  assert.equal(Core.parsePlainImport(csv).length, 2, "old API still returns items");
  const json = JSON.stringify({ items: [
    { title: "A", type: "login", username: "u", password: "p" },
    { type: "login", username: "no-title" },
    { title: "Bad code", type: "totp", totpSecret: "not!base32" }
  ]});
  const r2 = Core.parsePlainImportReport(json);
  assert.equal(r2.items.length, 1);
  assert.equal(r2.skippedInvalid, 2);
  const app = read("app.js");
  assert.match(app, /parsePlainImportReport/);
  assert.match(app, /invalid row\(s\) skipped/, "result toast reports skipped rows");
});

test("import: exact duplicates are fingerprinted and skipped, not doubled", () => {
  const a = Core.normalizeItem({ title: "Mail", type: "login", username: "u", password: "p", url: "https://example.com" }, new Set());
  const b = Core.normalizeItem({ title: "Mail", type: "login", username: "u", password: "p", url: "https://example.com" }, new Set());
  assert.notEqual(a.id, b.id);
  assert.equal(Core.itemFingerprint(a), Core.itemFingerprint(b),
    "same content, different id/timestamps = duplicate");
  const c = Core.normalizeItem({ title: "Mail", type: "login", username: "u", password: "different" }, new Set());
  assert.notEqual(Core.itemFingerprint(a), Core.itemFingerprint(c),
    "different password is not a duplicate");
  const app = read("app.js");
  assert.match(app, /fingerprints\.has\(fp\)/);
  assert.match(app, /exact duplicate\(s\) skipped/);
});

test("desktop Open: a refused over-long address is reported, not silent", async () => {
  const app = read("app.js");
  const start = app.indexOf("function isNative()");
  const end = app.indexOf("function stamp()", start);
  const run = async desktopResult => {
    const toasts = [];
    const sandbox = {
      sharingFile: false, markActivity() {},
      toast: (m, e) => toasts.push([m, !!e]),
      h: () => { throw new Error("no DOM here"); },
      Blob, URL, setTimeout: () => 1,
      document: { body: { appendChild() {} } },
      window: { SecureForgeDesktop: { openExternal: async () => desktopResult } }
    };
    vm.createContext(sandbox);
    vm.runInContext(app.slice(start, end) + "\n;this.__openWebsite = openWebsite;", sandbox);
    await sandbox.__openWebsite("https://example.com/" + "a".repeat(3000));
    return toasts;
  };
  const refused = await run(false);
  assert.equal(refused.length, 1, "main-process refusal must surface");
  assert.match(refused[0][0], /Could not open the website/);
  assert.deepEqual(await run(true), [], "successful open stays quiet");
});

test("lock during discard: sheet history entry is neutralized, no ghost Back", () => {
  const app = read("app.js");
  const start = app.indexOf("function lockApp(");
  const end = app.indexOf("function startTicker()", start);
  const replaced = [];
  const sandbox = {
    session: { vault: {} }, sheetState: { kind: "editor", dirty: true }, view: "vault",
    gen: { value: "x" }, totpCache: new Map(),
    clearClipboardNow() {}, clearClipboardTimer() {}, clipboardValue: "s",
    stopTicker() {}, closeModal() {}, renderLock() {}, toast() {},
    history: { replaceState: state => replaced.push(state) },
    $: () => ({ replaceChildren() {} }), $$: () => []
  };
  vm.createContext(sandbox);
  vm.runInContext(app.slice(start, end) + "\n;this.__lockApp = lockApp;", sandbox);
  sandbox.__lockApp("Vault auto-locked after inactivity.");
  assert.equal(JSON.stringify(replaced), JSON.stringify([{ sfView: "vault" }]),
    "current entry no longer claims a sheet that locking destroyed");
});

test("setup race: other-tab vault message survives the re-render", () => {
  const app = read("app.js");
  const i = app.indexOf("A vault was created in another tab");
  assert.ok(i > 0);
  const around = app.slice(i - 400, i + 200);
  assert.match(around, /renderLock\(\);[\s\S]*toast\("A vault was created in another tab/,
    "message goes through toast after renderLock replaced the form");
  assert.doesNotMatch(around, /throw new Error\("A vault was created/,
    "throwing would land in the detached form error box and vanish");
});

test("editor: hidden type fields cannot block saving", () => {
  const app = read("app.js");
  const i = app.indexOf("Fields hidden by the chosen type are not validated");
  assert.ok(i > 0, "hidden-field clearing present");
  const around = app.slice(i, i + 600);
  assert.match(around, /candidate\.type !== "login"[\s\S]*candidate\.url = ""/);
  assert.match(around, /candidate\.type === "note"[\s\S]*candidate\.totpSecret = ""/);
  // And normalizeItem really drops them, so nothing hidden is stored.
  const note = Core.normalizeItem({ title: "N", type: "note", notes: "x",
    username: "u", password: "p", url: "https://example.com", totpSecret: "JBSWY3DPEHPK3PXP" }, new Set());
  assert.equal(note.username, ""); assert.equal(note.password, "");
  assert.equal(note.url, ""); assert.equal(note.totpSecret, "");
});
