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

test("F1: test paths use fileURLToPath, never URL.pathname (Windows-safe)", () => {
  for (const f of fs.readdirSync(path.join(root, "tests"))) {
    if (!f.endsWith(".mjs")) continue;
    const src = read("tests/" + f);
    assert.ok(!/import\.meta\.url\)\.pathname/.test(src),
      f + " must not resolve file paths via URL.pathname (breaks on Windows drive letters/spaces)");
  }
  // The resolved root/script paths are real filesystem paths here, and
  // fileURLToPath is the API that also yields C:\... on Windows.
  assert.ok(fs.existsSync(path.join(root, "scripts", "patch-android.mjs")));
  assert.equal(fileURLToPath(new URL("../scripts/patch-android.mjs", import.meta.url)),
    path.join(root, "scripts", "patch-android.mjs"));
});

test("F4: Android Open website uses Capacitor Browser, never dead window.open", async () => {
  const app = read("app.js");
  const start = app.indexOf("function isNative()");
  const end = app.indexOf("function stamp()", start);
  const run = async windowStub => {
    const toasts = [];
    const sandbox = {
      sharingFile: false, markActivity() {},
      toast: (m, e) => toasts.push([m, !!e]),
      h: () => { throw new Error("download DOM must not run here"); },
      Blob, URL, setTimeout: () => 1,
      document: { body: { appendChild() {} } },
      window: windowStub
    };
    vm.createContext(sandbox);
    vm.runInContext(app.slice(start, end) + "\n;this.__openWebsite = openWebsite;", sandbox);
    await sandbox.__openWebsite("https://example.com/login");
    return toasts;
  };
  // Native with Browser plugin: plugin opens, window.open untouched.
  const opened = [];
  let toasts = await run({
    Capacitor: { isNativePlatform: () => true,
      Plugins: { Browser: { open: async opts => opened.push(opts.url) } } },
    open: () => { throw new Error("window.open is dead in the WebView"); }
  });
  assert.deepEqual(opened, ["https://example.com/login"]);
  assert.deepEqual(toasts, []);
  // Native without the plugin: honest failure, not a silent dead button.
  toasts = await run({
    Capacitor: { isNativePlatform: () => true, Plugins: {} },
    open: () => { throw new Error("window.open is dead in the WebView"); }
  });
  assert.equal(toasts.length, 1);
  assert.match(toasts[0][0], /Could not open the website/);
  assert.equal(toasts[0][1], true);
  // Desktop bridge still wins; plain browser still uses window.open.
  const external = [];
  toasts = await run({ SecureForgeDesktop: { openExternal: u => external.push(u) } });
  assert.deepEqual(external, ["https://example.com/login"]);
  assert.deepEqual(toasts, []);
  const browserOpened = [];
  toasts = await run({ open: (u, t) => { browserOpened.push([u, t]); return {}; } });
  assert.deepEqual(browserOpened, [["https://example.com/login", "_blank"]]);
  // The plugin must actually ship in the Android build.
  const pkg = JSON.parse(read("package.json"));
  assert.match(pkg.dependencies["@capacitor/browser"], /^\^7\./,
    "@capacitor/browser must be a dependency so cap sync installs it");
});

test("F8: passphrase word list really has 128 unique words (7 bits each)", () => {
  assert.equal(Core.WORDS.length, 128);
  assert.equal(new Set(Core.WORDS).size, 128, "no duplicate words diluting entropy");
  assert.equal(Math.log2(Core.WORDS.length), 7);
  for (let i = 0; i < 50; i++) {
    const phrase = Core.generatePassphrase(5, "-", false, false);
    const words = phrase.split("-");
    assert.equal(words.length, 5);
    for (const w of words) assert.ok(Core.WORDS.includes(w), w + " from the list");
    // 5 words x 7 bits = 35; the meter must not credit more than that
    // (plus its small constant), and must credit close to it.
    const bits = Core.entropyBits(phrase);
    assert.ok(bits <= 37 && bits >= 30, "5-word phrase credited " + bits + " bits");
  }
});

test("draft: locking with unsaved editor changes says the draft was discarded", () => {
  const app = read("app.js");
  const start = app.indexOf("function lockApp(");
  const end = app.indexOf("function startTicker()", start);
  const run = dirty => {
    const toasts = [];
    const sandbox = {
      session: { vault: {} }, sheetState: { kind: "editor", dirty },
      gen: { value: "x" }, totpCache: new Map(),
      clearClipboardNow() {}, clearClipboardTimer() {}, clipboardValue: "s",
      stopTicker() {}, closeModal() {}, renderLock() {},
      toast: m => toasts.push(m),
      $: () => ({ replaceChildren() {} }),
      $$: () => []
    };
    vm.createContext(sandbox);
    vm.runInContext(app.slice(start, end) + "\n;this.__lockApp = lockApp;", sandbox);
    sandbox.__lockApp("Vault auto-locked after inactivity.");
    return { toasts, session: sandbox.session, sheetState: sandbox.sheetState };
  };
  const dirty = run(true);
  assert.equal(dirty.session, null, "vault still locks for security");
  assert.match(dirty.toasts[0], /auto-locked/);
  assert.match(dirty.toasts[0], /Unsaved editor changes were discarded/,
    "draft loss is announced, never silent");
  const clean = run(false);
  assert.doesNotMatch(clean.toasts[0], /discarded/,
    "no false discard claim when nothing was unsaved");
});

test("undo snapshot is taken inside the queue, after queued saves land", async () => {
  const app = read("app.js");
  const start = app.indexOf("function cloneVault(");
  const end = app.indexOf("async function undoLastRestore(", start);
  const store = new Map();
  const localStorage = {
    getItem: k => store.has(k) ? store.get(k) : null,
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: k => store.delete(k)
  };
  // Envelope identity is its marker; encrypt is slow so a queued save is
  // still in flight when the import save (with snapshot) is requested.
  let releaseEncrypt;
  const gate = new Promise(r => { releaseEncrypt = r; });
  const stubCore = {
    LIMITS: Core.LIMITS,
    validateEnvelope: env => env,
    normalizeVault: v => v,
    encryptVault: async next => {
      await gate;
      return { envelope: { marker: next.marker } };
    }
  };
  const sandbox = {
    Core: stubCore, localStorage, console,
    STORE_KEY: "vault", UNDO_KEY: "undo",
    envelope: { marker: "v1" },
    session: { vault: { marker: "v1", items: [] }, key: {}, salt: "s", iterations: 1 },
    totpCache: new Map(), toast() {}
  };
  store.set("vault", JSON.stringify({ marker: "v1" }));
  vm.createContext(sandbox);
  vm.runInContext(app.slice(start, end) +
    "\n;this.__saveVault = saveVault; this.__enqueue = enqueueVaultOp;" +
    "\n;this.__getEnvelope = () => envelope;", sandbox);
  // Save A (queued, encrypt gated), then import save B with snapshot.
  const saveA = sandbox.__saveVault(c => { c.marker = "v2"; return c; });
  const saveB = sandbox.__saveVault(c => { c.marker = "v3-imported"; return c; },
    { snapshotLabel: "before plain import" });
  releaseEncrypt();
  await saveA;
  const snapshotOk = await saveB;
  assert.equal(snapshotOk, true);
  assert.equal(sandbox.__getEnvelope().marker, "v3-imported");
  const snap = JSON.parse(store.get("undo"));
  assert.equal(snap.envelope.marker, "v2",
    "snapshot captures the vault after queued save A landed, not stale v1");
  assert.equal(snap.label, "before plain import");
});
