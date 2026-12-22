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
const read = f => fs.readFileSync(new URL("../" + f, import.meta.url), "utf8");

// Execute the real queue/save code extracted from app.js (not a regex):
// stubs only for session/crypto/persistence around it.
function loadQueue() {
  const app = read("app.js");
  const start = app.indexOf("let saveQueue");
  const end = app.indexOf("// Keep the previous ciphertext");
  assert.ok(start > 0 && end > start, "queue block found");
  const persisted = [];
  const sandbox = {
    session: { vault: { items: [], settings: {} }, key: "k", salt: "s", iterations: 1 },
    envelope: null,
    totpCache: new Map(),
    assertStoredEnvelopeIs: () => {}, // round-5 stale-tab guard, covered in qwen-round5
    cloneVault: v => JSON.parse(JSON.stringify(v)),
    persistEnvelope: env => { persisted.push(env); return JSON.stringify(env); },
    Core: {
      encryptVault: async vault => {
        await new Promise(r => setTimeout(r, 5)); // force interleaving
        return { envelope: { vault: JSON.parse(JSON.stringify(vault)) } };
      },
      normalizeVault: v => JSON.parse(JSON.stringify(v))
    }
  };
  vm.createContext(sandbox);
  vm.runInContext(app.slice(start, end) +
    "\n;this.__api = { enqueueVaultOp, saveVault, getSession: () => session };", sandbox);
  return { ...sandbox.__api, persisted, sandbox };
}

test("C1: enqueueVaultOp serializes (no self-recursion) and recovers after error", async () => {
  const { enqueueVaultOp } = loadQueue();
  const order = [];
  const slow = enqueueVaultOp(async () => {
    await new Promise(r => setTimeout(r, 20)); order.push("slow");
  });
  const fast = enqueueVaultOp(async () => { order.push("fast"); });
  await Promise.all([slow, fast]);
  assert.deepEqual(order, ["slow", "fast"], "second op waits for the first");
  await assert.rejects(enqueueVaultOp(async () => { throw new Error("boom"); }), /boom/);
  let ran = false;
  await enqueueVaultOp(async () => { ran = true; });
  assert.equal(ran, true, "queue keeps working after a failed op");
});

test("H3: two rapid mutator saves both land (no lost update)", async () => {
  const { saveVault, getSession } = loadQueue();
  const a = saveVault(c => { c.items.push({ id: "a", title: "A" }); return c; });
  const b = saveVault(c => { c.items.push({ id: "b", title: "B" }); return c; });
  await Promise.all([a, b]);
  assert.deepEqual(getSession().vault.items.map(i => i.id), ["a", "b"],
    "first change is not dropped by the second stale clone");
});

test("H14: genuine apostrophe passwords round-trip CSV exactly", () => {
  for (const pw of ["'@Home2024", "'=secret", "'+plus", "'-minus", "' =spaced", "@plain", "=formula", "''@double"]) {
    const items = [Core.normalizeItem({ title: "T", type: "login", username: "u", password: pw })];
    const back = Core.parsePlainImport(Core.toCsv(items));
    assert.equal(back[0].password, pw, "round-trip keeps " + JSON.stringify(pw));
    const back2 = Core.parsePlainImport(Core.toCsv(back));
    assert.equal(back2[0].password, pw, "second round-trip stable for " + JSON.stringify(pw));
  }
});

test("C2: patch-android works on stock Capacitor MainActivity (no onCreate), Java + Kotlin", () => {
  const script = fileURLToPath(new URL("../scripts/patch-android.mjs", import.meta.url));
  for (const [file, body] of [
    ["MainActivity.java",
     "package com.arj.secureforge;\n\nimport com.getcapacitor.BridgeActivity;\n\npublic class MainActivity extends BridgeActivity {}\n"],
    ["MainActivity.kt",
     "package com.arj.secureforge\n\nimport com.getcapacitor.BridgeActivity\n\nclass MainActivity : BridgeActivity()\n"]
  ]) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sf-stock-"));
    const main = path.join(tmp, "app", "src", "main");
    fs.mkdirSync(path.join(main, "java", "com", "arj", "secureforge"), { recursive: true });
    fs.writeFileSync(path.join(main, "AndroidManifest.xml"),
      '<manifest><uses-permission android:name="android.permission.INTERNET" />' +
      '<application android:allowBackup="true"></application></manifest>');
    fs.writeFileSync(path.join(tmp, "app", "build.gradle"),
      'android { defaultConfig { versionCode 1\n versionName "1.0" } }');
    const actPath = path.join(main, "java", "com", "arj", "secureforge", file);
    fs.writeFileSync(actPath, body);
    execFileSync("node", [script, tmp]); // must not exit(1) on stock template
    execFileSync("node", [script, tmp]); // idempotent
    const activity = fs.readFileSync(actPath, "utf8");
    assert.match(activity, /onCreate/, file + ": onCreate inserted");
    assert.match(activity, /super\.onCreate\(savedInstanceState\)/, file);
    assert.equal(activity.match(/FLAG_SECURE/g).length, 2, file + ": FLAG_SECURE set once");
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("C4/H4/H9: editor length refusal, queued Replace, picker hard cap", () => {
  const app = read("app.js");
  assert.doesNotMatch(app, /maxlength/,
    "round-5: paste reaches validation instead of silent truncation");
  assert.match(app, /is too long:[\s\S]*?Nothing was saved; shorten it first/);
  assert.match(app, /choice === "replace"\) \{\s*\/\/ Serialized[\s\S]*?await enqueueVaultOp/,
    "restore Replace runs inside the vault queue");
  assert.match(app, /if \(document\.hidden\) return; \/\/ picker just opened/);
  assert.match(app, /setTimeout\(\(\) => settle\(null\), 5 \* 60 \* 1000\)/,
    "picker cannot suppress auto-lock forever");
  assert.equal(JSON.parse(read("package.json")).version, "1.0.4", "release version");
});

test("Android share passes the file via files:[uri], not url text (behavioral)", async () => {
  const app = read("app.js");
  const start = app.indexOf("function isNative()");
  const end = app.indexOf("function stamp()", start);
  assert.ok(start > 0 && end > start, "download block found");
  const shared = [];
  const window = { Capacitor: { isNativePlatform: () => true, Plugins: {
    Filesystem: { writeFile: async () => ({ uri: "file:///cache/export.json" }) },
    Share: { share: async (arg) => { shared.push(arg); } }
  } } };

  const sandbox = { window, toast: () => {}, h: () => ({}), sharingFile: false, markActivity: () => {},
    document: { body: { appendChild() {} } }, Blob, URL, setTimeout };
  vm.createContext(sandbox);
  vm.runInContext(app.slice(start, end) + "\n;this.__download = download;", sandbox);
  assert.equal(await sandbox.__download("export.json", "{}", "application/json"), true);
  assert.equal(shared.length, 1);
  assert.deepEqual([...shared[0].files], ["file:///cache/export.json"]);
  assert.equal("url" in shared[0], false, "url would share the cache path as text");
  assert.doesNotMatch(read("www/app.js"), /Share\.share\(\{[^}]*url: written\.uri/,
    "staged www copy carries the same fix");
});
