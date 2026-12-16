import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const read = (f) => fs.readFileSync(new URL("../" + f, import.meta.url), "utf8");
test("download and version information is prominent and honest", () => {
  const readme = read("README.md"), guide = read("GUIDE.md"), inApp = read("guide.js");
  for (const text of [readme, guide]) {
    assert.ok(text.indexOf("## Download") >= 0 && text.indexOf("## Download") < 3000);
    assert.ok(text.includes("Current version:** 1.0.0"));
    assert.ok(text.includes("https://github.com/ARJ-CODEX/secureforge/releases"));
    assert.ok(text.includes("Android") && text.includes("Windows") && text.includes("Linux"));
    assert.ok(text.includes("SHA-256") && text.includes("signing"));
    assert.ok(text.includes("CHANGELOG.md"));
  }
  assert.ok(inApp.includes("Download") && inApp.includes("1.0.0") && inApp.includes("https://github.com/ARJ-CODEX/secureforge/releases"));
});
