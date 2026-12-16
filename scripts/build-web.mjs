/* Copy the shared offline app into www/ for Capacitor packaging.
   Copyright (c) A.R.J. All rights reserved. */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const www = path.join(root, "www");
const files = ["index.html", "style.css", "core.js", "guide.js", "app.js", "sw.js",
  "manifest.webmanifest", "icon.svg", "icon-192.png", "icon-512.png",
  "icon-maskable-512.png", "apple-touch-icon.png", "favicon.ico"];
fs.rmSync(www, { recursive: true, force: true });
fs.mkdirSync(www, { recursive: true });
for (const f of files) fs.copyFileSync(path.join(root, f), path.join(www, f));
console.log("www/ built with", files.length, "files for Android packaging");
