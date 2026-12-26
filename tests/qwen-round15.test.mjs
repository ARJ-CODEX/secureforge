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
const tick = () => new Promise(r => setTimeout(r, 5));

// Run the real unlock submit handler with a stubbed storage/crypto edge.
async function runUnlock({ storedDuringDecrypt, storedDuringUpgrade, iterations }) {
  const app = read("app.js");
  const rawStart = app.indexOf("function loadEnvelopeRaw()");
  const rawEnd = app.indexOf("function assertStoredEnvelopeIs(", rawStart);
  const handlerStart = app.indexOf('form.addEventListener("submit", async e => {\n      e.preventDefault(); err.replaceChildren();\n      if (!pw.value)');
  const handlerEnd = app.indexOf("\n    body.appendChild(form);", handlerStart);
  assert.ok(rawStart > 0 && rawEnd > rawStart && handlerStart > 0 && handlerEnd > handlerStart);
  const startEnv = { marker: "start", kdf: { iterations } };
  const otherEnv = { marker: "other-tab", kdf: { iterations } };
  const upgradedEnv = { marker: "upgraded", kdf: { iterations: Core.KDF_ITERATIONS } };
  const store = new Map([["secureforge.vault.v1", JSON.stringify(startEnv)]]);
  const calls = { enterApp: 0, renderLock: 0, toasts: [], persisted: [], encryptOpts: [] };
  let submit = null;
  const sandbox = {
    Core: {
      KDF_ITERATIONS: Core.KDF_ITERATIONS,
      validateEnvelope: env => env,
      decryptVault: async () => {
        if (storedDuringDecrypt) store.set("secureforge.vault.v1", JSON.stringify(otherEnv));
        return { vault: { items: [] }, key: "legacy-key", salt: "legacy-salt", iterations };
      },
      encryptVault: async (vault, password, opts) => {
        calls.encryptOpts.push(opts);
        if (storedDuringUpgrade) store.set("secureforge.vault.v1", JSON.stringify(otherEnv));
        return { envelope: upgradedEnv, key: "upgraded-key", salt: "fresh-salt",
          iterations: opts.iterations };
      }
    },
    STORE_KEY: "secureforge.vault.v1",
    localStorage: { getItem: k => store.has(k) ? store.get(k) : null },
    envelope: null, session: null,
    loadEnvelope: () => { sandbox.envelope = startEnv; return { status: "ok" }; },
    persistEnvelope: env => { calls.persisted.push(env);
      store.set("secureforge.vault.v1", JSON.stringify(env)); },
    enterApp: () => { calls.enterApp++; },
    renderLock: () => { calls.renderLock++; },
    toast: (m, e) => calls.toasts.push([m, !!e]),
    h: () => ({}),
    form: { addEventListener: (ev, fn) => { if (ev === "submit") submit = fn; } },
    pw: { value: "correct horse battery staple 42", select() {} },
    err: { replaceChildren() {}, appendChild() {} },
    btn: {}
  };
  vm.createContext(sandbox);
  vm.runInContext(app.slice(rawStart, rawEnd) + app.slice(handlerStart, handlerEnd), sandbox);
  await submit({ preventDefault() {} });
  return { sandbox, calls, store, startEnv, upgradedEnv };
}

test("stale unlock: vault replaced during decrypt is refused, never entered", async () => {
  const { sandbox, calls } = await runUnlock(
    { storedDuringDecrypt: true, iterations: Core.KDF_ITERATIONS });
  assert.equal(calls.enterApp, 0, "stale vault must not be entered");
  assert.equal(sandbox.session, null);
  assert.equal(calls.renderLock, 1, "lock screen reloads for the current vault");
  assert.match(calls.toasts[0][0], /changed in another tab while unlocking/);
  assert.equal(calls.toasts[0][1], true);
});

test("legacy KDF: unlock upgrades iterations and persists the upgraded envelope", async () => {
  const { sandbox, calls, store, upgradedEnv } = await runUnlock({ iterations: 100000 });
  assert.equal(calls.enterApp, 1);
  assert.equal(JSON.stringify(calls.encryptOpts),
    JSON.stringify([{ iterations: Core.KDF_ITERATIONS }]),
    "re-derived at the current default while the password exists");
  assert.deepEqual(calls.persisted, [upgradedEnv]);
  assert.equal(store.get("secureforge.vault.v1"), JSON.stringify(upgradedEnv));
  assert.equal(sandbox.session.iterations, Core.KDF_ITERATIONS);
  assert.equal(sandbox.envelope, upgradedEnv);
});

test("legacy KDF: vault replaced during the upgrade derive is refused too", async () => {
  const { sandbox, calls } = await runUnlock(
    { storedDuringUpgrade: true, iterations: 100000 });
  assert.equal(calls.enterApp, 0);
  assert.equal(sandbox.session, null);
  assert.deepEqual(calls.persisted, [], "upgraded envelope never overwrites the other tab");
  assert.match(calls.toasts[0][0], /changed in another tab while unlocking/);
});

test("legacy KDF envelope format: upgraded envelope still decrypts with the password", async () => {
  const vault = Core.emptyVault();
  vault.items.push(Core.normalizeItem(
    { title: "Mail", type: "login", username: "u", password: "p" }, new Set()));
  const legacy = await Core.encryptVault(vault, "correct horse battery staple 42",
    { iterations: 100000 });
  assert.equal(legacy.envelope.kdf.iterations, 100000);
  const opened = await Core.decryptVault(legacy.envelope, "correct horse battery staple 42");
  const upgraded = await Core.encryptVault(opened.vault, "correct horse battery staple 42",
    { iterations: Core.KDF_ITERATIONS });
  assert.equal(upgraded.envelope.kdf.iterations, 600000);
  const reopened = await Core.decryptVault(upgraded.envelope, "correct horse battery staple 42");
  assert.equal(reopened.iterations, 600000);
  assert.equal(reopened.vault.items[0].title, "Mail");
  await assert.rejects(
    Core.decryptVault(upgraded.envelope, "wrong password entirely"),
    /Wrong master password/);
});

test("import: unreadable TOTP secrets are counted and reported, items kept", () => {
  const json = JSON.stringify({ items: [
    { title: "Bad secret login", type: "login", username: "u", password: "p",
      totpSecret: "not!base32" },
    { name: "Bad link login", login: { username: "u2", password: "p2",
      totp: "otpauth://totp/X?secret=not!base32" } },
    { title: "Good code", type: "totp", totpSecret: "JBSWY3DPEHPK3PXP" },
    { title: "Bad code only", type: "totp", totpSecret: "not!base32" }
  ]});
  const report = Core.parsePlainImportReport(json);
  assert.equal(report.items.length, 3, "logins and the good code import");
  assert.equal(report.droppedTotpSecrets, 2,
    "invalid Base32 secret and unreadable otpauth link both counted");
  assert.equal(report.skippedInvalid, 1, "TOTP-only bad secret is an invalid row");
  assert.equal(report.items[0].totpSecret, "", "login kept without its code");
  const csv = "title,username,password,totp\nMail,u,p,not!base32\n";
  assert.equal(Core.parsePlainImportReport(csv).droppedTotpSecrets, 1);
  const app = read("app.js");
  assert.match(app, /unreadable two-factor secret/, "preview warns before import");
  assert.match(app, /unreadable two-factor secret\(s\) dropped/, "result toast reports it");
});

test("lock-screen undo confirms with a toast; unlocked undo toasts once", async () => {
  const app = read("app.js");
  const start = app.indexOf("async function undoLastRestore()");
  const end = app.indexOf("function previewText(", start);
  assert.ok(start > 0 && end > start);
  const run = async unlocked => {
    const toasts = [];
    const sandbox = {
      session: unlocked ? { vault: {} } : null,
      envelope: { marker: "current" },
      loadUndoSnapshot: () => ({ label: "before import", savedAt: null,
        envelope: { marker: "previous" } }),
      confirmModal: async () => true,
      enqueueVaultOp: async fn => fn(),
      storedEnvelopeIs: () => true,
      persistEnvelope() {}, clearUndoSnapshot() {},
      // Real lockApp early-returns with no session, toast included.
      lockApp: reason => { if (sandbox.session) toasts.push(reason); },
      renderLock() {},
      toast: m => toasts.push(m)
    };
    vm.createContext(sandbox);
    vm.runInContext(app.slice(start, end) + "\n;this.__undo = undoLastRestore;", sandbox);
    await sandbox.__undo();
    return { toasts, envelope: sandbox.envelope };
  };
  const locked = await run(false);
  assert.deepEqual(locked.toasts,
    ["Previous vault restored. Unlock with its master password."],
    "lock-screen undo is confirmed, not a silent no-op");
  assert.equal(locked.envelope.marker, "previous");
  const unlocked = await run(true);
  assert.equal(unlocked.toasts.length, 1, "no duplicate toast when lockApp already said it");
});

test("Back: one press after UI-closing a sheet reaches the previous view", async () => {
  const app = read("app.js");
  const sheetStart = app.indexOf("function openSheet(");
  const sheetEnd = app.indexOf("function sheetHead(", sheetStart);
  const popStart = app.indexOf('window.addEventListener("popstate"');
  const popEnd = app.indexOf('document.addEventListener("keydown"', popStart);
  const stack = [{ sfView: "vault" }, { sfView: "settings" }];
  let popHandler = null;
  const shown = [];
  const history = {
    pushState: s => stack.push(s),
    replaceState: s => { stack[stack.length - 1] = s; },
    back: () => { stack.pop(); const e = { state: stack[stack.length - 1] };
      queueMicrotask(() => popHandler(e)); }
  };
  const sandbox = {
    history, view: "settings", session: { vault: { items: [] } },
    modalResolve: null, sheetState: null, deadSheetEntry: false,
    window: { addEventListener: (ev, fn) => { if (ev === "popstate") popHandler = fn; } },
    h: () => ({ addEventListener() {} }),
    $: () => ({ replaceChildren() {} }),
    confirmModal: async () => true,
    closeModal() {}, renderVault() {},
    showView: name => shown.push(name),
    updateTotpDisplays() {}
  };
  vm.createContext(sandbox);
  vm.runInContext(app.slice(sheetStart, sheetEnd) + app.slice(popStart, popEnd) +
    "\n;this.__api = { openSheet, requestCloseSheet };", sandbox);
  sandbox.__api.openSheet({ querySelector: () => null },
    { kind: "detail", itemId: "1", dirty: false });
  assert.equal(stack.length, 3);
  await sandbox.__api.requestCloseSheet(); // close from the UI
  history.back(); await tick(); await tick(); // a single Back press
  assert.deepEqual(stack, [{ sfView: "vault" }],
    "dead sheet entry and settings entry both left in one press");
  assert.deepEqual(shown, ["vault"], "previous view shown, press not consumed");
});

test("popup: noopener window.open returning null is not a false failure", async () => {
  const app = read("app.js");
  const start = app.indexOf("function isNative()");
  const end = app.indexOf("function stamp()", start);
  const toasts = [], opened = [];
  const sandbox = {
    sharingFile: false, markActivity() {},
    toast: (m, e) => toasts.push([m, !!e]),
    h: () => { throw new Error("no DOM here"); },
    Blob, URL, setTimeout: () => 1,
    document: { body: { appendChild() {} } },
    // Spec behavior with noopener: null even when the page opened.
    window: { open: (u, t, f) => { opened.push([u, t, f]); return null; } }
  };
  vm.createContext(sandbox);
  vm.runInContext(app.slice(start, end) + "\n;this.__openWebsite = openWebsite;", sandbox);
  await sandbox.__openWebsite("https://example.com/login");
  assert.deepEqual(opened, [["https://example.com/login", "_blank", "noopener,noreferrer"]]);
  assert.deepEqual(toasts, [], "no invented popup-blocked failure");
  assert.doesNotMatch(app.slice(start, end),
    /window\.open\([^)]*\);\s*if \(opened/,
    "dead popup detection removed (desktop bridge refusal check stays)");
});

test("TOTP: a code computed across a lock is never cached or rendered", async () => {
  const app = read("app.js");
  const start = app.indexOf("async function updateTotpDisplays()");
  const end = app.indexOf("// ---------- Sheet", start);
  const run = async lockDuring => {
    const el = { dataset: { totpId: "a" }, textContent: "••• •••" };
    const sandbox = {
      session: { vault: { items: [
        { id: "a", totpSecret: "JBSWY3DPEHPK3PXP", period: 30 }] } },
      $$: sel => sel === "[data-totp-id]" ? [el] : [],
      totpCache: new Map(),
      Core: { totpCode: async () => {
        if (lockDuring) { sandbox.session = null; sandbox.totpCache.clear(); }
        return { code: "123456", counter: 7 };
      } },
      Date: { now: () => 1700000010000 }
    };
    vm.createContext(sandbox);
    vm.runInContext(app.slice(start, end) + "\n;this.__update = updateTotpDisplays;", sandbox);
    await sandbox.__update();
    return { el, cache: sandbox.totpCache };
  };
  const locked = await run(true);
  assert.equal(locked.cache.size, 0, "nothing cached behind the lock screen");
  assert.equal(locked.el.textContent, "••• •••", "nothing rendered after lock");
  const normal = await run(false);
  assert.equal(normal.cache.get("a").grouped, "123 456");
  assert.equal(normal.el.textContent, "123 456");
});

test("busy: vault queue tracks in-flight operations for the Back warning", async () => {
  const app = read("app.js");
  const start = app.indexOf("let saveQueue = Promise.resolve();");
  const end = app.indexOf("// candidate may be a mutator", start);
  assert.ok(start > 0 && end > start);
  const sandbox = {};
  vm.createContext(sandbox);
  vm.runInContext(app.slice(start, end) +
    "\n;this.__api = { enqueueVaultOp, inFlight: () => vaultOpsInFlight };", sandbox);
  let release;
  const gate = new Promise(r => { release = r; });
  const first = sandbox.__api.enqueueVaultOp(() => gate);
  const second = sandbox.__api.enqueueVaultOp(async () => "done");
  await tick();
  assert.equal(sandbox.__api.inFlight(), 2, "running and queued ops both count");
  release("first");
  assert.equal(await first, "first");
  assert.equal(await second, "done");
  assert.equal(sandbox.__api.inFlight(), 0, "counter drains, never leaks");
  await assert.rejects(sandbox.__api.enqueueVaultOp(async () => { throw new Error("x"); }));
  assert.equal(sandbox.__api.inFlight(), 0, "failed op also releases the counter");
  assert.match(app, /vaultOpsInFlight > 0 \|\| pickingFile \|\| sharingFile/,
    "root Stay/Exit warning consults busy state");
  for (const f of ["GUIDE.md", "guide.js"])
    assert.doesNotMatch(read(f), /or an operation is running, Back first asks/,
      f + " no longer claims internal Back asks about running operations");
});

test("download docs name only the Android APK; Windows is asset-list conditional", () => {
  for (const f of ["README.md", "GUIDE.md", "guide.js"]) {
    const text = read(f);
    assert.match(text, /names only that Android APK/, f);
    assert.match(text, /only when a Windows file is actually listed/, f);
    assert.match(text, /SecureForge-1\.0\.5-android\.apk/, f + " keeps the real asset name");
  }
});

test("lessons: shipped Android shell is Capacitor, not the obsolete manual shell", () => {
  const lessons = read("docs/LESSONS_LEARNED.md");
  assert.doesNotMatch(lessons, /shipped Android shell is the manual WebView shell/);
  assert.match(lessons, /shipped Android shell is Capacitor/);
  assert.match(lessons, /backButton/);
});

test("npm test is cross-platform; package is private; CI checksums Windows", () => {
  const pkg = JSON.parse(read("package.json"));
  assert.equal(pkg.private, true, "proprietary package cannot be npm-published");
  assert.equal(pkg.scripts.test, "node scripts/run-tests.mjs");
  assert.doesNotMatch(pkg.scripts.test, /\*/, "no shell glob for cmd.exe to miss");
  const runner = read("scripts/run-tests.mjs");
  assert.match(runner, /\.test\.mjs/, "runner discovers test files itself");
  assert.match(runner, /spawnSync\(process\.execPath/, "runner uses this Node");
  const win = read(".github/workflows/windows.yml");
  assert.match(win, /Get-FileHash .*SHA256/, "Windows artifacts are checksummed");
  assert.match(win, /dist\\SHA256SUMS/, "SHA256SUMS uploaded with the executables");
  const android = read(".github/workflows/android.yml");
  assert.match(android, /debug-test-build/);
  assert.doesNotMatch(android, /unsigned/,
    "debug APK is debug-key signed and must not be called unsigned");
});

test("otpauth: digits/period must be wholly numeric", () => {
  const good = Core.parseOtpauth(
    "otpauth://totp/Issuer:acct?secret=JBSWY3DPEHPK3PXP&issuer=Issuer&digits=7&period=60");
  assert.equal(good.digits, 7);
  assert.equal(good.period, 60);
  for (const bad of ["digits=6abc", "digits=6.0", "period=30x", "period=30.5",
                     "digits=-6", "period=+30x"]) {
    assert.throws(() => Core.parseOtpauth(
      "otpauth://totp/X?secret=JBSWY3DPEHPK3PXP&" + bad),
      /unsupported/, bad + " refused, not parseInt-truncated");
  }
});
