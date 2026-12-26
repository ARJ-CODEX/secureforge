/* Copy the shared offline app into www/ for Capacitor packaging.
   Copyright (c) A.R.J. All rights reserved. */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const www = path.join(root, "www");
const required = ["index.html", "style.css", "core.js", "guide.js", "app.js", "locale-en.js", "sw.js",
  "manifest.webmanifest", "icon.svg"];
const optional = ["icon-192.png", "icon-512.png", "icon-maskable-512.png",
  "apple-touch-icon.png", "favicon.ico", "arj-home.webp", "arj-donate.webp"];
fs.rmSync(www, { recursive: true, force: true });
fs.mkdirSync(www, { recursive: true });
let copied = 0;
for (const f of required) { fs.copyFileSync(path.join(root, f), path.join(www, f)); copied++; }
for (const f of optional) {
  if (fs.existsSync(path.join(root, f))) { fs.copyFileSync(path.join(root, f), path.join(www, f)); copied++; }
  else console.warn("warning: optional icon missing, skipped:", f);
}
console.log("www/ built with", copied, "files for Android packaging");
