/* SecureForge real-Chromium interaction test via CDP.
   Copyright (c) A.R.J. All rights reserved.
   Usage: node tests/browser.mjs [chrome-binary] */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const chromeBin = process.argv[2] ||
  path.join(process.env.HOME, ".cache/ms-playwright/chromium_headless_shell-1259/chrome-headless-shell-linux64/chrome-headless-shell");
const MIME = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript",
  ".json": "application/json", ".webmanifest": "application/manifest+json",
  ".png": "image/png", ".ico": "image/x-icon", ".svg": "image/svg+xml" };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (p === "/") p = "/index.html";
  const file = path.join(root, p);
  if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404); res.end("not found"); return;
  }
  res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream" });
  fs.createReadStream(file).pipe(res);
});
await new Promise(r => server.listen(0, "127.0.0.1", r));
const port = server.address().port;
const base = `http://127.0.0.1:${port}/`;

const profile = fs.mkdtempSync("/tmp/secureforge-chrome-");
const chrome = spawn(chromeBin, ["--headless", "--disable-gpu", "--no-sandbox",
  "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"],
  { stdio: ["ignore", "pipe", "pipe"] });
let wsUrl = null;
await new Promise((resolve, reject) => {
  const to = setTimeout(() => reject(new Error("Chrome did not start")), 20000);
  chrome.stderr.on("data", d => {
    const m = String(d).match(/DevTools listening on (ws:\/\/\S+)/);
    if (m) { wsUrl = m[1]; clearTimeout(to); resolve(); }
  });
  chrome.on("exit", c => reject(new Error("Chrome exited " + c)));
});
// Discover page target via the browser websocket HTTP endpoint equivalent:
// use /json/list on the debugging port parsed from wsUrl.
const dbgPort = new URL(wsUrl).port;
const targets = await (await fetch(`http://127.0.0.1:${dbgPort}/json/list`)).json();
const page = targets.find(t => t.type === "page");
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let nextId = 1; const pending = new Map(); const consoleErrors = [];
ws.onmessage = ev => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
  if (msg.method === "Runtime.exceptionThrown")
    consoleErrors.push("exception: " + (msg.params.exceptionDetails?.text || ""));
  if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error")
    consoleErrors.push("console.error: " + msg.params.args.map(a => a.value || a.description || "").join(" "));
  if (msg.method === "Log.entryAdded" && msg.params.entry.level === "error")
    consoleErrors.push("log: " + msg.params.entry.text);
};
function send(method, params = {}) {
  const id = nextId++;
  return new Promise(resolve => { pending.set(id, resolve); ws.send(JSON.stringify({ id, method, params })); });
}
async function evaluate(expression) {
  const msg = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  const r = msg.result;
  if (r.exceptionDetails) throw new Error("Evaluate failed: " + (r.exceptionDetails.exception?.description || r.exceptionDetails.text) + " :: " + expression.slice(0, 160));
  return r.result.value;
}
async function waitFor(expression, label, timeout = 20000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    if (await evaluate(`!!(${expression})`)) return;
    await new Promise(r => setTimeout(r, 200));
  }
  throw new Error("Timed out waiting for: " + label);
}
async function screenshot(name) {
  await new Promise(r => setTimeout(r, 550)); // let transitions settle
  const msg = await send("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(path.join(root, "docs", name), Buffer.from(msg.result.data, "base64"));
  console.log("screenshot", name);
}
let checks = 0;
function check(cond, label) {
  checks++;
  if (!cond) throw new Error("CHECK FAILED: " + label);
  console.log("ok -", label);
}
const setVal = (sel, val) => evaluate(`(() => { const el = document.querySelector(${JSON.stringify(sel)});
  el.focus(); el.value = ${JSON.stringify(val)};
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true })); return el.value; })()`);
const clickText = text => evaluate(`(() => { const els = [...document.querySelectorAll("button")]
    .filter(b => b.getClientRects().length > 0);
  const el = els.find(b => b.textContent.trim().startsWith(${JSON.stringify(text)}));
  if (!el) return false; el.click(); return true; })()`);

async function setFileInput(filePath) {
  const doc = await send("DOM.getDocument", {});
  const node = await send("DOM.querySelector",
    { nodeId: doc.result.root.nodeId, selector: 'input[type="file"]' });
  if (!node.result.nodeId) throw new Error("file input not found");
  await send("DOM.setFileInputFiles", { nodeId: node.result.nodeId, files: [filePath] });
}
const suppressFilePicker = () => evaluate(`(() => {
  window.__origFileClick = HTMLInputElement.prototype.click;
  HTMLInputElement.prototype.click = function () {
    if (this.type !== "file") return window.__origFileClick.call(this);
  };
  return true; })()`);
const restoreFilePicker = () => evaluate(
  `HTMLInputElement.prototype.click = window.__origFileClick; true`);

try {
  await send("Page.enable"); await send("Runtime.enable"); await send("Log.enable");
  await send("DOM.enable");
  // Track live timers so the test can prove locking leaves no zombie timers.
  await send("Page.addScriptToEvaluateOnNewDocument", { source: `
    window.__timers = { intervals: new Set(), timeouts: new Set() };
    const _si = window.setInterval.bind(window), _ci = window.clearInterval.bind(window);
    const _st = window.setTimeout.bind(window), _ct = window.clearTimeout.bind(window);
    window.setInterval = (fn, ms, ...a) => { const id = _si(fn, ms, ...a); window.__timers.intervals.add(id); return id; };
    window.clearInterval = id => { window.__timers.intervals.delete(id); _ci(id); };
    window.setTimeout = (fn, ms, ...a) => { const id = _st((...x) => { window.__timers.timeouts.delete(id); fn(...x); }, ms, ...a); window.__timers.timeouts.add(id); return id; };
    window.clearTimeout = id => { window.__timers.timeouts.delete(id); _ct(id); };
  ` });
  await send("Network.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await send("Page.navigate", { url: base });
  await waitFor(`document.querySelector("#setupPw")`, "setup screen");
  check(await evaluate(`document.title.includes("SecureForge")`), "title");
  check(await evaluate(`document.body.textContent.includes("Create your vault") &&
    document.body.textContent.includes("github.com/ARJ-CODEX/secureforge")`),
    "first run: plain heading + repository link");
  // Mobile first-run as a new user sees it.
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await new Promise(r => setTimeout(r, 400));
  check(await evaluate(`document.documentElement.scrollWidth <= window.innerWidth + 1`),
    "no horizontal overflow (mobile first run)");
  await screenshot("screenshot-setup-mobile.png");
  await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await screenshot("screenshot-lock-desktop.png");

  // Create vault (real 600k-iteration KDF in Chromium).
  await setVal("#setupPw", "correct horse battery staple 42");
  await setVal("#setupPw2", "correct horse battery staple 42");
  check(await evaluate(`document.body.textContent.includes("Passwords match.")`),
    "live password-match feedback");
  await evaluate(`document.querySelector('[aria-label="Show master password"]').click()`);
  check(await evaluate(`document.querySelector("#setupPw").type === "text"`),
    "Show toggle reveals master password for checking");
  await evaluate(`document.querySelector('[aria-label="Hide master password"]').click()`);
  check(await evaluate(`document.querySelector("#setupPw").type === "password"`),
    "Hide toggle re-masks master password");
  await evaluate(`document.querySelector("#setupAck").click()`);
  await clickText("Create encrypted vault");
  await waitFor(`!document.querySelector("#appView").hidden`, "app after setup", 30000);
  check(true, "vault created and unlocked");
  check(await evaluate(`getComputedStyle(document.querySelector("#lockView")).display === "none"`),
    "lock view fully hidden while unlocked");
  check(await evaluate(`JSON.parse(localStorage.getItem("secureforge.vault.v1")).kdf.iterations === 600000`),
    "stored envelope uses 600,000 iterations");

  // Empty vault: three starting choices, no search/sort/stats clutter.
  check(await evaluate(`document.querySelectorAll(".start-card").length === 3 &&
    !document.querySelector("#vaultSearch") && !document.querySelector(".stats") &&
    !document.querySelector(".chips")`), "empty vault shows only starting choices");
  await screenshot("screenshot-empty-desktop.png");
  // Add a login with TOTP, starting from the welcome card.
  await evaluate(`document.querySelector(".start-card").click()`);
  await waitFor(`document.querySelector(".sheet")`, "editor sheet");
  await evaluate(`(() => { const inputs = document.querySelectorAll(".sheet input");
    const set = (el, v) => { el.focus(); el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); };
    set(document.querySelector('.sheet input[placeholder^="e.g."]'), "Email account");
    set(document.querySelector('.sheet input[aria-label="Username / email"]'), "alice@example.com");
    set(document.querySelector('.sheet input[aria-label="Website (https://…)"]'), "https://mail.example.com");
    return true; })()`);
  check(await evaluate(`(() => { const el = document.querySelector('.sheet input[aria-label="Secret key (Base32)"]');
    return el.offsetParent === null; })()`), "two-factor fields hidden for a plain login");
  check(await clickText("+ Add a two-factor code"), "optional two-factor toggle");
  await evaluate(`(() => { const el = document.querySelector('.sheet input[aria-label="Secret key (Base32)"]');
    el.focus(); el.value = "JBSWY3DPEHPK3PXP";
    el.dispatchEvent(new Event("input", { bubbles: true })); return el.offsetParent !== null; })()`)
    .then(v => check(v, "two-factor fields appear after toggle"));
  check(await clickText("⚡ Generate"), "generate password in editor");
  const genPw = await evaluate(`document.querySelector('.sheet input[aria-label="Password"]').value`);
  check(genPw.length === 20, "generated password filled (20 chars)");
  await clickText("Add to vault");
  await waitFor(`document.querySelector(".card")`, "item card");
  await waitFor(`/\\d{3} \\d{3}/.test(document.querySelector(".totp-code")?.textContent || "")`, "live TOTP code");
  check(true, "login saved, card + live TOTP code rendered");

  // Hostile title must render as text, never HTML.
  await clickText("+ Add item");
  await waitFor(`document.querySelector(".sheet")`, "editor 2");
  await evaluate(`(() => { const set = (el, v) => { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); };
    set(document.querySelector('.sheet input[placeholder^="e.g."]'), '<img src=x onerror="window.__xss=1">');
    const sel = document.querySelector('.sheet select[aria-label="Item type"]');
    sel.value = "note"; sel.dispatchEvent(new Event("change", { bubbles: true }));
    set(document.querySelector(".sheet textarea"), "recovery codes here");
    return true; })()`);
  await clickText("Add to vault");
  await waitFor(`document.querySelectorAll(".card").length === 2`, "second card");
  check(await evaluate(`window.__xss === undefined && !document.querySelector(".card img")`),
    "hostile title rendered as text (no XSS)");

  // Search + detail + reveal.
  await setVal("#vaultSearch", "email");
  await waitFor(`document.querySelectorAll(".card").length === 1`, "search filter");
  check(true, "search filters items");
  await evaluate(`document.querySelector(".card").click()`);
  await waitFor(`document.querySelector(".sheet")`, "detail sheet");
  check(await evaluate(`(() => { const b = [...document.querySelectorAll(".sheet button")]
    .find(x => x.textContent.trim() === "Show"); if (!b) return false; b.click(); return true; })()`),
    "reveal password");
  check(await evaluate(`document.querySelector(".sheet").textContent.includes(${JSON.stringify(genPw)})`),
    "revealed password matches generated");
  await screenshot("screenshot-detail-desktop.png");
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape" });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape" });
  await waitFor(`!document.querySelector(".sheet")`, "escape closes sheet");
  check(true, "Escape closes detail");

  // Unsaved-changes confirmation.
  await setVal("#vaultSearch", "");
  await clickText("+ Add item");
  await waitFor(`document.querySelector(".sheet")`, "editor 3");
  await evaluate(`(() => { const el = document.querySelector('.sheet input[placeholder^="e.g."]');
    el.value = "Draft"; el.dispatchEvent(new Event("input", { bubbles: true })); })()`);
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape" });
  await waitFor(`document.querySelector(".modal")`, "discard confirmation");
  check(true, "unsaved changes ask before discarding");
  await clickText("Cancel");
  await waitFor(`!document.querySelector(".modal") && document.querySelector(".sheet")`, "cancel keeps editor");
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape" });
  await waitFor(`document.querySelector(".modal")`, "discard confirmation again");
  await clickText("Discard changes");
  await waitFor(`!document.querySelector(".sheet")`, "discard closes editor");
  check(true, "discard confirmed closes editor");

  // Generator, settings, guide views.
  await evaluate(`document.querySelector('[data-view="generator"]').click()`);
  await waitFor(`document.querySelector("#genOut")?.textContent.length >= 8`, "generator output");
  await clickText("↻ Generate another");
  check(await evaluate(`document.querySelector("#genOut").textContent.length === 20`), "generator produces 20 chars");
  await screenshot("screenshot-generator-desktop.png");
  await evaluate(`document.querySelector('[data-view="settings"]').click()`);
  await waitFor(`document.querySelector("#panel-settings").textContent.includes("Encrypted backup")`, "settings");
  check(await evaluate(`document.querySelector("#panel-settings").textContent.includes("Danger zone")`),
    "settings shows backup + danger-zone warnings");
  check(await evaluate(`(() => { const t = document.querySelector("#panel-settings").textContent;
    return t.indexOf("Encrypted backup") < t.indexOf("Locking & clipboard"); })()`),
    "Security puts encrypted backup first");
  check(await evaluate(`!!document.querySelector('#panel-settings a[href="https://github.com/ARJ-CODEX/secureforge"]')`),
    "About links the repository");
  await screenshot("screenshot-settings-desktop.png");
  await evaluate(`document.querySelector('[data-view="guide"]').click()`);
  await waitFor(`document.querySelector("#panel-guide").textContent.includes("Installing")`, "guide");
  check(await evaluate(`document.querySelector("#panel-guide").textContent.includes("Quick start")`),
    "guide starts with quick-start steps");
  check(await evaluate(`document.querySelector("#panel-guide").textContent.includes("Android") &&
    document.querySelector("#panel-guide").textContent.includes("Windows")`), "guide covers Android + Windows install");
  check(await evaluate(`!document.querySelector("#panel-guide").textContent.includes("**")`),
    "in-app guide renders structured text, not raw markdown");
  await screenshot("screenshot-guide-desktop.png");

  // Pro & Support: free plan, honest placeholders, license activation.
  await evaluate(`document.querySelector('[data-view="pro"]').click()`);
  await waitFor(`document.querySelector("#panel-pro").textContent.includes("Your plan: Free")`, "pro free plan");
  check(await evaluate(`(() => { const t = document.querySelector("#panel-pro").textContent;
    return t.includes("complete vault") && t.includes("Pro is not on sale in this build") &&
      t.includes("cannot verify a purchase") && t.includes("Vault health report"); })()`),
    "Pro view: free complete, not on sale, local-check honesty");
  check(await evaluate(`(() => { const bs = [...document.querySelectorAll("#panel-pro button")];
    const sponsor = bs.find(b => b.textContent.includes("Sponsor link not configured yet"));
    const crypto = bs.find(b => b.textContent.includes("Crypto payment not configured yet"));
    return sponsor && sponsor.disabled && crypto && crypto.disabled &&
      !!document.querySelector('#panel-pro a[href="https://github.com/ARJ-CODEX/secureforge/issues"]'); })()`),
    "sponsor/crypto are disabled placeholders; support links issues page");
  await setVal('#panel-pro input[aria-label="SecureForge Pro license key"]', "SFPRO-ABCD-2345-EFGH-AAAA");
  await clickText("Activate license key");
  await waitFor(`document.querySelector("#panel-pro .error")`, "invalid key error");
  check(await evaluate(`document.querySelector("#panel-pro .error").textContent.includes("checksum")`),
    "mistyped license key rejected with checksum explanation");
  const testKey = await evaluate(`window.SecureForgeCore.formatLicenseKey("ABCD2345EFGH")`);
  await setVal('#panel-pro input[aria-label="SecureForge Pro license key"]', testKey.toLowerCase());
  await clickText("Activate license key");
  await waitFor(`document.querySelector("#panel-pro").textContent.includes("Your plan: Pro")`, "pro activated");
  check(await evaluate(`document.querySelector("#panel-pro").textContent.includes("Entitlement on") &&
    !document.querySelector("#panel-pro").textContent.includes(${JSON.stringify(testKey)})`),
    "valid key activates Pro entitlements locally");
  check(await evaluate(`!localStorage.getItem("secureforge.vault.v1").includes(${JSON.stringify(testKey)})`),
    "full license key is not stored at rest");
  await screenshot("screenshot-pro-desktop.png");
  await evaluate(`document.querySelector('[data-view="vault"]').click()`);
  await waitFor(`document.querySelector(".card")`, "back to vault");
  await screenshot("screenshot-vault-desktop.png");
  check(await evaluate(`document.documentElement.scrollWidth <= window.innerWidth + 1`), "no horizontal overflow (desktop)");

  // Lock, wrong password, correct unlock.
  await evaluate(`document.querySelector("#lockNowBtn").click()`);
  await waitFor(`document.querySelector("#unlockPw")`, "lock screen");
  check(await evaluate(`document.querySelector("#appView").hidden`), "locked hides app");
  await setVal("#unlockPw", "wrong password entirely");
  await clickText("Unlock vault");
  await waitFor(`document.querySelector(".error")`, "wrong password error", 30000);
  check(true, "wrong master password rejected in browser");
  await setVal("#unlockPw", "correct horse battery staple 42");
  await clickText("Unlock vault");
  await waitFor(`!document.querySelector("#appView").hidden && document.querySelectorAll(".card").length === 2`,
    "unlock restores items", 30000);
  check(true, "correct password unlocks, items intact");
  await evaluate(`document.querySelector('[data-view="pro"]').click()`);
  await waitFor(`document.querySelector("#panel-pro").textContent.includes("Your plan: Pro")`, "pro persists after lock/unlock");
  check(true, "Pro entitlement persists inside encrypted vault across lock/unlock");
  await clickText("Remove Pro from this device");
  await waitFor(`document.querySelector(".modal")`, "remove pro confirmation");
  await clickText("Confirm");
  await waitFor(`document.querySelector("#panel-pro").textContent.includes("Your plan: Free")`, "back to free");
  check(true, "removing Pro returns to Free, vault untouched");
  await evaluate(`document.querySelector('[data-view="vault"]').click()`);
  await waitFor(`document.querySelectorAll(".card").length === 2`, "items intact after Pro removal");

  // ---- Storage quota: a failed save must roll back, never fake success ----
  const envelopeBeforeQuota = await evaluate(`localStorage.getItem("secureforge.vault.v1")`);
  await evaluate(`(() => { window.__origSetItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function () { throw new DOMException("quota", "QuotaExceededError"); };
    return true; })()`);
  await clickText("+ Add item");
  await waitFor(`document.querySelector(".sheet")`, "quota editor");
  await evaluate(`(() => { const el = document.querySelector('.sheet input[placeholder^="e.g."]');
    el.value = "Quota Victim"; el.dispatchEvent(new Event("input", { bubbles: true })); })()`);
  await clickText("Add to vault");
  await waitFor(`document.querySelector(".toast.err")`, "quota error toast");
  check(await evaluate(`document.querySelector(".toast.err").textContent.includes("Nothing was changed")`),
    "quota failure warns and promises rollback");
  await evaluate(`Storage.prototype.setItem = window.__origSetItem; true`);
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape" });
  await waitFor(`document.querySelector(".modal")`, "quota discard confirm");
  await clickText("Discard changes");
  await waitFor(`!document.querySelector(".sheet")`, "quota editor closed");
  check(await evaluate(`document.querySelectorAll(".card").length === 2 &&
    ![...document.querySelectorAll(".card")].some(c => c.textContent.includes("Quota Victim"))`),
    "quota rollback: item not added");
  check(await evaluate(`localStorage.getItem("secureforge.vault.v1")`) === envelopeBeforeQuota,
    "quota rollback: stored envelope unchanged");

  // ---- Plain import preview + undo ----
  const importPath = "/tmp/secureforge-import-test.csv";
  fs.writeFileSync(importPath,
    "title,username,password,url,notes,category,totp\nImported Site,imp-user,imp-pass,https://imp.example,note,Work,JBSWY3DPEHPK3PXP\n");
  await evaluate(`document.querySelector('[data-view="settings"]').click()`);
  await waitFor(`document.querySelector("#panel-settings").textContent.includes("Import JSON")`, "settings import");
  await suppressFilePicker();
  await clickText("Import JSON / CSV…");
  await waitFor(`document.querySelector('input[type="file"]')`, "import file input");
  await setFileInput(importPath);
  await waitFor(`document.querySelector(".modal")?.textContent.includes("Import preview")`, "import preview modal", 15000);
  check(await evaluate(`document.querySelector(".modal").textContent.includes("Items found: 1")`),
    "import preview shows counts before adding");
  await clickText("Import items");
  await waitFor(`document.querySelectorAll(".card").length === 3`, "imported card", 15000);
  await restoreFilePicker();
  check(true, "plain import added the previewed item");
  await evaluate(`document.querySelector('[data-view="settings"]').click()`);
  await waitFor(`[...document.querySelectorAll("button")].some(b => b.textContent.includes("Undo last restore/import"))`,
    "undo button after import");
  await clickText("Undo last restore/import");
  await waitFor(`document.querySelector(".modal")`, "undo confirm");
  await clickText("Restore previous vault");
  await waitFor(`document.querySelector("#unlockPw")`, "locked after undo", 15000);
  await setVal("#unlockPw", "correct horse battery staple 42");
  await clickText("Unlock vault");
  await waitFor(`document.querySelectorAll(".card").length === 2`, "undo restored 2 items", 30000);
  check(true, "undo snapshot rolls back the import");

  // ---- Encrypted restore preview (merge) + undo ----
  const backupPath = "/tmp/secureforge-backup-test.secureforge.json";
  fs.writeFileSync(backupPath, await evaluate(`localStorage.getItem("secureforge.vault.v1")`));
  await evaluate(`document.querySelector('[data-view="settings"]').click()`);
  await suppressFilePicker();
  await clickText("Restore encrypted backup");
  await waitFor(`document.querySelector('input[type="file"]')`, "restore file input");
  await setFileInput(backupPath);
  await waitFor(`document.querySelector(".modal input[type=password]")`, "backup password modal", 15000);
  await evaluate(`(() => { const el = document.querySelector(".modal input[type=password]");
    el.value = "correct horse battery staple 42";
    el.dispatchEvent(new Event("input", { bubbles: true })); })()`);
  await clickText("Decrypt backup");
  await waitFor(`document.querySelector(".modal")?.textContent.includes("Restore preview")`, "restore preview modal", 30000);
  check(await evaluate(`(() => { const t = document.querySelector(".modal").textContent;
    return t.includes("Items: 2") && t.includes("Current vault: 2") && t.includes("auto-backup"); })()`),
    "restore preview shows backup + current counts and auto-backup");
  await screenshot("screenshot-restore-preview-desktop.png");
  await clickText("Merge into current vault");
  await waitFor(`document.body.textContent.includes("Merged 2 item(s)")`, "merge toast", 15000);
  check(await evaluate(`document.body.textContent.includes("2 already present")`),
    "merge reports identical items as already present");
  await evaluate(`document.querySelector('[data-view="vault"]').click()`);
  await waitFor(`document.querySelectorAll(".card").length === 2`, "no duplicates after re-merge", 15000);
  check(true, "re-merging the same backup creates no duplicates");
  await evaluate(`document.querySelector('[data-view="settings"]').click()`);
  await restoreFilePicker();
  await clickText("Undo last restore/import");
  await waitFor(`document.querySelector(".modal")`, "restore undo confirm");
  await clickText("Restore previous vault");
  await waitFor(`document.querySelector("#unlockPw")`, "locked after restore undo", 15000);
  await setVal("#unlockPw", "correct horse battery staple 42");
  await clickText("Unlock vault");
  await waitFor(`document.querySelectorAll(".card").length === 2`, "restore undo back to 2", 30000);
  check(true, "restore merge + undo round-trip");

  // ---- Heavy volume: 3,000 items, render cap, search timing ----
  const tSeed0 = Date.now();
  await evaluate(`(async () => {
    const Core = window.SecureForgeCore;
    const env = JSON.parse(localStorage.getItem("secureforge.vault.v1"));
    const { vault } = await Core.decryptVault(env, "correct horse battery staple 42");
    for (let i = vault.items.length; i < 3000; i++)
      vault.items.push(Core.normalizeItem({ title: "Bulk Account " + i,
        username: "bulk" + i + "@example.com", password: "bulk-pw-" + i,
        totpSecret: i % 3 === 0 ? "JBSWY3DPEHPK3PXP" : "", category: "Bulk" }));
    const out = await Core.encryptVault(vault, "correct horse battery staple 42", {});
    localStorage.setItem("secureforge.vault.v1", JSON.stringify(out.envelope));
    return vault.items.length; })()`);
  console.log("seeded 3000-item vault in", Date.now() - tSeed0, "ms");
  await evaluate(`document.querySelector("#lockNowBtn").click()`);
  await waitFor(`document.querySelector("#unlockPw")`, "lock before bulk unlock");
  check(await evaluate(`window.__timers.intervals.size === 0`),
    "no zombie interval timers after lock");
  const tUnlock0 = Date.now();
  await setVal("#unlockPw", "correct horse battery staple 42");
  await clickText("Unlock vault");
  await waitFor(`document.querySelectorAll(".card").length === 200`, "render cap 200 cards", 30000);
  console.log("bulk unlock+render ms:", Date.now() - tUnlock0);
  check(await evaluate(`document.body.textContent.includes("Showing the first 200 of 3000")`),
    "render cap note with 3,000 items");
  const tSearch0 = Date.now();
  await setVal("#vaultSearch", "Bulk Account 2999");
  await waitFor(`document.querySelectorAll(".card").length === 1`, "bulk search narrows", 15000);
  console.log("bulk search ms:", Date.now() - tSearch0);
  check(true, "search over 3,000 items narrows to one card");
  await setVal("#vaultSearch", "");
  // Repeated view switching (long-session soak, small).
  for (let i = 0; i < 12; i++) {
    for (const v of ["generator", "settings", "guide", "pro", "vault"])
      await evaluate(`document.querySelector('[data-view="${v}"]').click()`);
  }
  await waitFor(`document.querySelectorAll(".card").length === 200`, "vault after soak", 15000);
  check(await evaluate(`document.documentElement.scrollWidth <= window.innerWidth + 1`),
    "no horizontal overflow (desktop, 3,000 items)");
  await screenshot("screenshot-vault-bulk-desktop.png");

  // Mobile viewport + reduced motion.
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await new Promise(r => setTimeout(r, 600));
  check(await evaluate(`document.documentElement.scrollWidth <= window.innerWidth + 1`), "no horizontal overflow (mobile)");
  await screenshot("screenshot-vault-mobile.png");
  await evaluate(`document.querySelector('[data-view="pro"]').click()`);
  await waitFor(`document.querySelector("#panel-pro").textContent.includes("Support & sponsor")`, "mobile pro");
  check(await evaluate(`document.documentElement.scrollWidth <= window.innerWidth + 1`),
    "no horizontal overflow (mobile Pro, 6-tab rail)");
  await screenshot("screenshot-pro-mobile.png");
  await evaluate(`document.querySelector('[data-view="vault"]').click()`);
  await evaluate(`document.querySelector("#lockNowBtn").click()`);
  await waitFor(`document.querySelector("#unlockPw")`, "mobile lock");
  await screenshot("screenshot-lock-mobile.png");

  // Offline reload via service worker (foundation check).
  await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await evaluate(`navigator.serviceWorker.ready.then(() => true)`);
  await new Promise(r => setTimeout(r, 800));
  await send("Network.emulateNetworkConditions",
    { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  await send("Page.reload", {});
  await waitFor(`document.querySelector("#unlockPw") || document.querySelector("#setupPw")`, "offline reload", 15000);
  check(true, "app loads offline from service-worker cache");
  await send("Network.emulateNetworkConditions",
    { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });

  const realErrors = consoleErrors.filter(e => !/favicon/.test(e));
  check(realErrors.length === 0, "no console errors" + (realErrors.length ? ": " + realErrors.join(" | ") : ""));
  console.log(`\nBROWSER TESTS PASSED: ${checks} checks`);
} finally {
  try { ws.close(); } catch {}
  chrome.kill("SIGKILL");
  server.close();
  fs.rmSync(profile, { recursive: true, force: true });
}
