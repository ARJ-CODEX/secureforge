/* SecureForge tests. Copyright (c) A.R.J. All rights reserved. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

const require = createRequire(import.meta.url);
const Core = require("../core.js");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = name => fs.readFileSync(path.join(root, name), "utf8");
const FAST = { iterations: 100000 }; // minimum accepted; production uses 600,000

test("KDF default follows OWASP PBKDF2-HMAC-SHA256 guidance", () => {
  assert.equal(Core.KDF_ITERATIONS, 600000);
});

test("vault encrypt/decrypt round-trip preserves items and settings", async () => {
  const vault = Core.emptyVault();
  vault.items.push(Core.normalizeItem({ title: "Email", username: "a@example.com",
    password: "correct horse battery staple", url: "https://example.com",
    totpSecret: "JBSWY3DPEHPK3PXP", category: "Email", favorite: true }));
  vault.settings.autoLockMinutes = 10;
  const { envelope } = await Core.encryptVault(vault, "master-passphrase-123", FAST);
  assert.equal(envelope.format, "secureforge-vault");
  assert.equal(envelope.kdf.name, "PBKDF2");
  assert.equal(envelope.cipher.name, "AES-GCM");
  assert.ok(!JSON.stringify(envelope).includes("correct horse"), "ciphertext must not leak plaintext");
  assert.ok(!JSON.stringify(envelope).includes("a@example.com"));
  const { vault: back } = await Core.decryptVault(envelope, "master-passphrase-123");
  assert.equal(back.items.length, 1);
  assert.equal(back.items[0].password, "correct horse battery staple");
  assert.equal(back.items[0].favorite, true);
  assert.equal(back.settings.autoLockMinutes, 10);
});

test("wrong password and tampered ciphertext are rejected", async () => {
  const { envelope } = await Core.encryptVault(Core.emptyVault(), "right-password-123", FAST);
  await assert.rejects(() => Core.decryptVault(envelope, "wrong-password-123"), /Wrong master password/);
  const tampered = JSON.parse(JSON.stringify(envelope));
  const ct = Buffer.from(tampered.ciphertext, "base64");
  ct[0] ^= 0xff; tampered.ciphertext = ct.toString("base64");
  await assert.rejects(() => Core.decryptVault(tampered, "right-password-123"), /Wrong master password|damaged/);
  const tamperedIv = JSON.parse(JSON.stringify(envelope));
  tamperedIv.cipher.iv = Buffer.alloc(12, 7).toString("base64");
  await assert.rejects(() => Core.decryptVault(tamperedIv, "right-password-123"));
});

test("every save uses a fresh IV; salt is 32 random bytes", async () => {
  const vault = Core.emptyVault();
  const a = await Core.encryptVault(vault, "password-123456", FAST);
  const b = await Core.encryptVault(vault, null, { key: a.key, salt: a.salt, iterations: a.iterations });
  assert.notEqual(a.envelope.cipher.iv, b.envelope.cipher.iv);
  assert.equal(Buffer.from(a.envelope.kdf.salt, "base64").length, 32);
  assert.equal(Buffer.from(a.envelope.cipher.iv, "base64").length, 12);
  const c = await Core.encryptVault(vault, "password-123456", FAST);
  assert.notEqual(a.envelope.kdf.salt, c.envelope.kdf.salt);
});

test("hostile envelopes are rejected before key derivation", async () => {
  const { envelope } = await Core.encryptVault(Core.emptyVault(), "password-123456", FAST);
  const cases = [
    null, [], "x", { format: "other", version: 1 },
    { ...envelope, version: 99 },
    { ...envelope, kdf: { ...envelope.kdf, iterations: 999999999 } }, // DoS guard
    { ...envelope, kdf: { ...envelope.kdf, iterations: 10 } },
    { ...envelope, kdf: { ...envelope.kdf, hash: "SHA-1" } },
    { ...envelope, cipher: { name: "AES-CBC", iv: envelope.cipher.iv } },
    { ...envelope, cipher: { name: "AES-GCM", iv: "!!not-base64!!" } },
    { ...envelope, ciphertext: "AAAA" },
    { ...envelope, kdf: { ...envelope.kdf, salt: Buffer.alloc(4).toString("base64") } }
  ];
  for (const bad of cases) assert.throws(() => Core.validateEnvelope(bad), undefined, JSON.stringify(bad)?.slice(0, 80));
});

test("change of master password re-encrypts under a fresh salt", async () => {
  const vault = Core.emptyVault();
  vault.items.push(Core.normalizeItem({ title: "Note", type: "note", notes: "secret" }));
  const first = await Core.encryptVault(vault, "old-password-1234", FAST);
  const second = await Core.encryptVault(vault, "new-password-5678", FAST);
  assert.notEqual(first.envelope.kdf.salt, second.envelope.kdf.salt);
  await assert.rejects(() => Core.decryptVault(second.envelope, "old-password-1234"));
  const { vault: back } = await Core.decryptVault(second.envelope, "new-password-5678");
  assert.equal(back.items[0].notes, "secret");
});

test("TOTP matches RFC 6238 Appendix B test vectors", async () => {
  // SHA-1 secret is the ASCII string "12345678901234567890".
  const secret = new TextEncoder().encode("12345678901234567890");
  const vectors = [
    [59, "94287082"], [1111111109, "07081804"], [1111111111, "14050471"],
    [1234567890, "89005924"], [2000000000, "69279037"], [20000000000, "65353130"]
  ];
  for (const [time, expected] of vectors) {
    const r = await Core.totpCode(secret, { digits: 8, period: 30, algorithm: "SHA-1", timeMs: time * 1000 });
    assert.equal(r.code, expected, "time " + time);
  }
  const sha256Secret = new TextEncoder().encode("12345678901234567890123456789012");
  const r256 = await Core.totpCode(sha256Secret, { digits: 8, algorithm: "SHA-256", timeMs: 59000 });
  assert.equal(r256.code, "46119246");
  const sha512Secret = new TextEncoder().encode("1234567890123456789012345678901234567890123456789012345678901234");
  const r512 = await Core.totpCode(sha512Secret, { digits: 8, algorithm: "SHA-512", timeMs: 59000 });
  assert.equal(r512.code, "90693936");
});

test("Base32 secrets and otpauth links are parsed and validated", async () => {
  assert.deepEqual([...Core.base32Decode("JBSWY3DPEHPK3PXP")],
    [72, 101, 108, 108, 111, 33, 0xde, 0xad, 0xbe, 0xef]); // "Hello!" + DEADBEEF
  assert.throws(() => Core.base32Decode("not!base32"), /Base32/);
  assert.throws(() => Core.base32Decode(""), /Base32/);
  const item = Core.parseOtpauth("otpauth://totp/Issuer:account%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=Issuer&digits=8&period=60&algorithm=SHA256");
  assert.equal(item.type, "totp");
  assert.equal(item.digits, 8); assert.equal(item.period, 60); assert.equal(item.algorithm, "SHA-256");
  assert.throws(() => Core.parseOtpauth("otpauth://hotp/x?secret=JBSWY3DPEHPK3PXP"), /totp/);
  assert.throws(() => Core.parseOtpauth("https://example.com"), /totp/);
  const r = await Core.totpCode("JBSWY3DPEHPK3PXP", { timeMs: 59000 });
  assert.match(r.code, /^\d{6}$/);
  assert.equal(r.secondsLeft, 1);
});

test("generator honors length, classes, and ambiguous exclusion", () => {
  for (let i = 0; i < 200; i++) {
    const pw = Core.generatePassword({ length: 24, symbols: true });
    assert.equal(pw.length, 24);
    assert.match(pw, /[a-z]/); assert.match(pw, /[A-Z]/);
    assert.match(pw, /[0-9]/); assert.match(pw, /[^A-Za-z0-9]/);
    assert.doesNotMatch(pw, /[iloILO01]/);
  }
  assert.equal(Core.generatePassword({ length: 4 }).length, 8);
  assert.equal(Core.generatePassword({ length: 999 }).length, 128);
  const samples = new Set(Array.from({ length: 100 }, () => Core.generatePassword({ length: 20 })));
  assert.ok(samples.size > 95, "generator output must be unpredictable");
  const phrase = Core.generatePassphrase(5, "-", true, true);
  assert.equal(phrase.split("-").length, 6);
  assert.match(phrase, /^[A-Z]/);
});

test("strength estimation is monotonic and flags common passwords", () => {
  assert.ok(Core.entropyBits("aB3!xY9#mQ2$") > Core.entropyBits("abc123"));
  assert.ok(Core.entropyBits("password123456") <= 20);
  assert.equal(Core.strengthLabel(10), "Weak");
  assert.equal(Core.strengthLabel(130), "Excellent");
});

test("hostile items are normalized, capped, and de-duplicated", () => {
  const vault = Core.normalizeVault({ items: [
    { id: "same", title: "<script>alert(1)</script>", type: "evil", url: "javascript:alert(1)",
      username: 42, password: "x".repeat(5000), category: "c".repeat(200) },
    { id: "same", title: "Second", url: "https://user:pass@example.com/" },
    { title: "" }, null, "junk", [],
    ...Array.from({ length: 6000 }, (_, i) => ({ title: "Bulk " + i }))
  ], settings: { autoLockMinutes: 999, clipboardSeconds: -5, lockOnHide: "yes", sort: "evil" } });
  assert.ok(vault.items.length <= Core.LIMITS.items);
  assert.equal(new Set(vault.items.map(i => i.id)).size, vault.items.length);
  assert.equal(vault.items[0].url, "");
  assert.equal(vault.items[0].username, "");
  assert.equal(vault.items[0].password.length, Core.LIMITS.password);
  assert.equal(vault.items[1].url, "");
  assert.equal(vault.settings.autoLockMinutes, 5);
  assert.equal(vault.settings.clipboardSeconds, 30);
  assert.throws(() => Core.normalizeVault(null));
  assert.throws(() => Core.normalizeVault([]));
});

test("plain import accepts JSON/CSV shapes and rejects hostile files", () => {
  const json = JSON.stringify({ items: [{ title: "A", username: "u", password: "p", url: "https://a.example" }] });
  assert.equal(Core.parsePlainImport(json)[0].title, "A");
  const common = JSON.stringify({ items: [{ name: "B", favorite: true, notes: "n",
    login: { username: "u2", password: "p2", uris: [{ uri: "https://b.example" }], totp: "JBSWY3DPEHPK3PXP" } }] });
  const imported = Core.parsePlainImport(common)[0];
  assert.equal(imported.title, "B"); assert.equal(imported.totpSecret, "JBSWY3DPEHPK3PXP");
  const csv = 'title,username,password,url,notes,category,totp\r\n"Site, Inc","u""q",p,https://c.example,"line1\nline2",Work,JBSWY3DPEHPK3PXP\r\n';
  const csvItem = Core.parsePlainImport(csv)[0];
  assert.equal(csvItem.title, "Site, Inc"); assert.equal(csvItem.username, 'u"q');
  assert.equal(csvItem.notes, "line1\nline2");
  assert.throws(() => Core.parsePlainImport(""), /empty/);
  assert.throws(() => Core.parsePlainImport("{broken"), /not valid JSON/);
  assert.throws(() => Core.parsePlainImport("x".repeat(Core.LIMITS.importBytes + 1)), /too large/);
  assert.throws(() => Core.parsePlainImport("a,b\n1,2"), /title or name/);
  assert.throws(() => Core.parsePlainImport(JSON.stringify({ items: [{ title: "" }] })), /No valid items/);
});

test("CSV export round-trips through import", () => {
  const items = [Core.normalizeItem({ title: 'Quote "Site"', username: "u", password: "p,1",
    url: "https://d.example", notes: "a\nb", category: "Work", favorite: true })];
  const back = Core.parsePlainImport(Core.toCsv(items));
  assert.equal(back[0].title, 'Quote "Site"');
  assert.equal(back[0].password, "p,1");
  assert.equal(back[0].notes, "a\nb");
});

test("search, filters, and sorting behave", () => {
  const items = [
    Core.normalizeItem({ title: "Bank", username: "alice", category: "Finance", favorite: true }),
    Core.normalizeItem({ title: "Mail", username: "bob@example.com", category: "Email" }),
    Core.normalizeItem({ title: "Codes", type: "totp", totpSecret: "JBSWY3DPEHPK3PXP", totpIssuer: "Bank" })
  ];
  assert.equal(Core.searchItems(items, "bank", {}).length, 2);
  assert.equal(Core.searchItems(items, "", { favoritesOnly: true }).length, 1);
  assert.equal(Core.searchItems(items, "", { type: "totp" }).length, 1);
  assert.equal(Core.searchItems(items, "", { category: "Email" })[0].title, "Mail");
  assert.equal(Core.sortItems(items, "title")[0].title, "Bank"); // favorite first
});

test("large vault (2,000 items) encrypts, decrypts, and searches fast", async () => {
  const vault = Core.emptyVault();
  for (let i = 0; i < 2000; i++)
    vault.items.push(Core.normalizeItem({ title: "Account " + i, username: "user" + i,
      password: "pw-" + i, category: "Bulk" }));
  const t0 = Date.now();
  const { envelope } = await Core.encryptVault(vault, "bulk-password-123", FAST);
  const { vault: back } = await Core.decryptVault(envelope, "bulk-password-123");
  assert.equal(back.items.length, 2000);
  assert.equal(Core.searchItems(back.items, "account 1999", {}).length, 1);
  assert.ok(Date.now() - t0 < 15000, "bulk vault operation too slow");
});

test("app shell: CSP, no user-HTML injection, installable metadata", () => {
  const html = read("index.html"), app = read("app.js");
  assert.match(html, /Content-Security-Policy/);
  assert.match(html, /manifest\.webmanifest/);
  assert.match(html, /apple-touch-icon\.png/);
  assert.doesNotMatch(app, /\.innerHTML\s*=/, "user data must never be injected as HTML");
  assert.doesNotMatch(app, /document\.write|eval\(|new Function/);
  const manifest = JSON.parse(read("manifest.webmanifest"));
  assert.equal(manifest.display, "standalone");
  const sizes = manifest.icons.map(i => i.sizes + ":" + i.purpose);
  assert.ok(sizes.includes("192x192:any") && sizes.includes("512x512:any") && sizes.includes("512x512:maskable"));
  for (const icon of manifest.icons) assert.ok(fs.existsSync(path.join(root, icon.src)), icon.src);
  for (const f of ["icon.svg", "favicon.ico", "apple-touch-icon.png", "build/icon.ico", "build/icon.png",
                   "docs/icon-framing-proof.png", "GUIDE.md", "README.md", "LICENSE", "CHANGELOG.md",
                   "docs/RESEARCH.md", "docs/LESSONS_LEARNED.md", "capacitor.config.json",
                   "desktop/main.js", "desktop/preload.js",
                   ".github/workflows/android.yml", ".github/workflows/windows.yml", ".github/workflows/ci.yml"])
    assert.ok(fs.existsSync(path.join(root, f)), "missing " + f);
});

test("icons are PNGs of the declared size with transparent corners", () => {
  const pngSize = name => {
    const buf = fs.readFileSync(path.join(root, name));
    assert.equal(buf.toString("ascii", 1, 4), "PNG", name);
    return [buf.readUInt32BE(16), buf.readUInt32BE(20)];
  };
  assert.deepEqual(pngSize("icon-192.png"), [192, 192]);
  assert.deepEqual(pngSize("icon-512.png"), [512, 512]);
  assert.deepEqual(pngSize("icon-maskable-512.png"), [512, 512]);
  assert.deepEqual(pngSize("apple-touch-icon.png"), [180, 180]);
  const ico = fs.readFileSync(path.join(root, "favicon.ico"));
  assert.equal(ico.readUInt16LE(0), 0); assert.equal(ico.readUInt16LE(2), 1);
  assert.ok(ico.readUInt16LE(4) >= 5, "ICO must contain multiple sizes");
  // Decode icon-512.png (8-bit RGBA) and verify the brand icon rules pixel by pixel:
  // transparent outside the frame and no white or off-white anywhere.
  const buf = fs.readFileSync(path.join(root, "icon-512.png"));
  const idat = [];
  for (let off = 8; off < buf.length;) {
    const len = buf.readUInt32BE(off), type = buf.toString("ascii", off + 4, off + 8);
    if (type === "IDAT") idat.push(buf.subarray(off + 8, off + 8 + len));
    off += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const W = 512, stride = W * 4, px = Buffer.alloc(stride * W);
  for (let y = 0; y < W; y++) {
    const filter = raw[y * (stride + 1)], row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= 4 ? px[y * stride + x - 4] : 0;
      const b = y > 0 ? px[(y - 1) * stride + x] : 0;
      const c = x >= 4 && y > 0 ? px[(y - 1) * stride + x - 4] : 0;
      let v = row[x];
      if (filter === 1) v += a; else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      px[y * stride + x] = v & 0xff;
    }
  }
  const alphaAt = (x, y) => px[(y * W + x) * 4 + 3];
  for (const [x, y] of [[0, 0], [W - 1, 0], [0, W - 1], [W - 1, W - 1], [8, 8], [W - 9, W - 9]])
    assert.equal(alphaAt(x, y), 0, `corner ${x},${y} must be transparent outside the frame`);
  assert.equal(alphaAt(W >> 1, W >> 1), 255, "icon center must be opaque");
  for (let i = 0; i < px.length; i += 4)
    assert.ok(!(px[i + 3] > 200 && px[i] > 235 && px[i + 1] > 235 && px[i + 2] > 235),
      "icon must contain no white or off-white pixels");
  // Framing law: the any-purpose framed icon lies inside a full-canvas
  // circle mask so no launcher crops it, edges transparent. The maskable
  // icon is a separate opaque full-bleed render (artwork inside the
  // 66/108 safe circle); pixel opacity is asserted in permanent-tests.
  assert.ok(!buf.equals(fs.readFileSync(path.join(root, "icon-maskable-512.png"))),
    "maskable icon must be the opaque full-bleed render, not the transparent any-purpose icon");
  let cropped = 0;
  for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
    const dx = x + 0.5 - W / 2, dy = y + 0.5 - W / 2;
    if (alphaAt(x, y) > 10 && dx * dx + dy * dy > (W / 2) * (W / 2)) cropped++;
    if (x === 0 || y === 0 || x === W - 1 || y === W - 1)
      assert.equal(alphaAt(x, y), 0, `edge ${x},${y} must be transparent`);
  }
  assert.equal(cropped, 0, "circle launcher mask must not crop the complete icon");
  // The SVG master carries the same vault/shield/keyhole fusion and no white.
  const svg = read("icon.svg");
  for (const id of ["shield", "vault-ring", "vault-spokes", "locking-bolts", "keyhole"])
    assert.match(svg, new RegExp(`id="${id}"`), `icon.svg missing #${id}`);
  assert.doesNotMatch(svg, /(fill|stroke|stop-color)="(white|#fff)/i, "icon.svg must contain no white");
});

test("Windows shell is hardened and packaging targets NSIS + portable", () => {
  const main = read("desktop/main.js"), preload = read("desktop/preload.js");
  assert.match(main, /contextIsolation: true/);
  assert.match(main, /nodeIntegration: false/);
  assert.match(main, /sandbox: true/);
  assert.match(main, /requestSingleInstanceLock/);
  assert.match(main, /setWindowOpenHandler/);
  assert.doesNotMatch(preload, /ipcRenderer\.send\(|exposeInMainWorld\("electron"/);
  const pkg = JSON.parse(read("package.json"));
  assert.deepEqual(pkg.build.win.target, ["nsis", "portable"]);
  assert.equal(pkg.build.nsis.oneClick, false);
  assert.equal(pkg.author, "A.R.J");
  const cap = JSON.parse(read("capacitor.config.json"));
  assert.equal(cap.appId, "com.arj.secureforge");
  assert.equal(cap.webDir, "www");
  assert.equal(cap.server.cleartext, false);
});

test("brand and license rules hold across the repository", () => {
  const license = read("LICENSE");
  assert.match(license, /A\.R\.J Proprietary License/);
  assert.doesNotMatch(license, /MIT License/);
  const readme = read("README.md");
  assert.match(readme, /Android/); assert.match(readme, /Windows/);
  assert.match(readme, /A\.R\.J/);
  assert.doesNotMatch(readme, new RegExp("\\b" + "AR" + "JO\\b"), "FORGE app must not carry the other brand");
});

test("ownership: only A.R.J is credited; repository URL is present", () => {
  const repo = "https://github.com/ARJ-CODEX/secureforge";
  const pkg = JSON.parse(read("package.json"));
  assert.equal(pkg.author, "A.R.J");
  assert.equal(pkg.homepage, repo);
  assert.equal(pkg.repository.url, repo + ".git");
  for (const f of ["README.md", "GUIDE.md", "guide.js", "LICENSE"])
    assert.ok(read(f).includes("github.com/ARJ-CODEX/secureforge"), f + " links the repository");
  assert.ok(!read("index.html").includes("github.com/ARJ-CODEX/secureforge"),
    "no duplicate repo text link in the shell; the A.R.J icons carry the links");
  // Menu-only A.R.J links: exactly one set, built in app.js for the Pro
  // panel support box; none in the shell (rail/bottom nav, lock, footer).
  const shell = read("index.html"), appJs = read("app.js");
  assert.ok(appJs.includes("https://arj-donate.pages.dev"), "coffee donate icon link");
  assert.ok(appJs.includes("https://arj-apps.pages.dev"), "apps home icon link");
  assert.ok(appJs.includes('link("https://github.com/ARJ-CODEX"'), "GitHub icon link");
  assert.equal((appJs.match(/class: "arj-links"/g) || []).length, 1, "exactly one A.R.J link set");
  assert.ok(!shell.includes("arj-links") && !shell.includes("arj-footer") &&
    !shell.includes("arj-donate.pages.dev") && !shell.includes("arj-apps.pages.dev"),
    "no A.R.J icons/footer in the shell in any state");
  assert.ok(!read("style.css").includes(".arj-footer"), "no footer strip styles");
  assert.match(read("index.html"), /<meta name="author" content="A\.R\.J">/);
  // No third-party product/creator credits in user-facing or research docs.
  const banned = /Bitwarden|1Password|KeePass|Proton Pass|LastPass|Dashlane/;
  for (const f of ["README.md", "GUIDE.md", "guide.js", "docs/RESEARCH.md", "app.js", "index.html"])
    assert.doesNotMatch(read(f), banned, f + " must not credit other products");
});

test("usability: first-run and empty-state affordances exist in the shell", () => {
  const app = read("app.js"), guide = read("guide.js");
  assert.match(app, /Create your vault/);
  assert.match(app, /passwordField\(pw, "master password"\)/); // Show/Hide toggle
  assert.match(app, /Passwords match\./);                       // live match feedback
  assert.match(app, /Add your first item/);
  assert.match(app, /startCard\(.*Two-factor code/s);           // three clear choices
  assert.match(app, /Add a two-factor code for this login/);    // hidden until asked
  assert.match(app, /Advanced code settings/);
  assert.match(app, /Fill from link/);
  assert.ok(app.indexOf('"Encrypted backup"') < app.indexOf('"Locking & clipboard"'),
    "Security puts encrypted backup first");
  assert.match(guide, /Quick start/);
});

test("Pro license keys validate locally by format and checksum only", () => {
  const key = Core.formatLicenseKey("ABCD2345EFGH");
  assert.match(key, /^SFPRO-[A-HJ-NP-Z2-9]{4}(-[A-HJ-NP-Z2-9]{4}){3}$/);
  const ok = Core.validateLicenseKey("  " + key.toLowerCase() + " ");
  assert.equal(ok.ok, true);
  assert.equal(ok.normalized, key);
  assert.equal(ok.last4, key.slice(-4));
  assert.match(ok.fingerprint, /^[0-9a-f]{16}$/);
  // Mistyped checksum, wrong prefix, confusing characters, junk, oversize.
  const bad = key.slice(0, -1) + (key.endsWith("A") ? "B" : "A");
  assert.equal(Core.validateLicenseKey(bad).ok, false);
  assert.equal(Core.validateLicenseKey("XXXX-ABCD-2345-EFGH-9W3Q").ok, false);
  assert.equal(Core.validateLicenseKey("SFPRO-ABCD-2345-EFGI-9W3Q").ok, false); // I never used
  assert.equal(Core.validateLicenseKey("SFPRO-ABCD-2345-EFG0-9W3Q").ok, false); // 0 never used
  assert.equal(Core.validateLicenseKey("").ok, false);
  assert.equal(Core.validateLicenseKey(null).ok, false);
  assert.equal(Core.validateLicenseKey("SFPRO-" + "A".repeat(200)).ok, false);
  assert.throws(() => Core.formatLicenseKey("short"));
});

test("entitlements: free by default, pro only from well-formed local state", () => {
  const free = Core.entitlementsFor(null);
  assert.equal(free.plan, "free"); assert.equal(free.isPro, false);
  assert.ok(Object.values(free.features).every(v => v === false));
  assert.deepEqual(Object.keys(free.features).sort(),
    Core.PRO_FEATURES.map(f => f.id).sort());
  const key = Core.validateLicenseKey(Core.formatLicenseKey("WXYZ6789KLMN"));
  const state = { plan: "pro", status: "active-local", keyLast4: key.last4,
    keyFingerprint: key.fingerprint, activatedAt: 1700000000000 };
  const pro = Core.entitlementsFor(state);
  assert.equal(pro.plan, "pro"); assert.equal(pro.isPro, true);
  assert.ok(Object.values(pro.features).every(v => v === true));
  // Hostile / malformed restored state falls back to Free, never throws.
  for (const hostile of [{ plan: "pro" }, { plan: "pro", status: "active-local",
      keyLast4: "<script>", keyFingerprint: "x" },
    { plan: "pro", status: "active-local", keyLast4: "ABCD",
      keyFingerprint: "zzzzzzzzzzzzzzzz" }, "pro", 42, [state],
    { plan: "pro", status: "active-local", keyLast4: "ABCD",
      keyFingerprint: "0123456789abcdef", activatedAt: "yesterday" }]) {
    const ent = Core.entitlementsFor(hostile);
    if (hostile && hostile.activatedAt === "yesterday") assert.equal(ent.isPro, true);
    else assert.equal(ent.isPro, false, JSON.stringify(hostile));
  }
  assert.equal(Core.normalizeLicenseState(state).activatedAt, 1700000000000);
});

test("license state round-trips inside the encrypted vault; old vaults default free", async () => {
  const vault = Core.emptyVault();
  assert.equal(vault.settings.license.plan, "free");
  const key = Core.validateLicenseKey(Core.formatLicenseKey("QRST3456UVWX"));
  vault.settings.license = { plan: "pro", status: "active-local",
    keyLast4: key.last4, keyFingerprint: key.fingerprint, activatedAt: 1700000000000 };
  const { envelope } = await Core.encryptVault(vault, "correct horse battery staple", {});
  assert.ok(!JSON.stringify(envelope).includes(key.normalized), "full key never at rest");
  const back = await Core.decryptVault(envelope, "correct horse battery staple");
  assert.equal(Core.entitlementsFor(back.vault.settings.license).isPro, true);
  // Pre-Pro vault shape (no license field) still normalizes to Free.
  const legacy = Core.normalizeVault({ version: 1, items: [],
    settings: { autoLockMinutes: 5, clipboardSeconds: 30, lockOnHide: true, sort: "title" } });
  assert.equal(legacy.settings.license.plan, "free");
});

test("Pro/Support honesty: donate icon only, no invented payment details", () => {
  assert.equal(Core.SUPPORT_CONFIG.sponsorUrl, null);
  assert.equal(Core.SUPPORT_CONFIG.cryptoGatewayUrl, null);
  assert.deepEqual(Core.SUPPORT_CONFIG.cryptoWallets, []);
  const app = read("app.js"), guide = read("guide.js");
  assert.match(app, /Pro is not on sale in this build/);
  assert.match(app, /cannot verify a purchase/);
  assert.match(app, /coffee \(donate\) icon/);
  assert.match(app, /official donate page/);
  assert.doesNotMatch(app, /not configured yet|disabled placeholders/);
  assert.match(app, /Free is the complete vault|complete vault/);
  assert.match(guide, /Pro, license key, and support/);
  assert.match(read("GUIDE.md"), /## Pro, license key, and support/);
  assert.match(read("README.md"), /Pro is prepared, not sold/);
  // No wallet-looking addresses or checkout links anywhere user-facing.
  for (const f of ["app.js", "core.js", "guide.js", "README.md", "GUIDE.md", "index.html"]) {
    const text = read(f);
    assert.doesNotMatch(text, /\b(bc1|tb1)[ac-hj-np-z02-9]{20,}\b/i, f);
    assert.doesNotMatch(text, /\b0x[0-9a-fA-F]{40}\b/, f);
    assert.doesNotMatch(text.replace(/No Pro checkout is configured/gi, ""), /checkout|buy now|pay now/i, f);
  }
  assert.match(read("index.html"), /data-view="pro"/);
  assert.match(read("index.html"), /id="panel-pro"/);
});

test("version 2 envelopes authenticate header fields; version 1 still decrypts", async () => {
  const vault = Core.emptyVault();
  vault.items.push(Core.normalizeItem({ title: "Note", type: "note", notes: "secret" }));
  const { envelope } = await Core.encryptVault(vault, "master-passphrase-123", FAST);
  assert.equal(envelope.version, 2);
  for (const mutate of [
    e => { e.createdAt += 1000; },
    e => { e.kdf.iterations += 1; },
    e => { e.version = 1; }
  ]) {
    const tampered = JSON.parse(JSON.stringify(envelope)); mutate(tampered);
    await assert.rejects(() => Core.decryptVault(tampered, "master-passphrase-123"));
  }
  // Hand-built legacy version 1 envelope (no AAD) remains readable.
  const salt = crypto.getRandomValues(new Uint8Array(32));
  const key = await Core.deriveKey("master-passphrase-123", salt, 100000);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key,
    new TextEncoder().encode(JSON.stringify(Core.normalizeVault(vault))));
  const legacy = { format: "secureforge-vault", version: 1,
    kdf: { name: "PBKDF2", hash: "SHA-256", iterations: 100000, salt: Core.b64(salt) },
    cipher: { name: "AES-GCM", iv: Core.b64(iv) },
    ciphertext: Core.b64(new Uint8Array(ct)), createdAt: 1700000000000 };
  const back = await Core.decryptVault(legacy, "master-passphrase-123");
  assert.equal(back.vault.items[0].notes, "secret");
  // Absurd createdAt values are normalized away, not trusted.
  assert.equal(Core.validateEnvelope({ ...legacy, createdAt: -5 }).createdAt, null);
  assert.equal(Core.validateEnvelope({ ...legacy, createdAt: 99999999999999 }).createdAt, null);
});

test("master password Unicode normalization with legacy fallback", async () => {
  const nfd = "cafe\u0301-passphrase-123"; // e + combining accent
  const nfc = nfd.normalize("NFC");
  assert.notEqual(nfd, nfc);
  const { envelope } = await Core.encryptVault(Core.emptyVault(), nfd, FAST);
  await Core.decryptVault(envelope, nfc); // same passphrase, other keyboard form
  await Core.decryptVault(envelope, nfd);
});

test("strict Base32, otpauth, BOM CSV, otpauth import, CSV formula guard", () => {
  assert.throws(() => Core.base32Decode("MY======X".replace("X", "A")), /Base32/); // length 3 mod 8 class
  assert.throws(() => Core.base32Decode("MZ"), /Base32/); // non-zero leftover bits
  assert.deepEqual([...Core.base32Decode("MY")], [0x66]);
  assert.throws(() => Core.parseOtpauth("otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&algorithm=MD5"), /algorithm/);
  assert.throws(() => Core.parseOtpauth("otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&digits=5"), /digit/);
  assert.throws(() => Core.parseOtpauth("otpauth://totp/%E0%A4%A?secret=JBSWY3DPEHPK3PXP"), /label/);
  const bom = Core.parsePlainImport("\uFEFFtitle,username\nSite,alice\n");
  assert.equal(bom[0].title, "Site");
  const common = JSON.stringify({ items: [{ name: "B", login: { username: "u", password: "p",
    totp: "otpauth://totp/Issuer:u?secret=JBSWY3DPEHPK3PXP&issuer=Issuer&digits=8" } }] });
  const imported = Core.parsePlainImport(common)[0];
  assert.equal(imported.totpSecret, "JBSWY3DPEHPK3PXP"); assert.equal(imported.digits, 8);
  const csv = Core.toCsv([Core.normalizeItem({ title: "=2+2", username: "@evil", password: "p" })]);
  assert.match(csv, /'=2\+2/); assert.match(csv, /'@evil/);
  // Regression (2026-12-20 audit): leading whitespace before a formula
  // trigger must also be neutralized (some parsers trim before evaluating).
  const csvWs = Core.toCsv([{ title: " =2+2", type: "note", username: "\t@evil", password: "",
    url: "", totpSecret: "", category: "Other", favorite: false, notes: "  -2+2" }]);
  assert.match(csvWs, /' =2\+2/); assert.match(csvWs, /'\t@evil/); assert.match(csvWs, /'  -2\+2/);
});

test("summaries, local date stamp, service worker optional icons, guide rendering", () => {
  const sum = Core.summarizeItems([
    Core.normalizeItem({ title: "A", type: "login", totpSecret: "JBSWY3DPEHPK3PXP", favorite: true }),
    Core.normalizeItem({ title: "B", type: "note", notes: "x" })]);
  assert.deepEqual(sum, { total: 2, logins: 1, totp: 1, notes: 1, favorites: 1 });
  assert.equal(Core.localDateStamp(new Date(2026, 0, 5, 23, 59)), "2026-01-05");
  const sw = read("sw.js");
  assert.match(sw, /Promise\.allSettled\(OPTIONAL/);
  assert.doesNotMatch(sw, /addAll\(ASSETS\)/);
  const guide = read("guide.js");
  assert.doesNotMatch(guide, /\*\*/, "in-app guide is structured text, not raw markdown");
  const app = read("app.js");
  assert.match(app, /persistEnvelope/);
  assert.match(app, /Undo last restore\/import/);
  assert.match(app, /Restore preview/);
  assert.match(read("README.md"), /not distributed through F-Droid/);
  assert.doesNotMatch(read("README.md") + read("GUIDE.md") + guide, /unlimited logins/);
  const manifest = JSON.parse(read("manifest.webmanifest"));
  assert.ok(manifest.icons.some(i => i.src === "icon.svg"), "SVG icon in manifest for text snapshots");
});

test("entropy: guessable patterns are never rated strong", () => {
  // Regression: length x pool-size rated all of these Fair or Strong.
  for (const weak of ["aaaaaaaaaaaaaaaaaaaa", "abcabcabcabc", "abcdefghijkl",
    "P@ssw0rd2024", "iloveyou1234", "zxcvbnm12345", "Password123!",
    "qwertyuiop123", "sunshine2024", "Tr0ub4dor&3"]) {
    assert.ok(Core.entropyBits(weak) < 40, weak + " must be Weak, got " + Core.entropyBits(weak));
  }
  assert.ok(Core.entropyBits("Xk9#mQ2$vL8!pR4&") >= 90, "random mixed password stays strong");
  // A generated 5-word passphrase from the 128-word list carries about
  // 35-50 bits, not the ~180 bits a per-character estimate claimed.
  const phrase = Core.generatePassphrase(5, "-", true, true);
  assert.ok(Core.entropyBits(phrase) <= 60, "generated passphrase scored per word: " + phrase);
  assert.ok(Core.entropyBits("correct horse battery staple") >= 40);
});

test("merge: identical items kept once, newer wins, older never overwrites", () => {
  const current = [
    Core.normalizeItem({ id: "a", title: "A", password: "old", createdAt: 500, updatedAt: 1000 }),
    Core.normalizeItem({ id: "b", title: "B", password: "current", createdAt: 500, updatedAt: 5000 })];
  const same = Core.mergeVaultItems(current, current.map(i => ({ ...i })), 5000);
  assert.equal(same.items.length, 2, "re-merging the same backup adds no duplicates");
  assert.equal(same.added, 0); assert.equal(same.alreadyPresent, 2);
  const mixed = Core.mergeVaultItems(current, [
    { id: "a", title: "A", password: "newer", createdAt: 500, updatedAt: 2000 },
    { id: "b", title: "B", password: "older-backup", createdAt: 500, updatedAt: 4000 },
    { id: "c", title: "C", password: "added", createdAt: 600, updatedAt: 600 }], 5000);
  assert.equal(mixed.items.length, 3);
  assert.equal(mixed.updated, 1); assert.equal(mixed.added, 1); assert.equal(mixed.alreadyPresent, 1);
  assert.equal(mixed.items.find(i => i.id === "a").password, "newer");
  assert.equal(mixed.items.find(i => i.id === "b").password, "current", "older backup must not overwrite");
  const full = Core.mergeVaultItems(current, [
    { id: "a", title: "A", password: "newer", createdAt: 500, updatedAt: 2000 },
    { id: "z", title: "Z", createdAt: 600, updatedAt: 600 }], 2);
  assert.equal(full.updated, 1, "updates still apply at the item limit");
  assert.equal(full.skipped, 1, "new items beyond the limit are reported skipped");
});

test("undo failure, auto-lock activity, multi-tab lock, rail layout guards", () => {
  const app = read("app.js");
  assert.match(app, /undoNote\(snapshotOk\)/, "undo availability is reported honestly");
  assert.match(app, /clearUndoSnapshot\(\);\s*\n\s*return false;/, "failed snapshot clears stale undo");
  assert.match(app, /"wheel", "scroll"/, "scrolling counts as activity");
  assert.match(app, /pickingFile \|\| sharingFile\) return; \/\/ OS picker\/share sheet/, "no auto-lock during file picker or share sheet");
  assert.match(app, /addEventListener\("storage"/, "another tab locking guard present");
  const css = read("style.css");
  assert.match(css, /\.rail-btn\{flex:1 1 0;min-width:0/, "mobile rail buttons shrink instead of pushing Lock offscreen");
  assert.match(css, /overflow-wrap:anywhere/, "rail labels wrap inside their button");
  assert.match(css, /minmax\(min\(272px,100%\),1fr\)/, "grid cannot force a wider layout");
  assert.match(css, /\.rail-btns\{flex:5 1 0;min-width:0\}/, "rail group shares width 5:1 with Lock instead of squeezing it");
  assert.match(css, /\.guide p,\.guide li\{color:#ddd2ae;overflow-wrap:anywhere\}/, "long guide tokens cannot widen the layout viewport");
});

test("regression H2: CSV round-trip preserves type, favorite and TOTP settings", () => {
  const items = [
    Core.normalizeItem({ title: "Note1", type: "note", notes: "secret text", favorite: true, category: "Personal" }),
    Core.normalizeItem({ title: "Code1", type: "totp", totpSecret: "JBSWY3DPEHPK3PXP",
      totpIssuer: "Issuer", digits: 8, period: 60, algorithm: "SHA-256", favorite: true })
  ];
  const back = Core.parsePlainImport(Core.toCsv(items));
  assert.equal(back[0].type, "note");
  assert.equal(back[0].favorite, true);
  assert.equal(back[0].notes, "secret text");
  assert.equal(back[1].type, "totp");
  assert.equal(back[1].totpSecret, "JBSWY3DPEHPK3PXP");
  assert.equal(back[1].totpIssuer, "Issuer");
  assert.equal(back[1].digits, 8);
  assert.equal(back[1].period, 60);
  assert.equal(back[1].algorithm, "SHA-256");
  assert.equal(back[1].favorite, true);
});

test("regression H1/H3/H4/H6/H7: editor preserves hidden fields, saves serialize, session rechecked, erase verified, Capacitor Back wired", () => {
  const app = read("app.js");
  assert.ok(!/typeSel\.value === "(login|note)" \? [^:]+ : ""/.test(app),
    "type change must not blank hidden credential fields");
  assert.match(app, /saveQueue/);
  assert.match(app, /session !== startSession/);
  assert.match(app, /eraseStoredVault/);
  assert.match(app, /addListener\("backButton"/);
  assert.ok(!/localStorage\.removeItem\(STORE_KEY\); \} catch \{\}/.test(app),
    "vault erase must not swallow removeItem failure");
});
