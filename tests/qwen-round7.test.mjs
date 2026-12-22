import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { pathToFileURL } from "node:url";
const require = createRequire(import.meta.url);
const Core = require("../core.js");
const root = fileURLToPath(new URL("..", import.meta.url));
const read = f => fs.readFileSync(path.join(root, f), "utf8");

test("F1: desktop auto-backup cancel/error resolves false, only a real write resolves true", async () => {
  const app = read("app.js");
  const start = app.indexOf("function isNative()");
  const end = app.indexOf("function stamp()", start);
  const run = async saveImpl => {
    const toasts = [], saved = [];
    const sandbox = {
      sharingFile: false, markActivity() {},
      toast: (m, e) => toasts.push([m, !!e]),
      h: () => { throw new Error("blob download must not run on desktop"); },
      Blob, URL, setTimeout: () => 1,
      document: { body: { appendChild() {} } },
      window: { SecureForgeDesktop: { saveFile: async (name, text) => {
        saved.push([name, text]); return saveImpl(); } } }
    };
    vm.createContext(sandbox);
    vm.runInContext(app.slice(start, end) + "\n;this.__download = download;", sandbox);
    const ok = await sandbox.__download(
      "secureforge-auto-backup-before-restore-2026-12-20.secureforge.json",
      "{\"vault\":true}", "application/json");
    return { ok, toasts, saved };
  };
  const cancelled = await run(async () => ({ ok: false, canceled: true }));
  assert.equal(cancelled.ok, false, "cancelled save dialog must stop the Replace");
  assert.match(cancelled.toasts[0][0], /cancelled/);
  assert.equal(cancelled.saved[0][1], "{\"vault\":true}");
  const failed = await run(async () => ({ ok: false }));
  assert.equal(failed.ok, false, "write error must stop the Replace");
  assert.match(failed.toasts[0][0], /could not be saved/);
  const threw = await run(async () => { throw new Error("ipc dead"); });
  assert.equal(threw.ok, false);
  const written = await run(async () => ({ ok: true }));
  assert.equal(written.ok, true, "only an actual write lets Replace proceed");
  assert.deepEqual(written.toasts, []);
});

test("F1: Electron save-file handler writes only after dialog approval, own window only", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sf-save-"));
  const target = path.join(tmp, "backup.secureforge.json");
  const handlers = {}, windows = [];
  let dialogResult = { canceled: true };
  let dialogOpts = null;
  class FakeWindow {
    constructor() {
      this.webContents = {
        setWindowOpenHandler() {}, on() {},
        getURL: () => pathToFileURL(path.join(root, "index.html")).href,
        executeJavaScript: async () => true
      };
      windows.push(this);
    }
    loadFile() {} on() {} isDestroyed() { return false; }
  }
  let ready = null;
  const electron = {
    app: { enableSandbox() {}, requestSingleInstanceLock: () => true, quit() {},
      isPackaged: true, getVersion: () => "1.0.3",
      whenReady: () => ({ then: fn => { ready = fn; } }), on() {} },
    BrowserWindow: FakeWindow,
    dialog: { showSaveDialog: async (_w, opts) => { dialogOpts = opts; return dialogResult; } },
    ipcMain: { handle: (name, fn) => { handlers[name] = fn; } },
    shell: { openExternal() {} },
    session: { defaultSession: { setPermissionRequestHandler() {}, setPermissionCheckHandler() {} } }
  };
  const sandbox = { console, URL, __dirname: path.join(root, "desktop"),
    require: id => id === "electron" ? electron : require(id) };
  vm.createContext(sandbox);
  vm.runInContext(read("desktop/main.js"), sandbox);
  ready();
  const save = handlers["secureforge:save-file"];
  assert.equal(typeof save, "function");
  const own = { sender: windows[0].webContents };
  assert.deepEqual({ ...await save(own, "../evil/backup.json", "{}") },
    { ok: false, canceled: true });
  assert.equal(dialogOpts.defaultPath, "backup.json", "suggested name is a plain file name");
  assert.equal(fs.existsSync(target), false, "cancel writes nothing");
  dialogResult = { canceled: false, filePath: target };
  assert.deepEqual({ ...await save(own, "backup.secureforge.json", "{\"a\":1}") }, { ok: true });
  assert.equal(fs.readFileSync(target, "utf8"), "{\"a\":1}", "exact bytes on disk");
  const foreign = { sender: { getURL: () => "file:///tmp/hostile.html" } };
  assert.deepEqual({ ...await save(foreign, "x.json", "{}") }, { ok: false },
    "a foreign page can never trigger a save");
  assert.match(read("desktop/preload.js"), /saveFile:.*secureforge:save-file/s);
  fs.rmSync(tmp, { recursive: true, force: true });
});

test("F2: third-party CSV apostrophe passwords import byte-for-byte; own CSV still round-trips", () => {
  const external = "name,url,username,password,note\n" +
    "Site,https://example.com,alice,'=secret,x\n" +
    "Bank,https://bank.example,bob,'@Home2024,y\n" +
    "Mail,https://mail.example,carol,'-minus,z\n" +
    "Shop,https://shop.example,dan,'+plus,w\n";
  const items = Core.parsePlainImport(external);
  assert.deepEqual(items.map(i => i.password),
    ["'=secret", "'@Home2024", "'-minus", "'+plus"],
    "external apostrophe is part of the real password, never stripped");
  const own = [Core.normalizeItem({ title: "=SUM(A1:A2)", type: "login",
    username: "u", password: "'=secret" })];
  const back = Core.parsePlainImport(Core.toCsv(own));
  assert.equal(back[0].title, "=SUM(A1:A2)", "own formula guard still reversed");
  assert.equal(back[0].password, "'=secret", "own genuine apostrophe still round-trips");
  const back2 = Core.parsePlainImport(Core.toCsv(back));
  assert.equal(back2[0].password, "'=secret", "second own round-trip stable");
});

test("F3: over-long import fields are refused plainly, never silently truncated", () => {
  const longPw = "x".repeat(Core.LIMITS.password + 1);
  assert.throws(
    () => Core.parsePlainImport(JSON.stringify({ items: [
      { title: "Good", username: "u", password: "ok" },
      { title: "Bad", username: "u", password: longPw }] })),
    /Import item 2 has a password longer than 1024 characters; nothing was imported/);
  assert.throws(
    () => Core.parsePlainImport("title,username,password\nSite,u," + longPw + "\n"),
    /password longer than 1024/);
  assert.throws(
    () => Core.parsePlainImport(JSON.stringify({ items: [
      { title: "T".repeat(Core.LIMITS.title + 1), password: "ok" }] })),
    /title longer than 160/);
  assert.throws(
    () => Core.parsePlainImport(JSON.stringify({ items: [
      { title: "Note", type: "note", notes: "n".repeat(Core.LIMITS.notes + 1) }] })),
    /notes longer than 20000/);
  const atLimit = Core.parsePlainImport(JSON.stringify({ items: [
    { title: "Edge", username: "u", password: "x".repeat(Core.LIMITS.password) }] }));
  assert.equal(atLimit[0].password.length, Core.LIMITS.password,
    "exactly-at-limit still imports whole");
});

test("F6: copySecret landing after lock is cleared, never left behind the locked vault", async () => {
  const app = read("app.js");
  const start = app.indexOf("function clearClipboardTimer()");
  const end = app.indexOf("// ---------- Vault list ----------", start);
  assert.ok(start > 0 && end > start);
  const run = async lockMidWrite => {
    let store = "", resolveWrite = null;
    const toasts = [], timers = [];
    const sessionObj = { vault: { settings: { clipboardSeconds: 30 } } };
    const sandbox = {
      session: sessionObj, clipboardTimer: null, clipboardValue: null,
      toast: (m, e) => toasts.push([m, !!e]), markActivity() {},
      h: () => ({}),
      setTimeout: (fn, ms) => { timers.push(ms); return timers.length; },
      clearTimeout: () => {},
      document: { hasFocus: () => true, body: { appendChild() {} } },
      navigator: { clipboard: {
        writeText: v => v === ""
          ? Promise.resolve(store = "")
          : new Promise(res => { resolveWrite = () => { store = v; res(); }; }),
        readText: async () => store
      } }
    };
    vm.createContext(sandbox);
    vm.runInContext(app.slice(start, end) + "\n;this.__copy = copySecret;", sandbox);
    const pending = sandbox.__copy("s3cret-value", "Password");
    if (lockMidWrite) { sandbox.session = null; sandbox.clipboardValue = null; }
    resolveWrite();
    await pending;
    return { store, toasts, timers, clipboardValue: sandbox.clipboardValue };
  };
  const locked = await run(true);
  assert.equal(locked.store, "", "secret cleared instead of landing after lock");
  assert.deepEqual(locked.toasts, [], "no 'copied' toast on the lock screen");
  assert.deepEqual(locked.timers, [], "no fresh clear timer armed after lock");
  assert.equal(locked.clipboardValue, null);
  const normal = await run(false);
  assert.equal(normal.store, "s3cret-value", "normal copy still lands");
  assert.match(normal.toasts[0][0], /Password copied/);
  assert.deepEqual(normal.timers, [30000], "normal copy still arms the clear timer");
});
