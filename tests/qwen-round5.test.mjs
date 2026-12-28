import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const Core = require("../core.js");
const read = f => fs.readFileSync(new URL("../" + f, import.meta.url), "utf8");
const APP_URL = pathToFileURL(path.join("/app", "index.html")).href;
const b64 = n => Buffer.alloc(n, 7).toString("base64");
const fakeEnvelope = fill => Core.validateEnvelope({
  format: "secureforge-vault", version: 2,
  kdf: { name: "PBKDF2", hash: "SHA-256", iterations: 600000, salt: b64(32) },
  cipher: { name: "AES-GCM", iv: b64(12) },
  ciphertext: Buffer.alloc(48, fill).toString("base64"), createdAt: 1700000000000
});

test("Share sheet does not lock-on-hide and abort restore/import", async () => {
  const app = read("app.js");
  const dlStart = app.indexOf("function isNative()");
  const dlEnd = app.indexOf("function stamp()", dlStart);
  const visStart = app.indexOf('document.addEventListener("visibilitychange", () => {\n    if (!session');
  const visEnd = app.indexOf('window.addEventListener("focus"', visStart);
  assert.ok(dlStart > 0 && dlEnd > dlStart && visStart > 0 && visEnd > visStart);
  const handlers = {};
  let locks = 0;
  const sandbox = {
    session: { vault: { settings: { lockOnHide: true } } },
    pickingFile: false, sharingFile: false,
    lockApp: () => { locks++; }, tick: () => {}, markActivity: () => {},
    toast: () => {}, h: () => ({}), Blob, URL, setTimeout: () => 1,
    document: { hidden: true, body: { appendChild() {} },
      addEventListener: (ev, fn) => { handlers[ev] = fn; } },
    window: { addEventListener: (ev, fn) => { handlers[ev] = fn; },
      Capacitor: { isNativePlatform: () => true, Plugins: {
        Filesystem: { writeFile: async () => ({ uri: "file:///cache/x.json" }),
          deleteFile: async () => {} },
        Share: { share: async () => {
          // Android backgrounds the app while the share sheet is open.
          handlers.visibilitychange(); handlers.pagehide();
        } }
      } } }
  };
  vm.createContext(sandbox);
  vm.runInContext(app.slice(dlStart, dlEnd) + app.slice(visStart, visEnd) +
    "\n;this.__download = download;", sandbox);
  assert.equal(await sandbox.__download("x.json", "{}", "application/json"), true);
  assert.equal(locks, 0, "share sheet hide must not lock/abort the operation");
  handlers.visibilitychange();
  assert.equal(locks, 1, "lock-on-hide works again after the share finishes");
  assert.match(app, /if \(!session \|\| pickingFile \|\| sharingFile\) return; \/\/ OS picker\/share sheet/);
});

test("stale tab cannot overwrite a newer envelope from another tab", async () => {
  const app = read("app.js");
  const start = app.indexOf("function loadEnvelopeRaw()");
  const end = app.indexOf("// Keep the previous ciphertext", start);
  assert.ok(start > 0 && end > start);
  const envA = fakeEnvelope(1), envB = fakeEnvelope(2), envC = fakeEnvelope(3);
  const store = new Map([["secureforge.vault.v1", JSON.stringify(envB)]]);
  const sandbox = {
    STORE_KEY: "secureforge.vault.v1", envelope: envA,
    session: { vault: { items: [], settings: {} }, key: {}, salt: new Uint8Array(32), iterations: 600000 },
    localStorage: { getItem: k => store.get(k) ?? null,
      setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) },
    Core: { ...Core, encryptVault: async () => ({ envelope: envC }),
      normalizeVault: v => v },
    cloneVault: v => JSON.parse(JSON.stringify(v)),
    totpCache: new Map(), toast: () => {}
  };
  vm.createContext(sandbox);
  vm.runInContext(app.slice(start, end) + "\n;this.__saveVault = saveVault;", sandbox);
  await assert.rejects(() => sandbox.__saveVault(c => c), /changed in another tab/);
  assert.equal(store.get("secureforge.vault.v1"), JSON.stringify(envB),
    "newer envelope from the other tab survives untouched");
  store.set("secureforge.vault.v1", JSON.stringify(envA));
  await sandbox.__saveVault(c => c);
  assert.equal(store.get("secureforge.vault.v1"), JSON.stringify(envC),
    "save proceeds when storage still holds this tab's envelope");
  // Unlock and lock-screen restore also re-read instead of trusting render-time state.
  assert.match(app, /const freshState = loadEnvelope\(\);\s*\n\s*if \(freshState\.status !== "ok"\)/);
  assert.match(app, /if \(loadEnvelopeRaw\(\) !== rawCurrent\)/);
  assert.match(app, /assertStoredEnvelopeIs\(startEnvelope\);/);
});

test("editor paste is never silently truncated by maxlength", () => {
  const app = read("app.js");
  assert.doesNotMatch(app, /maxlength/, "no editor field truncates pasted content");
  assert.match(app, /is too long:[\s\S]*?Nothing was saved; shorten it first/,
    "over-long paste reaches the plain refusal instead");
  for (const key of ["title", "username", "password", "url", "secret", "category", "notes"])
    assert.match(app, new RegExp("Core\\.LIMITS\\." + key),
      key + " limit still validated on submit");
});

test("Electron will-navigate allows only the app index.html, not dropped files", async () => {
  const handlers = {};
  const external = [];
  let win = null;
  class FakeWindow {
    constructor() { this.webContents = { setWindowOpenHandler() {},
      on: (ev, fn) => { handlers[ev] = fn; },
      executeJavaScript: async () => true }; }
    loadFile() {} on() {} isDestroyed() { return false; } close() {}
  }
  const electron = {
    app: { enableSandbox() {}, requestSingleInstanceLock: () => true, quit() {},
      on() {}, whenReady: () => Promise.resolve(), getVersion: () => "1.0.3",
      isPackaged: true },
    BrowserWindow: class extends FakeWindow { constructor() { super(); win = this; }
      static getAllWindows() { return win ? [win] : []; } },
    ipcMain: { handle() {} },
    shell: { openExternal: u => external.push(u) },
    session: { defaultSession: { setPermissionRequestHandler() {},
      setPermissionCheckHandler() {} } }
  };
  const sandbox = { require: id => id === "electron" ? electron : require(id),
    process, console, URL, __dirname: "/app/desktop" };
  vm.createContext(sandbox);
  vm.runInContext(read("desktop/main.js"), sandbox);
  await new Promise(r => setTimeout(r, 10));
  assert.ok(handlers["will-navigate"] && handlers["will-redirect"]);
  const nav = url => { let prevented = false;
    handlers["will-navigate"]({ preventDefault: () => { prevented = true; } }, url);
    return prevented; };
  assert.equal(nav(APP_URL), false, "own page allowed");
  assert.equal(nav(APP_URL + "#main"), false, "skip-link fragment allowed");
  assert.equal(nav("file:///tmp/evil.html"), true, "dropped hostile HTML refused");
  assert.equal(nav(new URL("other.html", APP_URL).href), true, "other local pages refused");
  assert.equal(nav(APP_URL + "?x=1"), true, "query variant refused");
  assert.equal(nav("https://example.com/"), true, "web navigation refused in-window");
  assert.deepEqual(external, ["https://example.com/"], "https handed to the system browser");
  let redirected = false;
  handlers["will-redirect"]({ preventDefault: () => { redirected = true; } },
    "file:///tmp/evil.html");
  assert.equal(redirected, true, "redirect to a dropped file refused");
  assert.equal(JSON.parse(read("package.json")).version, "1.0.6", "release version");
});
