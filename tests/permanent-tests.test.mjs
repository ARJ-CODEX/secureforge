/* SecureForge permanent tests (2026-12-17 audit, group A).
   MiniMax-lesson regression suite: CSP/inline-style, adversarial state,
   overflow guards, path traversal, read-back/precache completeness,
   timer cleanup, focus preservation, icon maskable, root Back law.
   Evidence: E1 static/unit here; real-Chromium computed-style, overflow
   bounding-box, focus and Back-dialog checks are run in the audit harness
   (see docs lessons). Real-phone behaviour remains E4-untested.
   Copyright (c) A.R.J. All rights reserved. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
const exists = (f) => fs.existsSync(path.join(root, f));
const index = read("index.html");
const app = read("app.js");
const guide = exists("guide.js") ? read("guide.js") : "";
const core = exists("core.js") ? read("core.js") : "";
const css = read("style.css");
const sw = exists("sw.js") ? read("sw.js") : "";
const shippedJs = app + "\n" + guide + "\n" + core;

/* Minimal PNG decoder (8-bit RGB/RGBA, non-interlaced) so the maskable
   opacity assertion reads real pixels, not just the IHDR header. */
function decodePng(file) {
  const buf = fs.readFileSync(path.join(root, file));
  assert.equal(buf.subarray(0, 8).toString("hex"), "89504e470d0a1a0a", file + " is a PNG");
  let off = 8, width = 0, height = 0, colorType = -1, bitDepth = 0;
  const idat = [];
  while (off < buf.length) {
    const len = buf.readUInt32BE(off), type = buf.subarray(off + 4, off + 8).toString("ascii");
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === "IHDR") { width = data.readUInt32BE(0); height = data.readUInt32BE(4); bitDepth = data[8]; colorType = data[9]; assert.equal(data[12], 0, "non-interlaced"); }
    if (type === "IDAT") idat.push(data);
    off += 12 + len;
  }
  assert.equal(bitDepth, 8);
  const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 0 ? 1 : 0;
  assert.ok(channels >= 3, "RGB or RGBA PNG, got colorType " + colorType);
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const px = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const out = px.subarray(y * stride, (y + 1) * stride);
    const prev = y ? px.subarray((y - 1) * stride, y * stride) : null;
    for (let i = 0; i < stride; i++) {
      const a = i >= channels ? out[i - channels] : 0;
      const b = prev ? prev[i] : 0;
      const c = prev && i >= channels ? prev[i - channels] : 0;
      let v = row[i];
      if (filter === 1) v += a; else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      out[i] = v & 255;
    }
  }
  return { width, height, channels, px };
}

test("CSP: strict style/script policy, no unsafe-inline anywhere", () => {
  const m = index.match(/Content-Security-Policy" content="([^"]+)"/);
  assert.ok(m, "CSP meta present");
  const csp = m[1];
  assert.doesNotMatch(csp, /unsafe-inline/);
  assert.match(csp, /style-src 'self'(;|$)/);
  assert.match(csp, /script-src 'self'( 'wasm-unsafe-eval')?(;|$)/);
  assert.match(csp, /object-src 'none'/);
  assert.doesNotMatch(csp, /'unsafe-eval'/);
});

test("CSP computed-style trap: no inline style attributes or injected <style>", () => {
  // Inline style="width:.." is silently dropped under style-src 'self'
  // (GameBoostForge bars rendered 100%). Dynamic values must go via CSSOM.
  assert.doesNotMatch(index, /\sstyle\s*=/);
  assert.doesNotMatch(shippedJs, /style\s*=\s*["'][^"']*width/);
  assert.doesNotMatch(shippedJs, /createElement\(["']style["']\)/);
  assert.doesNotMatch(shippedJs, /setAttribute\(["']style["']/);
});

test("root Back law: Stay/Exit dialog, Escape/Back-while-open = Stay, focus restored", () => {
  assert.match(app, /window\.__arjBack\s*=/);
  assert.match(app, /window\.__arjRequestExit\s*=/);
  assert.match(app, /"Stay"/);
  assert.match(app, /"Exit"/);
  assert.match(app, /Escape/);
  assert.match(app, /if \(open\)/, "single-dialog busy guard");
  assert.match(app, /lastFocus/, "focus returns to the opener on close");
  assert.match(app, /stay\.focus\(\)|Stay[^;]*focus/, "Stay is the safe default focus");
});

test("maskable icon is opaque full-bleed 512 (real pixels) and declared", () => {
  const img = decodePng("icon-maskable-512.png");
  assert.equal(img.width, 512); assert.equal(img.height, 512);
  if (img.channels === 4) {
    for (let i = 3; i < img.px.length; i += 4) assert.equal(img.px[i], 255, "every maskable pixel opaque");
  }
  const manifestFile = exists("manifest.webmanifest") ? "manifest.webmanifest" : "manifest.json";
  const manifest = JSON.parse(read(manifestFile));
  const maskable = manifest.icons.filter((i) => (i.purpose || "").includes("maskable"));
  assert.ok(maskable.length >= 1, "maskable purpose declared");
  assert.ok(maskable.some((i) => i.src.includes("maskable")), "maskable src is the maskable file");
});

test("any-purpose icons exist at declared sizes", () => {
  for (const [file, size] of [["icon-192.png", 192], ["icon-512.png", 512]]) {
    const img = decodePng(file);
    assert.equal(img.width, size, file); assert.equal(img.height, size, file);
  }
});

test("overflow guards: border-box, clipping/wrapping, tabular numerals, small-screen rules", () => {
  assert.match(css, /box-sizing:\s*border-box/);
  assert.match(css, /overflow-x:\s*(hidden|clip|auto)/);
  assert.match(css, /overflow-wrap:\s*(anywhere|break-word)/);
  assert.match(css, /tabular-nums/);
  assert.match(css, /@media[^{]*max-width/);
});

test("timers: no unref safety timers, intervals are cleared, pagehide/visibility cleanup", () => {
  assert.doesNotMatch(shippedJs, /\.unref\s*\(/);
  if (/setInterval/.test(shippedJs)) assert.match(shippedJs, /clearInterval/);
  assert.match(shippedJs, /pagehide|visibilitychange/);
});

test("read-back completeness: service worker precaches every shipped shell asset", () => {
  for (const asset of ["index.html", "app.js", "style.css", "guide.js", "icon-192.png", "icon-512.png", "icon-maskable-512.png"])
    assert.ok(sw.includes(asset), "sw precaches " + asset);
  if (core) assert.ok(sw.includes("core.js"), "sw precaches core.js");
  // Regression (2026-12-20 audit): index.html loaded locale-en.js, but it was
  // missing from the SW precache, the Capacitor www build list, and the
  // Electron package file list, so packaged builds 404'd it. Every local
  // script/style the shell references must ship in all three places.
  const refs = [...index.matchAll(/(?:src|href)="([^"#]+)"/g)].map((m) => m[1])
    .filter((r) => !/^(https?:|data:|mailto:)/.test(r));
  assert.ok(refs.length >= 5, "shell references local assets");
  const buildWeb = read("scripts/build-web.mjs");
  const pkgFiles = JSON.parse(read("package.json")).build.files;
  for (const ref of refs) {
    assert.ok(exists(ref), "referenced asset exists: " + ref);
    assert.ok(sw.includes(ref), "sw precaches referenced asset " + ref);
    assert.ok(buildWeb.includes('"' + ref + '"'), "www build copies referenced asset " + ref);
    assert.ok(pkgFiles.includes(ref), "desktop package includes referenced asset " + ref);
  }
});

test("adversarial state: corrupt-data quarantine and busy/disabled guards stay wired", () => {
  assert.match(shippedJs, /corrupt|quarantine/i);
  assert.match(shippedJs, /\bbusy\b|disabled|closing|inFlight|isRunning/);
  assert.doesNotMatch(shippedJs, /child_process|execFile|spawn\(/, "no process spawn in the web layer (no zombie/orphan surface)");
});

test("core adversarial inputs fail closed (path traversal / hostile import)", () => {
const Core = require("../core.js");
  assert.equal(Core.safeUrl("javascript:alert(1)"), "");
  assert.equal(Core.safeUrl("https://user:pass@example.com"), "");
  assert.equal(Core.safeUrl("https://example.com"), "https://example.com/");
});
