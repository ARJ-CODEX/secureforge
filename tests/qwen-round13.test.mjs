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

test("M1: grid and detail-sheet TOTP bars both count down", async () => {
  const app = read("app.js");
  const start = app.indexOf("async function updateTotpDisplays()");
  const end = app.indexOf("// ---------- Sheet", start);
  assert.ok(start > 0 && end > start);
  // DOM order mirrors index.html: the vault grid (appView) comes before
  // the detail sheet (sheetRoot), so a first-match bar lookup always
  // returned the grid card and froze the sheet bar at full width.
  const code = id => ({ dataset: { totpId: id }, textContent: "••• •••" });
  const bar = id => ({ dataset: { totpBar: id }, style: {} });
  const gridCodeA = code("a"), sheetCodeA = code("a"), codeB = code("b");
  const gridBarA = bar("a"), sheetBarA = bar("a"), barB = bar("b");
  const codes = [gridCodeA, codeB, sheetCodeA];
  const bars = [gridBarA, barB, sheetBarA];
  let nowMs = 1700000010000;
  const sandbox = {
    session: { vault: { items: [
      { id: "a", totpSecret: "JBSWY3DPEHPK3PXP", period: 30 },
      { id: "b", totpSecret: "JBSWY3DPEHPK3PXP", period: 60 }
    ] } },
    $$: sel => sel === "[data-totp-id]" ? codes : bars,
    totpCache: new Map(),
    Core,
    Date: { now: () => nowMs }
  };
  vm.createContext(sandbox);
  vm.runInContext(app.slice(start, end) + "\n;this.__update = updateTotpDisplays;", sandbox);
  const width = period => {
    const nowSec = Math.floor(nowMs / 1000);
    return ((period - (nowSec % period)) / period * 100) + "%";
  };
  await sandbox.__update();
  assert.equal(gridBarA.style.width, width(30), "grid bar counts down");
  assert.equal(sheetBarA.style.width, width(30),
    "detail-sheet bar counts down too, not frozen at full width");
  assert.equal(barB.style.width, width(60), "other item keeps its own period");
  assert.match(gridCodeA.textContent, /^\d{3} \d{3}$/);
  assert.equal(sheetCodeA.textContent, gridCodeA.textContent);
  // Next tick (cached code path): both bars still move together.
  nowMs += 5000;
  await sandbox.__update();
  assert.equal(gridBarA.style.width, width(30));
  assert.equal(sheetBarA.style.width, width(30), "sheet bar moves on later ticks");
});

test("Android export CACHE copies are unique per export (no same-day collision)", async () => {
  const app = read("app.js");
  const start = app.indexOf("function isNative()");
  const end = app.indexOf("function stamp()", start);
  assert.ok(start > 0 && end > start);
  const store = new Map(); // CACHE path -> data
  const writes = [], shares = [], timers = [];
  let shareFails = false;
  const sandbox = {
    sharingFile: false, markActivity() {}, toast() {}, h: () => ({}),
    Blob, URL,
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    window: { Capacitor: { isNativePlatform: () => true, Plugins: {
      Filesystem: {
        writeFile: async a => { writes.push(a.path); store.set(a.path, a.data);
          return { uri: "file:///cache/" + a.path }; },
        deleteFile: async a => { store.delete(a.path); }
      },
      Share: { share: async a => { shares.push(a);
        if (shareFails) throw new Error("cancelled"); } }
    } } }
  };
  vm.createContext(sandbox);
  vm.runInContext(app.slice(start, end) + "\n;this.__download = download;", sandbox);
  const download = sandbox.__download;
  const name = "secureforge-plain-export-2026-12-21.json"; // day-stamp only
  assert.equal(await download(name, "FIRST", "application/json"), true);
  assert.equal(await download(name, "SECOND", "application/json"), true);
  assert.equal(writes.length, 2);
  assert.notEqual(writes[0], writes[1],
    "two same-day exports must not share one CACHE path");
  for (const p of writes) {
    assert.match(p, /^secureforge-plain-export-2026-12-21-.+\.json$/);
    assert.match(p, /^secureforge-.*\.(json|csv|txt)$/,
      "startup cleanup still recognizes the unique copy");
  }
  assert.equal(store.get(writes[0]), "FIRST", "second export did not overwrite the first");
  assert.equal(store.get(writes[1]), "SECOND");
  assert.deepEqual(shares.map(s => s.title), [name, name],
    "share title keeps the friendly name");
  assert.notEqual(shares[0].files[0], shares[1].files[0]);
  // First export's grace timer fires: only its own copy goes; the second
  // copy survives for its (possibly lazy) recipient.
  assert.equal(timers.length, 2);
  assert.ok(timers.every(t => t.ms === 60000));
  await timers[0].fn();
  assert.equal(store.has(writes[0]), false, "first copy deleted after its grace");
  assert.equal(store.get(writes[1]), "SECOND",
    "first timer must not delete the second export's copy");
  await timers[1].fn();
  assert.equal(store.size, 0, "second copy deleted after its own grace");
  // Encrypted-backup double extension is preserved after the suffix.
  assert.equal(await download("secureforge-backup-2026-12-21.secureforge.json", "B"), true);
  assert.match(writes[2], /^secureforge-backup-2026-12-21-.+\.secureforge\.json$/);
  // A cancelled share deletes only its own copy, immediately.
  shareFails = true;
  assert.equal(await download(name, "CANCELLED", "application/json"), false);
  assert.equal(store.has(writes[3]), false, "cancelled copy deleted at once");
  assert.equal(store.get(writes[2]), "B", "neighbour copy untouched by the cancel");
});
