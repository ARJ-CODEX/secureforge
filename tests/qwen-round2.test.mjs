import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
const require = createRequire(import.meta.url);
const Core = require("../core.js");
const read = f => fs.readFileSync(new URL("../" + f, import.meta.url), "utf8");

test("M2: CSV formula-guard apostrophe does not accumulate on round-trip", () => {
  const items = [Core.normalizeItem({ title: "=SUM(A1:A2)", type: "login",
    username: " @handle", password: "+secret", notes: "'quoted note" })];
  const csv1 = Core.toCsv(items);
  assert.match(csv1, /'=SUM/);
  const back1 = Core.parsePlainImport(csv1);
  assert.equal(back1[0].title, "=SUM(A1:A2)");
  assert.equal(back1[0].username, " @handle");
  assert.equal(back1[0].password, "+secret");
  assert.equal(back1[0].notes, "'quoted note", "genuine apostrophe kept");
  const back2 = Core.parsePlainImport(Core.toCsv(back1));
  assert.equal(back2[0].title, "=SUM(A1:A2)", "second round-trip adds no apostrophe");
  assert.equal(Core.csvUnescape("'=x"), "=x");
  assert.equal(Core.csvUnescape("'hello"), "'hello");
});

test("M4: invalid Base32 never enters the vault; login keeps credentials", () => {
  assert.equal(Core.normalizeItem({ title: "Bad", type: "totp", totpSecret: "NOT!BASE32" }), null);
  const login = Core.normalizeItem({ title: "Mail", type: "login", username: "u",
    password: "p", totpSecret: "0189" });
  assert.equal(login.username, "u");
  assert.equal(login.totpSecret, "", "unreadable code dropped, login kept");
  const imported = Core.parsePlainImport(JSON.stringify({ items: [
    { title: "Good", type: "totp", totpSecret: "JBSWY3DPEHPK3PXP" },
    { title: "Bad", type: "totp", totpSecret: "!!!" }] }));
  assert.equal(imported.length, 1);
  assert.equal(imported[0].title, "Good");
  const app = read("app.js");
  assert.match(app, /catch \{ toast\("This item's secret key is not valid Base32/,
    "copy-code failure is reported, not an unhandled rejection");
});

test("C1/C3/M1/M3/M5/M6: native export, queued password change, honest restore, period, selector, picker", () => {
  const app = read("app.js");
  assert.match(app, /plugins\.Filesystem\.writeFile/);
  assert.match(app, /plugins\.Share\.share/);
  assert.match(app, /if \(!backedUp\) return; \/\/ never replace without the promised backup/);
  assert.match(app, /await enqueueVaultOp\(async \(\) => \{[\s\S]*?decryptVault\(startEnvelope, curPw\.value\)/,
    "master-password change runs inside the save queue");
  assert.match(app, /corruptCurrent[\s\S]*?no undo snapshot can be kept/);
  assert.match(app, /periodValues[\s\S]*?draft\.period/, "non-30/60 period preserved in editor");
  assert.match(app, /ensurePeriodOption\(parsed\.period\)/);
  assert.ok(!app.includes("'[data-totp-bar=\"' + item.id"), "no selector built from item.id");
  // Round-13: bars are grouped by dataset id and every match is updated
  // (grid + detail sheet), still never via a selector built from item.id.
  assert.match(app, /barsById\.get\(bar\.dataset\.totpBar\)/);
  assert.match(app, /for \(const bar of barsById\.get\(item\.id\) \|\| \[\]\)/);
  assert.match(app, /addEventListener\("focus", onReturn\)/, "picker cancel fallback on focus return");
  assert.match(app, /!isNative\(\) && "serviceWorker" in navigator/,
    "service worker never registers in the Android shell");
  const pkg = JSON.parse(read("package.json"));
  assert.ok(pkg.dependencies["@capacitor/filesystem"]);
  assert.ok(pkg.dependencies["@capacitor/share"]);
  assert.equal(pkg.version, "1.0.5", "release version");
});

test("C2/M11: workflow release-signs nothing, checksums test APK, patches Android; SW cache bumped", () => {
  const wf = read(".github/workflows/android.yml");
  assert.match(wf, /patch-android\.mjs/);
  assert.match(wf, /sha256sum .* > SHA256SUMS/);
  assert.match(wf, /debug-test-build/);
  assert.doesNotMatch(wf, /unsigned/, "debug APK is debug-key signed, never called unsigned");
  assert.match(wf, /never release-signs/);
  assert.match(read("sw.js"), /secureforge-v16/);
  assert.match(read("README.md"), /FLAG_SECURE/);
  assert.match(read("README.md"), /allowBackup=false/);
  assert.ok(!read("README.md").includes("does not set Android screenshot"));
});

test("M11: patch-android sets allowBackup=false, FLAG_SECURE, no INTERNET, version", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sf-android-"));
  const main = path.join(tmp, "app", "src", "main");
  fs.mkdirSync(path.join(main, "java", "com", "arj", "secureforge"), { recursive: true });
  fs.writeFileSync(path.join(main, "AndroidManifest.xml"),
    '<manifest><uses-permission android:name="android.permission.INTERNET" />' +
    '<application android:allowBackup="true" android:usesCleartextTraffic="true"></application></manifest>');
  fs.writeFileSync(path.join(tmp, "app", "build.gradle"),
    'android { defaultConfig { versionCode 1\n versionName "1.0" } }');
  fs.writeFileSync(path.join(main, "java", "com", "arj", "secureforge", "MainActivity.java"),
    "package com.arj.secureforge;\nimport com.getcapacitor.BridgeActivity;\n" +
    "public class MainActivity extends BridgeActivity {\n" +
    "  public void onCreate(android.os.Bundle b) {\n    super.onCreate(b);\n  }\n}\n");
  const script = fileURLToPath(new URL("../scripts/patch-android.mjs", import.meta.url));
  execFileSync("node", [script, tmp]);
  execFileSync("node", [script, tmp]); // idempotent
  const manifest = fs.readFileSync(path.join(main, "AndroidManifest.xml"), "utf8");
  assert.ok(!manifest.includes("INTERNET"));
  assert.match(manifest, /allowBackup="false"/);
  assert.match(manifest, /usesCleartextTraffic="false"/);
  const activity = fs.readFileSync(
    path.join(main, "java", "com", "arj", "secureforge", "MainActivity.java"), "utf8");
  assert.equal(activity.match(/FLAG_SECURE/g).length, 2, "set once, idempotent");
  assert.match(fs.readFileSync(path.join(tmp, "app", "build.gradle"), "utf8"),
    /versionCode 10005[\s\S]*versionName "1\.0\.5"/);
  fs.rmSync(tmp, { recursive: true, force: true });
});
