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
const SECRET = "JBSWY3DPEHPK3PXP";

test("import: TOTP parameter aliases normalize instead of silently defaulting", () => {
  const csv = "title,type,totpsecret,digits,period,algorithm\n" +
    "A,totp," + SECRET + ",8,60,SHA256\n" +
    "B,totp," + SECRET + ",7,45,sha_512\n" +
    "C,login," + SECRET + ",6,30,SHA-1\n";
  const report = Core.parsePlainImportReport(csv);
  assert.equal(report.skippedInvalid, 0);
  assert.deepEqual(report.items.map(i => [i.digits, i.period, i.algorithm]),
    [[8, 60, "SHA-256"], [7, 45, "SHA-512"], [6, 30, "SHA-1"]]);
  const json = JSON.stringify({ items: [
    { title: "J", type: "totp", totpSecret: SECRET, digits: "8", period: "60", algorithm: "sha256" },
    { title: "K", type: "totp", totpSecret: SECRET }
  ]});
  const r2 = Core.parsePlainImportReport(json);
  assert.deepEqual(r2.items.map(i => [i.digits, i.period, i.algorithm]),
    [[8, 60, "SHA-256"], [6, 30, "SHA-1"]],
    "string numbers coerce; absent parameters keep defaults");
  // Own CSV export still round-trips exactly.
  const back = Core.parsePlainImport(Core.toCsv(report.items));
  assert.deepEqual(back.map(i => [i.digits, i.period, i.algorithm]),
    report.items.map(i => [i.digits, i.period, i.algorithm]));
});

test("import: unsupported TOTP parameters are counted invalid, never wrong codes", () => {
  const csv = "title,type,username,password,totpsecret,digits,period,algorithm\n" +
    "Good,totp,,," + SECRET + ",8,60,SHA256\n" +
    "BadAlgo,totp,,," + SECRET + ",6,30,MD5\n" +
    "BadDigits,totp,,," + SECRET + ",9,30,SHA-1\n" +
    "BadPeriod,totp,,," + SECRET + ",6,5,SHA-1\n" +
    "Garbage,totp,,," + SECRET + ",8abc,60x,SHA-256\n" +
    "LoginBad,login,u,p," + SECRET + ",6,999,SHA-1\n" +
    "NoSecret,login,u,p,,9,999,MD5\n";
  const report = Core.parsePlainImportReport(csv);
  assert.deepEqual(report.items.map(i => i.title), ["Good", "NoSecret"],
    "only the valid code and the secret-less login import");
  assert.equal(report.skippedInvalid, 5, "every bad-parameter row is reported");
  assert.equal(report.items[0].algorithm, "SHA-256");
  assert.deepEqual([report.items[1].digits, report.items[1].period, report.items[1].algorithm],
    [6, 30, "SHA-1"], "unused parameters on a secret-less item keep defaults");
  const json = JSON.stringify({ items: [
    { title: "Frac", type: "totp", totpSecret: SECRET, digits: 6.5 },
    { title: "Bool", type: "totp", totpSecret: SECRET, algorithm: 256 },
    { title: "Ok", type: "totp", totpSecret: SECRET, digits: null, period: "", algorithm: null }
  ]});
  const r2 = Core.parsePlainImportReport(json);
  assert.deepEqual(r2.items.map(i => i.title), ["Ok"]);
  assert.equal(r2.skippedInvalid, 2);
});

test("failed commit restores the previous undo snapshot byte-for-byte", async () => {
  const app = read("app.js");
  const start = app.indexOf("function cloneVault(");
  const end = app.indexOf("async function undoLastRestore(", start);
  const priorUndo = JSON.stringify({ label: "earlier", savedAt: 1, envelope: { marker: "v0" } });
  const run = async failPersist => {
    const store = new Map([["vault", JSON.stringify({ marker: "v1" })], ["undo", priorUndo]]);
    const toasts = [];
    const localStorage = {
      getItem: k => store.has(k) ? store.get(k) : null,
      setItem: (k, v) => {
        if (failPersist && k === "vault") throw new Error("quota");
        store.set(k, String(v));
      },
      removeItem: k => store.delete(k)
    };
    const sandbox = {
      Core: { LIMITS: Core.LIMITS, validateEnvelope: e => e, normalizeVault: v => v,
        encryptVault: async next => ({ envelope: { marker: next.marker } }) },
      localStorage, console, STORE_KEY: "vault", UNDO_KEY: "undo",
      envelope: { marker: "v1" },
      session: { vault: { marker: "v1", items: [] }, key: {}, salt: "s", iterations: 1 },
      totpCache: new Map(), toast: m => toasts.push(m)
    };
    vm.createContext(sandbox);
    vm.runInContext(app.slice(start, end) +
      "\n;this.__saveVault = saveVault; this.__getEnvelope = () => envelope;", sandbox);
    let error = null, snapshotOk = null;
    try {
      snapshotOk = await sandbox.__saveVault(c => { c.marker = "v2"; return c; },
        { snapshotLabel: "before plain import" });
    } catch (e) { error = e; }
    return { store, toasts, error, snapshotOk, marker: sandbox.__getEnvelope().marker };
  };
  const failed = await run(true);
  assert.equal(failed.error && failed.error.message, "storage");
  assert.equal(failed.marker, "v1", "live envelope unchanged");
  assert.equal(failed.store.get("undo"), priorUndo,
    "previous undo snapshot restored exactly, new one not left behind");
  assert.equal(failed.toasts.length, 1);
  assert.match(failed.toasts[0], /storage is full or unavailable/);
  assert.notEqual(failed.toasts[0], "storage", "sentinel never shown raw");
  const ok = await run(false);
  assert.equal(ok.error, null);
  assert.equal(ok.snapshotOk, true);
  assert.equal(JSON.parse(ok.store.get("undo")).envelope.marker, "v1",
    "successful commit keeps its fresh snapshot");
});

test("storage sentinel is never leaked to a toast or form error", () => {
  const app = read("app.js");
  // Every catch that surfaces e.message must skip persistEnvelope's
  // "storage" sentinel (it already showed the plain toast), except the
  // otpauth parse error, which can never be that sentinel.
  const surfaces = [...app.matchAll(/catch \((?:e|ex)\) \{[^\n]*(?:toast|fail)\((?:e|ex)\.message/g)];
  assert.ok(surfaces.length >= 5);
  for (const m of surfaces) {
    const line = m[0];
    if (line.includes('!== "storage"')) continue;
    const before = app.slice(Math.max(0, m.index - 700), m.index);
    assert.match(before, /parseOtpauth/, "unguarded surface is only the otpauth parse: " + line);
  }
});

test("new vault creation clears any stale undo snapshot", () => {
  const app = read("app.js");
  const create = app.indexOf("persistEnvelope(result.envelope); // commit only after the write succeeds");
  assert.ok(create > 0);
  assert.match(app.slice(create, create + 400), /clearUndoSnapshot\(\);[\s\S]*session = \{ vault: fresh/,
    "stale snapshot cleared once the new vault is committed");
  assert.match(app, /if \(!hadVault\) clearUndoSnapshot\(\);/,
    "lock-screen restore onto an empty device clears it too");
});
