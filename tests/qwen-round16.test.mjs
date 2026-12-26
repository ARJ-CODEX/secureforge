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

// Run the real isNative/openWebsite/externalLink/download slice.
function runShell(windowStub, timers) {
  const app = read("app.js");
  const start = app.indexOf("function isNative()");
  const end = app.indexOf("function stamp()", start);
  assert.ok(start > 0 && end > start);
  const toasts = [];
  const sandbox = {
    sharingFile: false, markActivity() {},
    toast: (m, e) => toasts.push([m, !!e]),
    h: (tag, attrs) => ({ tag, attrs }),
    Blob, URL,
    setTimeout: timers
      ? (fn, ms) => { timers.push([fn, ms]); return timers.length; }
      : () => 1,
    document: { body: { appendChild() {} } },
    window: windowStub
  };
  vm.createContext(sandbox);
  vm.runInContext(app.slice(start, end) +
    "\n;this.__api = { openWebsite, externalClick, externalLink, download };",
    sandbox);
  return { api: sandbox.__api, toasts, sandbox };
}
const click = (handler, extra) => {
  const event = { button: 0, defaultPrevented: false,
    preventDefault() { this.defaultPrevented = true; }, ...(extra || {}) };
  handler(event);
  return event;
};

test("B1: static external links route through openWebsite on every platform", async () => {
  const url = "https://github.com/ARJ-CODEX/secureforge";
  // Android: Capacitor Browser opens it; dead window.open untouched.
  const browserOpened = [];
  let { api, toasts } = runShell({
    Capacitor: { isNativePlatform: () => true,
      Plugins: { Browser: { open: async opts => browserOpened.push(opts.url) } } },
    open: () => { throw new Error("window.open is dead in the WebView"); }
  });
  const link = api.externalLink(url, "github.com/ARJ-CODEX/secureforge");
  assert.equal(link.attrs.href, url, "href kept for copy/right-click");
  assert.equal(link.attrs.rel, "noopener noreferrer");
  assert.equal(link.attrs.class, "", "no literal 'undefined' class from h()");
  assert.equal(api.externalLink(url, "Sponsor", "btn primary").attrs.class,
    "btn primary", "sponsor button class kept");
  let event = click(link.attrs.onclick);
  await tick();
  assert.equal(event.defaultPrevented, true, "plain click is intercepted");
  assert.deepEqual(browserOpened, [url]);
  assert.deepEqual(toasts, []);
  // Windows desktop bridge and plain browser keep working.
  const external = [];
  ({ api } = runShell({ SecureForgeDesktop: { openExternal: u => external.push(u) } }));
  click(api.externalLink(url, "x").attrs.onclick); await tick();
  assert.deepEqual(external, [url]);
  const windowOpened = [];
  ({ api } = runShell({ open: (u, t, f) => windowOpened.push([u, t, f]) }));
  click(api.externalLink(url, "x").attrs.onclick); await tick();
  assert.deepEqual(windowOpened, [[url, "_blank", "noopener,noreferrer"]]);
  // Modified clicks keep the browser's own behavior.
  event = click(api.externalLink(url, "x").attrs.onclick, { ctrlKey: true });
  await tick();
  assert.equal(event.defaultPrevented, false);
  assert.equal(windowOpened.length, 1, "ctrl-click not intercepted");
  // https only for static links: http/javascript never reach the opener.
  for (const bad of ["http://example.com/", "javascript:alert(1)"]) {
    const run = runShell({ open: () => { throw new Error("must not open"); } });
    event = click(run.api.externalLink(bad, "x").attrs.onclick);
    await tick();
    assert.equal(event.defaultPrevented, true, bad + " intercepted");
    assert.equal(run.toasts.length, 1, bad + " refused plainly");
    assert.match(run.toasts[0][0], /Could not open the website/);
  }
  // Item Open is unchanged: an http item website still opens.
  const httpOpened = [];
  ({ api } = runShell({ open: u => httpOpened.push(u) }));
  await api.openWebsite("http://example.com/login");
  assert.deepEqual(httpOpened, ["http://example.com/login"]);
  // The one remaining static anchor (issues page) is wired; duplicate
  // repo text links were removed in favour of the A.R.J icon links.
  const app = read("app.js"), index = read("index.html");
  assert.ok(!index.includes("github.com/ARJ-CODEX/secureforge"),
    "no duplicate repo text link on the lock screen");
  assert.match(app, /\$\$\("a\[data-external-link\]"\)\.forEach\(a =>\s*a\.addEventListener\("click", externalClick\(a\.href\)\)\)/,
    "static external links wired at startup");
  assert.equal((app.match(/externalLink\(/g) || []).length, 2,
    "helper plus the issues-page call site");
  assert.doesNotMatch(app, /h\("a", \{[^}]*href: "https:/,
    "no plain static https anchor left in app.js");
  assert.match(read("sw.js"), /secureforge-v16/, "shell change bumps the cache");
});

test("B2: cancelled Android share delete retries like the success path", async () => {
  const run = async deleteFailures => {
    const timers = [];
    let deleteAttempts = 0;
    const { api, sandbox } = runShell({
      Capacitor: { isNativePlatform: () => true, Plugins: {
        Filesystem: {
          writeFile: async () => ({ uri: "file:///cache/export.json" }),
          deleteFile: async () => {
            deleteAttempts++;
            if (deleteAttempts <= deleteFailures) throw new Error("busy");
          }
        },
        Share: { share: async () => { throw new Error("cancelled"); } }
      } },
      open: () => { throw new Error("unused"); }
    }, timers);
    const ok = await api.download("secureforge-export.json", "{}", "application/json");
    return { ok, timers, sandbox, attempts: () => deleteAttempts };
  };
  // Fails twice, succeeds on the third attempt: retries are scheduled.
  let r = await run(2);
  assert.equal(r.ok, false, "cancelled share still reports no export");
  assert.equal(r.attempts(), 1, "first delete attempt is immediate");
  assert.equal(r.sandbox.sharingFile, false, "share guard released");
  assert.deepEqual(r.timers.map(t => t[1]), [15000], "retry scheduled, not abandoned");
  r.timers[0][0](); await tick();
  assert.equal(r.attempts(), 2, "second attempt runs");
  assert.deepEqual(r.timers.map(t => t[1]), [15000, 15000]);
  r.timers[1][0](); await tick();
  assert.equal(r.attempts(), 3, "third attempt runs and succeeds");
  assert.equal(r.timers.length, 2, "no retry after success");
  // Always failing: exactly three attempts, then it stops.
  r = await run(99);
  while (r.timers.length) { const [fn] = r.timers.shift(); fn(); await tick(); }
  assert.equal(r.attempts(), 3, "retry path caps at three attempts");
  assert.equal(r.timers.length, 0, "no timer leaks after the cap");
});

test("B3: bare-array common export keeps credentials like {items}", () => {
  const list = [
    { name: "Mail", favorite: true, notes: "main",
      login: { username: "user@example.com", password: "s3cret!",
        uris: [{ uri: "https://mail.example.com" }],
        totp: "otpauth://totp/Mail:user?secret=JBSWY3DPEHPK3PXP&issuer=Mail&digits=7&period=60&algorithm=SHA256" } },
    { name: "Bad link", login: { username: "u2", password: "p2",
      totp: "otpauth://totp/X?secret=not!base32" } },
    { name: "Bad secret", login: { username: "u3", password: "p3",
      totp: "not!base32" } },
    { title: "Own shape", type: "login", username: "u4", password: "p4" }
  ];
  const bare = Core.parsePlainImportReport(JSON.stringify(list));
  const wrapped = Core.parsePlainImportReport(JSON.stringify({ items: list }));
  const strip = items => items.map(({ id, createdAt, updatedAt, ...rest }) => rest);
  assert.deepEqual(strip(bare.items), strip(wrapped.items),
    "bare array and {items} import identically");
  assert.equal(bare.droppedTotpSecrets, 2,
    "unreadable otpauth link and invalid secret both counted");
  assert.equal(bare.droppedTotpSecrets, wrapped.droppedTotpSecrets);
  const mail = bare.items[0];
  assert.equal(mail.title, "Mail");
  assert.equal(mail.type, "login");
  assert.equal(mail.username, "user@example.com", "username not lost");
  assert.equal(mail.password, "s3cret!", "password not lost");
  assert.equal(mail.url, "https://mail.example.com/");
  assert.equal(mail.totpSecret, "JBSWY3DPEHPK3PXP");
  assert.equal(mail.totpIssuer, "Mail");
  assert.equal(mail.digits, 7);
  assert.equal(mail.period, 60);
  assert.equal(mail.algorithm, "SHA-256");
  assert.equal(mail.favorite, true);
  assert.equal(mail.notes, "main");
  assert.equal(bare.items[1].password, "p2", "login kept when its code drops");
  assert.equal(bare.items[1].totpSecret, "");
  assert.equal(bare.items[3].password, "p4", "SecureForge shape still imports");
  // Nested over-long credentials are refused plainly, not truncated.
  assert.throws(() => Core.parsePlainImportReport(JSON.stringify([
    { name: "Long", login: { username: "u", password: "x".repeat(1025) } }
  ])), /password longer than 1024 characters; nothing was imported/);
});

test("B4: programmatic reveal syncs the Show/Hide toggle label", () => {
  const app = read("app.js");
  const start = app.indexOf("function syncPasswordToggle(");
  const end = app.indexOf("// Wrap a password input", start);
  assert.ok(start > 0 && end > start);
  const sandbox = {};
  vm.createContext(sandbox);
  vm.runInContext(app.slice(start, end) +
    "\n;this.__sync = syncPasswordToggle;", sandbox);
  const btn = { textContent: "Show", attrs: {},
    setAttribute(k, v) { this.attrs[k] = v; } };
  const input = { type: "text",
    parentElement: { querySelector: sel =>
      sel === "[data-password-toggle]" ? btn : null } };
  sandbox.__sync(input);
  assert.equal(btn.textContent, "Hide", "revealed password offers Hide");
  assert.equal(btn.attrs["aria-pressed"], "true");
  input.type = "password";
  sandbox.__sync(input);
  assert.equal(btn.textContent, "Show");
  assert.equal(btn.attrs["aria-pressed"], "false");
  sandbox.__sync({ type: "text", parentElement: null }); // no toggle: no throw
  sandbox.__sync(null);
  // Both programmatic reveal sites call it, and the toggle is marked.
  assert.match(app, /"data-password-toggle": "", "aria-pressed": "false"/,
    "editor toggle is identifiable and starts unpressed");
  const generate = app.slice(app.indexOf("⚡ Generate"), app.indexOf("⚡ Generate") + 320);
  assert.match(generate, /pwInput\.type = "text"; syncPasswordToggle\(pwInput\);/,
    "editor Generate syncs the label");
  const use = app.slice(app.indexOf("Use in new login"),
    app.indexOf("Use in new login") + 320);
  assert.match(use, /pw\.type = "text"; syncPasswordToggle\(pw\);/,
    "generator Use in new login syncs the label");
});
