import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (name) => readFileSync(new URL(`../${name}`, import.meta.url), "utf8");

test("verified bug reporters may opt in to contributor credit", () => {
  for (const file of ["README.md", "GUIDE.md", "guide.js", "CONTRIBUTING.md", "CONTRIBUTORS.md"]) {
    const text = read(file);
    assert.match(text, /contributor/i, file);
    assert.match(text, /A\.R\.J/, file);
  }
  const policy = read("CONTRIBUTING.md");
  assert.match(policy, /verif/i);
  assert.match(policy, /explicitly confirm|explicit consent/i);
  assert.match(policy, /anonymous/i);
  assert.match(policy, /spam/i);
  assert.match(policy, /does not transfer ownership/i);
  assert.match(policy, /removal/i);
});
