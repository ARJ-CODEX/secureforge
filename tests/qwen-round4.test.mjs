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

test("B15: type switch never retains hidden credentials", () => {
  const login = { title: "Mail", type: "login", username: "u", password: "p",
    url: "https://m.example", totpSecret: "JBSWY3DPEHPK3PXP", totpIssuer: "Mail", notes: "n" };
  const asNote = Core.normalizeItem({ ...login, type: "note" });
  assert.equal(asNote.username, ""); assert.equal(asNote.password, "");
  assert.equal(asNote.url, ""); assert.equal(asNote.totpSecret, "");
  assert.equal(asNote.totpIssuer, ""); assert.equal(asNote.notes, "n");
  const asTotp = Core.normalizeItem({ ...login, type: "totp" });
  assert.equal(asTotp.username, ""); assert.equal(asTotp.password, "");
  assert.equal(asTotp.url, ""); assert.equal(asTotp.totpSecret, "JBSWY3DPEHPK3PXP");
  const kept = Core.normalizeItem(login);
  assert.equal(kept.password, "p"); assert.equal(kept.totpSecret, "JBSWY3DPEHPK3PXP",
    "a login keeps its own two-factor secret");
  const inferred = Core.normalizeItem({ title: "X", username: "u", password: "p",
    totpSecret: "JBSWY3DPEHPK3PXP" });
  assert.equal(inferred.type, "login", "credentials + TOTP infers login, not totp-only");
  assert.equal(inferred.password, "p");
});

function loadDownload(shareImpl) {
  const app = read("app.js");
  const start = app.indexOf("function isNative()");
  const end = app.indexOf("function stamp()", start);
  const calls = [];
  const window = { Capacitor: { isNativePlatform: () => true, Plugins: {
    Filesystem: {
      writeFile: async a => { calls.push(["write", a.path, a.directory]); return { uri: "file:///cache/" + a.path }; },
      deleteFile: async a => { calls.push(["delete", a.path, a.directory]); }
    },
    Share: { share: async a => { calls.push(["share", [...a.files]]); return shareImpl(); } }
  } } };
  const timers = [];
  const sandbox = { window, toast: () => {}, h: () => ({}), sharingFile: false, markActivity: () => {},
    document: { body: { appendChild() {} } }, Blob, URL,
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; } };
  vm.createContext(sandbox);
  vm.runInContext(app.slice(start, end) + "\n;this.__download = download;", sandbox);
  return { download: sandbox.__download, calls, timers };
}

test("B8: plain-export CACHE copy is deleted after Share, success or cancel", async () => {
  const ok = loadDownload(() => {});
  assert.equal(await ok.download("secureforge-plain-export.json", "{}", "application/json"), true);
  // Round-6: after a successful share the copy survives a 60s grace
  // period so a lazy recipient can still read the granted URI.
  assert.deepEqual(ok.calls.map(c => c[0]), ["write", "share"]);
  assert.equal(ok.timers[0].ms, 60000);
  await ok.timers[0].fn();
  assert.deepEqual(ok.calls.map(c => c[0]), ["write", "share", "delete"],
    "cache copy removed after the grace period");
  // Round-13: the CACHE copy carries a unique suffix so same-day exports
  // cannot collide; the delete must target that exact written path.
  assert.match(ok.calls[0][1], /^secureforge-plain-export-.+\.json$/);
  assert.deepEqual(ok.calls[2], ["delete", ok.calls[0][1], "CACHE"]);
  const cancelled = loadDownload(() => { throw new Error("cancelled"); });
  assert.equal(await cancelled.download("secureforge-plain-export.csv", "x", "text/csv"), false);
  assert.deepEqual(cancelled.calls.map(c => c[0]), ["write", "share", "delete"],
    "cache copy removed after a cancelled share too");
  assert.deepEqual(cancelled.calls[2], ["delete", cancelled.calls[0][1], "CACHE"]);
});

test("B5: sheet history — reopen replaces, dead entry skipped, dirty cancel re-pushes", async () => {
  const app = read("app.js");
  const sheetStart = app.indexOf("function openSheet(");
  const sheetEnd = app.indexOf("function sheetHead(", sheetStart);
  const popStart = app.indexOf('window.addEventListener("popstate"');
  const popEnd = app.indexOf('document.addEventListener("keydown"', popStart);
  assert.ok(sheetStart > 0 && sheetEnd > sheetStart && popStart > 0 && popEnd > popStart);
  // The browser previous page sits below the root view entry, as in a
  // real PWA history; a root Back press must reach it, not die on a
  // UI-closed sheet's dead entry.
  const stack = [{ external: true }, { sfView: "vault" }];
  let popHandler = null, discardAnswer = true;
  const history = {
    pushState: s => stack.push(s),
    replaceState: s => { stack[stack.length - 1] = s; },
    back: () => { stack.pop(); const e = { state: stack[stack.length - 1] };
      queueMicrotask(() => popHandler(e)); }
  };
  const node = () => ({ querySelector: () => null });
  const sandbox = {
    history, view: "vault", session: { vault: { items: [] } }, modalResolve: null,
    sheetState: null,
    window: { addEventListener: (ev, fn) => { if (ev === "popstate") popHandler = fn; } },
    document: { addEventListener() {} },
    h: () => ({ addEventListener() {} }),
    $: () => ({ replaceChildren() {} }),
    confirmModal: async () => discardAnswer,
    closeModal() {}, renderVault() {}, showView() {}, updateTotpDisplays() {}
  };
  vm.createContext(sandbox);
  vm.runInContext(app.slice(sheetStart, sheetEnd) + app.slice(popStart, popEnd) +
    "\n;this.__api = { openSheet, requestCloseSheet, getSheet: () => sheetState };", sandbox);
  const { openSheet, requestCloseSheet, getSheet } = sandbox.__api;
  const tick = () => new Promise(r => setTimeout(r, 5));

  openSheet(node(), { kind: "detail", itemId: "1", dirty: false });
  assert.equal(stack.length, 3, "opening a sheet pushes one entry");
  openSheet(node(), { kind: "detail", itemId: "1", dirty: false }); // favorite toggle reopen
  assert.equal(stack.length, 3, "reopening over an open sheet replaces, no dead entry");
  await requestCloseSheet(); // close from the UI
  assert.equal(getSheet(), null);
  history.back(); await tick(); await tick();
  assert.equal(stack.length, 1,
    "one Back press skips the dead sheet entry and the root view, reaching the previous page");

  stack.push({ sfView: "vault" }); // re-entered the app
  openSheet(node(), { kind: "editor", itemId: "1", dirty: true });
  discardAnswer = false;
  history.back(); await tick(); // Back, then keep editing
  assert.ok(getSheet(), "sheet stays open when discard is cancelled");
  assert.equal(stack.length, 3, "sheet entry restored so next Back closes it");
  discardAnswer = true;
  history.back(); await tick();
  assert.equal(getSheet(), null, "next Back closes the sheet");
  assert.equal(stack.length, 2);
});

test("B6: Electron allows clipboard only for its own file:// window", async () => {
  const handlers = {};
  class FakeWindow {
    constructor() { this.webContents = { setWindowOpenHandler() {}, on() {},
      executeJavaScript: async () => true }; }
    loadFile() {} on() {} isDestroyed() { return false; } close() {}
  }
  let win = null;
  const electron = {
    app: { enableSandbox() {}, requestSingleInstanceLock: () => true, quit() {},
      on() {}, whenReady: () => Promise.resolve(), getVersion: () => "1.0.3",
      isPackaged: true },
    BrowserWindow: class extends FakeWindow { constructor() { super(); win = this; }
      static getAllWindows() { return win ? [win] : []; } },
    ipcMain: { handle() {} },
    shell: { openExternal() {} },
    session: { defaultSession: {
      setPermissionRequestHandler: fn => { handlers.request = fn; },
      setPermissionCheckHandler: fn => { handlers.check = fn; }
    } }
  };
  const sandbox = { require: id => id === "electron" ? electron : require(id),
    process, console, URL, __dirname: "/app/desktop" };
  vm.createContext(sandbox);
  vm.runInContext(read("desktop/main.js"), sandbox);
  await new Promise(r => setTimeout(r, 10)); // whenReady callback
  assert.ok(win && handlers.request && handlers.check, "window + handlers created");
  const ask = (wc, perm, url) => new Promise(res =>
    handlers.request(wc, perm, res, { requestingUrl: url }));
  assert.equal(await ask(win.webContents, "clipboard-read", APP_URL), true,
    "clipboard read-verify allowed so clearing can work");
  assert.equal(await ask(win.webContents, "clipboard-sanitized-write", APP_URL), true);
  assert.equal(await ask(win.webContents, "clipboard-read", "https://evil.example/"), false);
  assert.equal(await ask(win.webContents, "media", APP_URL), false,
    "camera/mic still denied");
  assert.equal(await ask({}, "clipboard-read", APP_URL), false,
    "other webContents denied");
  assert.equal(handlers.check(win.webContents, "clipboard-read", pathToFileURL(path.join("/app", "")).href,
    { requestingUrl: APP_URL }), true);
  assert.equal(handlers.check(win.webContents, "geolocation", pathToFileURL(path.join("/app", "")).href,
    { requestingUrl: APP_URL }), false);
});

test("B11: restore/import recheck the session after awaits before touching session.vault", () => {
  const app = read("app.js");
  assert.match(app, /decryptVault\(env, password\);\s*\n\s*if \(session !== startSession\)[^\n]*\n\s*const current = Core\.summarizeItems\(session\.vault\.items\)/,
    "lock during backup decrypt cannot TypeError on session.vault");
  assert.match(app, /parsePlainImportReport\(text\);[\s\S]{0,80}?\s*\n\s*if \(session !== startSession\)[^\n]*\n\s*const sum = Core\.summarizeItems\(items\)/,
    "lock during import read cannot TypeError on session.vault");
  assert.match(app, /if \(session !== startSession\) return; \/\/ locked mid-loop/);
  assert.equal(JSON.parse(read("package.json")).version, "1.0.6", "release version");
});
