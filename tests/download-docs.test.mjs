import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const read = (f) => fs.readFileSync(new URL("../" + f, import.meta.url), "utf8");
test("download and version information is prominent and honest", () => {
  const readme = read("README.md"), guide = read("GUIDE.md"), inApp = read("guide.js");
  for (const text of [readme, guide]) {
    assert.ok(text.indexOf("## Download") >= 0 && text.indexOf("## Download") < 3000);
    assert.ok(text.includes("Current version:** 1.0.5"));
    assert.ok(text.includes("https://github.com/ARJ-CODEX/secureforge/releases"));
    assert.ok(text.includes("SecureForge-1.0.5-android.apk"));
    assert.ok(text.includes("signed with the A.R.J Android release key"));
    assert.ok(text.includes("There is no Web/PWA release"));
    assert.ok(!text.includes("-web-pwa.zip"));
    assert.ok(text.includes("SHA-256") && text.includes("signing"));
    assert.ok(text.includes("CHANGELOG.md"));
    assert.ok(text.includes("No Pro checkout"));
  }
  assert.ok(inApp.includes("Download") && inApp.includes("1.0.5") && inApp.includes("https://github.com/ARJ-CODEX/secureforge/releases"));
  assert.ok(inApp.includes("SecureForge-1.0.5-android.apk") && inApp.includes("There is no Web/PWA release"));
  assert.ok(!inApp.includes("-web-pwa.zip"));
});
