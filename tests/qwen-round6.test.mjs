import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
const require = createRequire(import.meta.url);
const Core = require("../core.js");
const root = fileURLToPath(new URL("..", import.meta.url));
const read = f => fs.readFileSync(path.join(root, f), "utf8");

test("F1: every workflow stages www/ before running tests (fresh checkout)", () => {
  for (const wf of ["ci.yml", "android.yml", "windows.yml"]) {
    const y = read(".github/workflows/" + wf);
    const build = y.indexOf("npm run build:web");
    const tests = y.indexOf("npm test");
    assert.ok(build >= 0 && tests > build, wf + " must build:web before npm test");
  }
  assert.match(read(".gitignore"), /^www\/$/m);
  assert.match(read("tests/qwen-round3.test.mjs"), /www\/app\.js/);
});

test("F2: exit dialog is styled by stylesheet classes, never inline cssText", async () => {
  const app = read("app.js");
  assert.doesNotMatch(app, /cssText/);
  const css = read("style.css");
  for (const cls of ["arj-exit-backdrop", "arj-exit-panel", "arj-exit-title",
    "arj-exit-body", "arj-exit-row", "arj-exit-btn", "arj-exit-primary", "arj-exit-stay"])
    assert.match(css, new RegExp("\\." + cls + "\\{"), cls + " styled in style.css");
  // Execute the real Back-law IIFE with a fake DOM: Stay resolves false.
  const start = app.indexOf("/* ---- Back law");
  const slice = app.slice(start, app.indexOf("\n})();", start) + 6);
  const els = [];
  const makeEl = () => {
    const el = { children: [], listeners: {}, className: "", textContent: "",
      setAttribute() {}, appendChild(c) { el.children.push(c); },
      addEventListener(ev, fn) { el.listeners[ev] = fn; },
      focus() {}, remove() { el.removed = true; } };
    els.push(el); return el;
  };
  const sandbox = {
    sheetState: null, modalResolve: null, session: null, view: "vault",
    closeModal() {}, requestCloseSheet: async () => true, showView() {},
    history: { back() {} },
    document: { createElement: makeEl, activeElement: null,
      body: { appendChild() {} }, querySelector: () => null, contains: () => false },
    window: {}
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(slice, sandbox);
  const pending = sandbox.__arjRequestExit();
  const backdrop = els.find(e => e.className === "arj-exit-backdrop");
  assert.ok(backdrop, "backdrop uses the stylesheet class");
  const panel = backdrop.children[0];
  assert.match(panel.className, /arj-exit-panel/);
  const stay = panel.children[2].children[0];
  assert.match(stay.className, /arj-exit-stay/);
  stay.listeners.click();
  assert.equal(await pending, false);
  assert.equal(backdrop.removed, true);
});

test("F3: lock during discard dialog cannot throw or render the vault", async () => {
  const app = read("app.js");
  assert.match(app, /closeModal\(false\); \/\/ a discard\/confirm dialog must not outlive the lock/);
  const start = app.indexOf("async function requestCloseSheet(");
  const end = app.indexOf("function sheetHead", start);
  let renders = 0, closes = 0;
  const sandbox = {
    session: { vault: {} }, sheetState: { dirty: true }, view: "vault",
    confirmModal: async () => { // auto-lock fires while dialog is open
      sandbox.session = null; sandbox.sheetState = null; return true;
    },
    closeSheet: () => { closes++; },
    renderVault: () => { renders++; }
  };
  vm.createContext(sandbox);
  vm.runInContext(app.slice(start, end) + "\n;this.__rcs = requestCloseSheet;", sandbox);
  assert.equal(await sandbox.__rcs(), true);
  assert.equal(renders, 0, "no renderVault after lock");
  assert.equal(closes, 0, "sheet already cleared by lockApp");
  // renderVault/showView themselves refuse when locked.
  for (const fn of ["renderVault", "showView"]) {
    const s = app.indexOf("function " + fn + "(");
    const guard = app.slice(s, s + 220);
    assert.match(guard, /if \(!session\) return;/, fn + " guards a null session");
  }
});

test("F4: ragged CSV rows import instead of throwing on missing cells", () => {
  const csv = "title,type,username,password,url,totpSecret,totpIssuer,digits,period,algorithm,category,favorite,notes\r\n" +
    "OnlyTitle\r\n" +
    "Two,login,alice\r\n" +
    "Three,login,bob,secretpw\r\n";
  const items = Core.parsePlainImport(csv);
  assert.equal(items.length, 3);
  assert.equal(items[0].title, "OnlyTitle");
  assert.equal(items[1].username, "alice");
  assert.equal(items[2].password, "secretpw");
  assert.equal(items[2].favorite, false);
  assert.equal(items[2].algorithm, "SHA-1");
});

test("F5: icon generator makes an opaque maskable, distinct from icon-512", () => {
  const script = read("scripts/make_icons.py");
  assert.match(script, /opaque full-bleed/);
  assert.doesNotMatch(script, /save\(master, "icon-maskable-512\.png"/);
  assert.ok(!fs.readFileSync(path.join(root, "icon-512.png"))
    .equals(fs.readFileSync(path.join(root, "icon-maskable-512.png"))));
  assert.ok(fs.existsSync(path.join(root, "icon-foreground-512.png")));
});

test("F6: Android patch wires the brand launcher icon into the project", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sf-android-"));
  const main = path.join(tmp, "app", "src", "main");
  fs.mkdirSync(path.join(main, "java", "com", "arj", "secureforge"), { recursive: true });
  fs.writeFileSync(path.join(main, "AndroidManifest.xml"),
    '<manifest xmlns:android="http://schemas.android.com/apk/res/android">' +
    '<uses-permission android:name="android.permission.INTERNET"/>' +
    '<application android:label="SecureForge"></application></manifest>');
  fs.writeFileSync(path.join(tmp, "app", "build.gradle"),
    "android { defaultConfig { versionCode 1\nversionName \"0.0.1\" } }");
  fs.writeFileSync(path.join(main, "java", "com", "arj", "secureforge", "MainActivity.java"),
    "package com.arj.secureforge;\nimport com.getcapacitor.BridgeActivity;\n" +
    "public class MainActivity extends BridgeActivity {}\n");
  execFileSync(process.execPath, [path.join(root, "scripts/patch-android.mjs"), tmp],
    { stdio: "pipe" });
  const icon = fs.readFileSync(path.join(root, "icon-512.png"));
  const fg = fs.readFileSync(path.join(root, "icon-foreground-512.png"));
  for (const d of ["mdpi", "hdpi", "xhdpi", "xxhdpi", "xxxhdpi"]) {
    const dir = path.join(main, "res", "mipmap-" + d);
    assert.ok(fs.readFileSync(path.join(dir, "ic_launcher.png")).equals(icon), d);
    assert.ok(fs.readFileSync(path.join(dir, "ic_launcher_round.png")).equals(icon), d);
    assert.ok(fs.readFileSync(path.join(dir, "ic_launcher_foreground.png")).equals(fg), d);
  }
  const adaptive = fs.readFileSync(
    path.join(main, "res", "mipmap-anydpi-v26", "ic_launcher.xml"), "utf8");
  assert.match(adaptive, /@mipmap\/ic_launcher_foreground/);
  assert.match(adaptive, /@color\/ic_launcher_background/);
  const manifest = fs.readFileSync(path.join(main, "AndroidManifest.xml"), "utf8");
  assert.match(manifest, /android:icon="@mipmap\/ic_launcher"/);
  assert.match(manifest, /android:roundIcon="@mipmap\/ic_launcher_round"/);
  assert.doesNotMatch(manifest, /INTERNET/);
  fs.rmSync(tmp, { recursive: true, force: true });
});

test("F10: CACHE copy survives the share grace period, then is deleted", async () => {
  const app = read("app.js");
  const start = app.indexOf("function isNative()");
  const end = app.indexOf("function stamp()", start);
  const run = async shareImpl => {
    const timers = [], deleted = [], written = [];
    const sandbox = {
      sharingFile: false, markActivity() {}, toast() {}, h: () => ({}),
      Blob, URL, setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
      window: { Capacitor: { isNativePlatform: () => true, Plugins: {
        Filesystem: { writeFile: async a => { written.push(a.path);
            return { uri: "file:///cache/" + a.path }; },
          deleteFile: async o => { deleted.push(o.path); } },
        Share: { share: shareImpl }
      } } }
    };
    vm.createContext(sandbox);
    vm.runInContext(app.slice(start, end) + "\n;this.__download = download;", sandbox);
    const ok = await sandbox.__download("x.json", "{}", "application/json");
    return { ok, timers, deleted, written };
  };
  const shared = await run(async () => {});
  assert.equal(shared.ok, true);
  // Round-13: unique CACHE name per export; delete targets that exact copy.
  assert.match(shared.written[0], /^x-.+\.json$/);
  assert.deepEqual(shared.deleted, [], "not deleted the instant Share resolves");
  assert.equal(shared.timers.length, 1);
  assert.equal(shared.timers[0].ms, 60000);
  await shared.timers[0].fn();
  assert.deepEqual(shared.deleted, shared.written, "deleted after the grace period");
  const cancelled = await run(async () => { throw new Error("cancel"); });
  assert.equal(cancelled.ok, false);
  assert.deepEqual(cancelled.deleted, cancelled.written, "cancel deletes immediately");
  assert.ok(app.includes("secureforge-.*\\.(json|csv|txt)"),
    "startup cleanup removes stranded export copies");
});

test("F16: encrypted backup with a UTF-8 BOM still restores", () => {
  const b64 = n => Buffer.alloc(n, 7).toString("base64");
  const env = { format: "secureforge-vault", version: 2,
    kdf: { name: "PBKDF2", hash: "SHA-256", iterations: 600000, salt: b64(32) },
    cipher: { name: "AES-GCM", iv: b64(12) },
    ciphertext: Buffer.alloc(48, 3).toString("base64"), createdAt: 1700000000000 };
  const parsed = Core.parseEnvelopeText("\uFEFF" + JSON.stringify(env));
  assert.equal(parsed.format, "secureforge-vault");
  assert.throws(() => JSON.parse("\uFEFF" + JSON.stringify(env)));
  const app = read("app.js");
  assert.equal(app.split("Core.parseEnvelopeText(text)").length - 1, 2,
    "both restore paths strip the BOM");
});
