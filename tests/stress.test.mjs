/* SecureForge heavy-volume / stress tests. Copyright (c) A.R.J. All rights reserved. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const Core = require("../core.js");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FAST = { iterations: 100000 };

function bigVault(n) {
  const vault = Core.emptyVault();
  for (let i = 0; i < n; i++)
    vault.items.push(Core.normalizeItem({
      title: "Account " + i + " " + "x".repeat(i % 40),
      username: "user" + i + "@example.com", password: "pw-" + i + "-!A9",
      url: "https://site" + (i % 500) + ".example.com/login",
      totpSecret: i % 3 === 0 ? "JBSWY3DPEHPK3PXP" : "",
      category: ["Personal", "Work", "Finance"][i % 3],
      favorite: i % 17 === 0, notes: i % 100 === 0 ? "n".repeat(2000) : ""
    }));
  return vault;
}

test("stress: 5,000-item vault encrypt/decrypt/search/sort within budget", async () => {
  const vault = bigVault(5000);
  const t0 = Date.now();
  const { envelope } = await Core.encryptVault(vault, "stress-passphrase-123", FAST);
  const tEncrypt = Date.now() - t0;
  const sizeKb = Math.round(JSON.stringify(envelope).length / 1024);
  const t1 = Date.now();
  const { vault: back } = await Core.decryptVault(envelope, "stress-passphrase-123");
  const tDecrypt = Date.now() - t1;
  assert.equal(back.items.length, 5000);
  const t2 = Date.now();
  for (let i = 0; i < 50; i++) {
    assert.equal(Core.searchItems(back.items, "account 4999", {}).length, 1);
    Core.sortItems(back.items, "updated");
  }
  const tSearch = Date.now() - t2;
  console.log(`stress 5000 items: envelope ${sizeKb} KB, encrypt ${tEncrypt} ms, decrypt ${tDecrypt} ms, 50x search+sort ${tSearch} ms`);
  assert.ok(tEncrypt < 10000 && tDecrypt < 10000 && tSearch < 5000, "stress budget exceeded");
});

test("stress: hostile oversized imports are capped or rejected", () => {
  const rows = ["title,username,password"];
  for (let i = 0; i < 20000; i++) rows.push(`Site ${i},u${i},p${i}`);
  assert.throws(() => Core.parsePlainImport(rows.join("\n")), /too many/);
  const huge = JSON.stringify({ items: Array.from({ length: 6000 }, (_, i) => ({ title: "T" + i })) });
  assert.throws(() => Core.parsePlainImport(huge), /too many/);
  const hostile = JSON.stringify({ items: Array.from({ length: 200 }, (_, i) => ({
    title: "<script>alert(" + i + ")</script>", url: "javascript:alert(1)",
    password: "x".repeat(5000), notes: "y".repeat(50000) })) });
  if (new TextEncoder().encode(hostile).length <= Core.LIMITS.importBytes) {
    const items = Core.parsePlainImport(hostile);
    assert.ok(items.length <= 200);
    assert.ok(items.every(i => i.url === "" && i.password.length <= Core.LIMITS.password &&
      i.notes.length <= Core.LIMITS.notes));
  }
  assert.throws(() => Core.parsePlainImport("x".repeat(Core.LIMITS.importBytes + 1)), /too large/);
});

test("stress: repeated saves, generator, and TOTP stay correct", async () => {
  const vault = bigVault(300);
  let session = await Core.encryptVault(vault, "stress-passphrase-123", FAST);
  const ivs = new Set();
  const t0 = Date.now();
  for (let i = 0; i < 30; i++) {
    vault.items[0].notes = "edit " + i;
    session = await Core.encryptVault(vault, null,
      { key: session.key, salt: session.salt, iterations: session.iterations });
    ivs.add(session.envelope.cipher.iv);
  }
  assert.equal(ivs.size, 30, "every save must use a fresh IV");
  const back = await Core.decryptVault(session.envelope, "stress-passphrase-123");
  assert.equal(back.vault.items[0].notes, "edit 29");
  const tSaves = Date.now() - t0;
  const seen = new Set();
  for (let i = 0; i < 5000; i++) seen.add(Core.generatePassword({ length: 24, symbols: true }));
  assert.ok(seen.size > 4990);
  const t1 = Date.now();
  for (let i = 0; i < 500; i++) {
    const r = await Core.totpCode("JBSWY3DPEHPK3PXP", { timeMs: 1700000000000 + i * 30000 });
    assert.match(r.code, /^\d{6}$/);
  }
  console.log(`stress repeated: 30 saves ${tSaves} ms, 5000 generated passwords ${t1 - t0 - tSaves} ms, 500 TOTP ${Date.now() - t1} ms`);
});

test("stress: service worker installs even when optional icons are missing", async () => {
  const handlers = {};
  const added = [];
  const cache = {
    addAll: async assets => { added.push(...assets); },
    add: async asset => { if (asset.endsWith(".png") || asset.endsWith(".ico")) throw new Error("404"); added.push(asset); },
    put: async () => {}, match: async () => undefined
  };
  const context = {
    console, URL, Response,
    location: { origin: "http://localhost" },
    caches: { open: async () => cache, keys: async () => [], delete: async () => true,
      match: async () => undefined },
    fetch: async () => { throw new Error("offline"); },
    self: { addEventListener: (name, fn) => { handlers[name] = fn; },
      skipWaiting: async () => {}, clients: { claim: async () => {} } }
  };
  context.self.caches = context.caches;
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(root, "sw.js"), "utf8"), context);
  let installDone;
  handlers.install({ waitUntil: p => { installDone = p; } });
  await installDone; // must not reject despite missing PNG/ICO
  assert.ok(added.includes("index.html") && added.includes("icon.svg"));
  // Offline non-navigation asset failure is a clean 504, not HTML.
  let responsePromise;
  handlers.fetch({ request: { method: "GET", url: "http://localhost/icon-192.png", mode: "no-cors" },
    respondWith: p => { responsePromise = p; } });
  const res = await responsePromise;
  assert.equal(res.status, 504);
});
