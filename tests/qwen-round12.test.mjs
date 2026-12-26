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

test("dot-separated passphrase scores per word, not per character", () => {
  // 12 distinct words from the generator list + appended number: the true
  // entropy is 12 x 7 + log2(100) ~= 91 bits whatever separator joins them.
  const title = w => w[0].toUpperCase() + w.slice(1);
  const tokens = [...Core.WORDS.slice(0, 12).map(title), "42"];
  const scores = ["-", "_", ".", " "].map(sep => Core.entropyBits(tokens.join(sep)));
  for (const bits of scores) {
    assert.equal(bits, scores[0], "separator choice must not change the estimate");
    assert.ok(bits >= 85 && bits <= 96, "12-word phrase credited " + bits + " bits, expected about 91");
  }
  // A common-password word inside the phrase must not collapse the score
  // (the dot form previously fell into the common-word cap at ~48 bits).
  const withShadow = ["Shadow", ...Core.WORDS.filter(w => w !== "shadow").slice(0, 11).map(title), "42"];
  const dotBits = Core.entropyBits(withShadow.join("."));
  assert.equal(dotBits, Core.entropyBits(withShadow.join("-")));
  assert.ok(dotBits >= 85, "shadow phrase credited " + dotBits + " bits");
  // Generated phrases: every separator the generator offers scores the
  // same as the hyphen form and never inflates past the true ~91 bits.
  // (Repeated words earn reduced credit, so no fixed lower bound here.)
  for (let i = 0; i < 25; i++) {
    const phrase = Core.generatePassphrase(12, "-", true, true);
    const bits = Core.entropyBits(phrase);
    assert.ok(bits <= 96, "phrase credited " + bits + " bits: " + phrase);
    for (const sep of ["_", ".", " "])
      assert.equal(Core.entropyBits(phrase.replaceAll("-", sep)), bits,
        sep + " form of " + phrase);
  }
});

test("repeated words: generated repeats stay strong, one chosen word stays weak", () => {
  const title = w => w[0].toUpperCase() + w.slice(1);
  const distinct = Core.WORDS.filter(w => w !== "cliff").slice(0, 9).map(title);
  const withRepeats = [...distinct, "Cliff", "Cliff", "Cliff", "2"].join("-");
  assert.ok(Core.entropyBits(withRepeats) >= 80,
    "12 generated words with a triple repeat credited " + Core.entropyBits(withRepeats));
  const oneWord = Array(12).fill("Cliff").join("-") + "-42";
  assert.ok(Core.entropyBits(oneWord) < 40,
    "one word repeated 12 times credited " + Core.entropyBits(oneWord));
});

test("deterministic Title Case earns no per-word entropy credit", () => {
  const lower = Core.WORDS.slice(0, 12).join("-") + "-42";
  const title = lower.split("-").map(w => w[0].toUpperCase() + w.slice(1)).join("-");
  assert.equal(Core.entropyBits(title), Core.entropyBits(lower),
    "capitalizing every word is predictable and adds no unpredictability");
});

test("service worker installs under v12 and retires the stale v11 shell", async () => {
  const handlers = {};
  const opened = [];
  const deleted = [];
  const added = [];
  const sandbox = {
    console,
    location: { origin: "https://example.test" },
    caches: {
      open: async name => {
        opened.push(name);
        return {
          addAll: async assets => { added.push(...assets); },
          add: async () => {},
          put: async () => {}
        };
      },
      keys: async () => ["secureforge-v14", "secureforge-v15", "other-app-v1"],
      delete: async name => { deleted.push(name); return true; },
      match: async () => undefined
    },
    fetch: async () => { throw new Error("offline"); }
  };
  sandbox.self = {
    addEventListener: (name, fn) => { handlers[name] = fn; },
    skipWaiting: async () => {},
    clients: { claim: async () => {} }
  };
  vm.createContext(sandbox);
  vm.runInContext(read("sw.js"), sandbox);
  assert.equal(typeof handlers.install, "function");
  assert.equal(typeof handlers.activate, "function");
  let installDone, activateDone;
  handlers.install({ waitUntil: p => { installDone = p; } });
  await installDone;
  assert.deepEqual(opened, ["secureforge-v16"], "fresh shell caches under the bumped name");
  assert.ok(added.includes("core.js") && added.includes("app.js"), "shell assets cached");
  handlers.activate({ waitUntil: p => { activateDone = p; } });
  await activateDone;
  assert.deepEqual(deleted, ["secureforge-v14", "secureforge-v15"],
    "stale SecureForge cache retired; current and foreign caches kept");
});
