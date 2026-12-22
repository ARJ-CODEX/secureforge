/* SecureForge core logic. Copyright (c) A.R.J. All rights reserved. */
(function (global) {
  "use strict";
  const LIMITS = {
    items: 5000, title: 160, username: 320, password: 1024, url: 2048,
    notes: 20000, category: 48, secret: 512, importBytes: 5 * 1024 * 1024,
    envelopeBytes: 12 * 1024 * 1024, iterationsMin: 100000, iterationsMax: 2000000
  };
  const KDF_ITERATIONS = 600000; // OWASP PBKDF2-HMAC-SHA256 recommendation.
  const TYPES = ["login", "totp", "note"];
  const CATEGORIES = ["Personal", "Work", "Finance", "Social", "Email", "Shopping", "Other"];
  const WORDS = ("amber anchor arrow atlas autumn beacon birch blaze breeze bridge bronze canyon cedar cipher cliff cobalt comet copper coral cosmic crimson crystal dagger dawn delta desert diamond drift ember emerald falcon fern flame flint forest forge frost garnet glacier granite harbor harvest hazel horizon indigo iron ivory jasper jet lagoon lantern lava lilac lunar magnet marble meadow meteor mist moon mosaic moss nebula nickel oak obsidian ocean olive onyx opal orbit pearl pebble pine prism quartz quiver rain raven ridge river ruby sable sapphire scarlet shadow shield shore silver slate solar spark stone storm summit talon thunder tide timber topaz trail umber vale velvet violet vortex walnut willow winter zephyr zinc acorn bamboo cactus dune fjord geyser hammock island jungle kettle mango nectar orchard quarry saddle tundra valley").split(" ");

  const enc = new TextEncoder(), dec = new TextDecoder();
  function subtle() {
    const c = global.crypto;
    if (!c || !c.subtle) throw new Error("Web Crypto is unavailable. Use the installed app, HTTPS, or localhost.");
    return c.subtle;
  }
  function randomBytes(n) { const b = new Uint8Array(n); global.crypto.getRandomValues(b); return b; }
  function b64(bytes) {
    let s = ""; const u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
    return btoa(s);
  }
  function unb64(str, maxBytes) {
    if (typeof str !== "string" || str.length > Math.ceil((maxBytes || LIMITS.envelopeBytes) * 4 / 3) + 8) throw new Error("Invalid encoded data.");
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(str) || str.length % 4 === 1) throw new Error("Invalid encoded data.");
    let bin; try { bin = atob(str); } catch { throw new Error("Invalid encoded data."); }
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function uid() {
    if (global.crypto.randomUUID) return global.crypto.randomUUID();
    return "id-" + b64(randomBytes(16)).replace(/[^A-Za-z0-9]/g, "").slice(0, 22);
  }
  function str(v, max) { return typeof v === "string" ? v.slice(0, max) : ""; }
  // TOTP parameters arrive in several spellings from other managers
  // ("SHA256", "sha_512", digits/period as strings in JSON or CSV).
  // Normalize the aliases, and report a present-but-unsupported value
  // as invalid instead of silently substituting SHA-1/6/30, which
  // would generate wrong codes the user only discovers at login.
  // Absent (undefined/null/empty) keeps the documented defaults.
  function totpParams(raw) {
    const absent = v => v === undefined || v === null ||
      (typeof v === "string" && !v.trim());
    const intOf = v => {
      if (typeof v === "number") return Number.isInteger(v) ? v : NaN;
      if (typeof v === "string" && /^[+-]?\d+$/.test(v.trim()))
        return parseInt(v.trim(), 10);
      return NaN;
    };
    let digits = 6, period = 30, algorithm = "SHA-1";
    if (!absent(raw.digits)) {
      digits = intOf(raw.digits);
      if (![6, 7, 8].includes(digits)) return null;
    }
    if (!absent(raw.period)) {
      period = intOf(raw.period);
      if (!Number.isInteger(period) || period < 10 || period > 120) return null;
    }
    if (!absent(raw.algorithm)) {
      if (typeof raw.algorithm !== "string") return null;
      const alias = raw.algorithm.trim().toUpperCase().replace(/[-_ ]+/g, "");
      if (alias === "SHA1") algorithm = "SHA-1";
      else if (alias === "SHA256") algorithm = "SHA-256";
      else if (alias === "SHA512") algorithm = "SHA-512";
      else return null;
    }
    return { digits, period, algorithm };
  }
  function safeUrl(v) {
    const s = str(v, LIMITS.url).trim(); if (!s) return "";
    try { const u = new URL(s); return (u.protocol === "https:" || u.protocol === "http:") && u.hostname && !u.username && !u.password ? u.href : ""; }
    catch { return ""; }
  }
  // stats (import only) counts TOTP secrets that had to be dropped as
  // unreadable, so the import report can say so instead of silently
  // keeping a login whose two-factor code vanished.
  function normalizeItem(raw, seen, stats) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const title = str(raw.title || raw.name, LIMITS.title).trim(); if (!title) return null;
    let id = str(raw.id, 80).trim(); if (!id || (seen && seen.has(id))) id = uid(); if (seen) seen.add(id);
    // A login carrying its own two-factor secret is a login, not a
    // TOTP-only item: credentials decide first.
    const type = TYPES.includes(raw.type) ? raw.type
      : (raw.password || raw.username ? "login" : (raw.totpSecret || raw.secret ? "totp" : "note"));
    let totpSecret = str(raw.totpSecret || raw.secret, LIMITS.secret).replace(/[\s-]+/g, "").toUpperCase();
    if (totpSecret) {
      try { base32Decode(totpSecret); }
      catch {
        // Never store a secret that can never produce a code: a TOTP-only
        // item is skipped on import; a login keeps its credentials and
        // drops only the unreadable code.
        if (type === "totp") return null;
        if (stats) stats.droppedTotpSecrets = (stats.droppedTotpSecrets || 0) + 1;
        totpSecret = "";
      }
    }
    const now = Date.now();
    const ts = (v, d) => Number.isFinite(v) && v > 0 && v < 4102444800000 ? Math.floor(v) : d;
    // Fields the item type does not show are never retained: switching a
    // login to a note (or a TOTP item) in the editor must not keep the
    // hidden password/secret stored and exported invisibly. A login may
    // still carry its own two-factor secret.
    const keepLogin = type === "login";
    const keepTotp = type === "login" || type === "totp";
    // Unsupported TOTP parameters on an item that carries a secret
    // reject the item (import counts and reports it as invalid)
    // rather than silently producing wrong codes. Items without a
    // secret keep the defaults; their parameters are never used.
    const params = totpParams(raw);
    if (keepTotp && totpSecret && !params) return null;
    const { digits, period, algorithm } = params || { digits: 6, period: 30, algorithm: "SHA-1" };
    return {
      id, type, title,
      username: keepLogin ? str(raw.username, LIMITS.username) : "",
      password: keepLogin ? str(raw.password, LIMITS.password) : "",
      url: keepLogin ? safeUrl(raw.url || raw.uri) : "",
      totpSecret: keepTotp ? totpSecret : "",
      totpIssuer: keepTotp ? str(raw.totpIssuer || raw.issuer, 120) : "",
      digits, period, algorithm,
      notes: str(raw.notes, LIMITS.notes),
      category: str(raw.category, LIMITS.category).trim() || "Other",
      favorite: raw.favorite === true,
      createdAt: ts(raw.createdAt, now), updatedAt: ts(raw.updatedAt, now)
    };
  }

  // ---- Pro plan, entitlements, and support configuration ----
  // Honesty rules: the free plan keeps every current feature. Pro is not
  // on sale in this build and no payment is taken in the app. A license
  // key is checked locally for format and checksum only -- an offline app
  // cannot verify a purchase, so activation records an entitlement state
  // on this device and must never be presented as payment verification.
  // Sponsor / crypto payment details are owner-supplied configuration;
  // they stay empty placeholders until A.R.J publishes real details.
  // Never invent a wallet address, sponsor link, or payment page here.
  const SUPPORT_CONFIG = {
    sponsorUrl: null,          // owner to supply; null = not configured
    cryptoGatewayUrl: null,    // owner to supply; null = not configured
    cryptoWallets: []          // owner to supply [{asset, address}]
  };
  const PRO_FEATURES = [
    { id: "vaultHealth", label: "Vault health report",
      detail: "Weak, reused, and aging passwords flagged in one report." },
    { id: "prioritySupport", label: "Priority support",
      detail: "Pro questions answered ahead of general support." },
    { id: "earlyAccess", label: "Early access builds",
      detail: "Try new SecureForge builds before general release." }
  ];
  const LICENSE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // 32, no I/O/0/1
  function licenseChecksum(payload) {
    // FNV-1a style mixing; typo protection only, not a signature.
    let h1 = 0x811c9dc5, h2 = 0x01000193;
    const text = "SFPRO:" + payload;
    for (let i = 0; i < text.length; i++) {
      h1 = Math.imul(h1 ^ text.charCodeAt(i), 0x01000193) >>> 0;
      h2 = Math.imul(h2 + text.charCodeAt(i) * (i + 7), 0x85ebca6b) >>> 0;
    }
    let out = "";
    for (const h of [h1, h2]) { out += LICENSE_ALPHABET[h % 32] + LICENSE_ALPHABET[(h >>> 8) % 32]; }
    return out; // 4 characters
  }
  // Issuer/test helper: formats a 12-character payload into a full key.
  function formatLicenseKey(payload) {
    const clean = String(payload || "").toUpperCase().replace(/[^A-Z2-9]/g, "");
    if (clean.length !== 12 || ![...clean].every(c => LICENSE_ALPHABET.includes(c)))
      throw new Error("License payload must be 12 characters from the license alphabet.");
    const groups = [clean.slice(0, 4), clean.slice(4, 8), clean.slice(8, 12), licenseChecksum(clean)];
    return "SFPRO-" + groups.join("-");
  }
  function licenseFingerprint(normalizedKey) {
    let h = 14695981039346656037n;
    for (const ch of normalizedKey) { h ^= BigInt(ch.charCodeAt(0)); h = (h * 1099511628211n) & 0xffffffffffffffffn; }
    return h.toString(16).padStart(16, "0");
  }
  function validateLicenseKey(input) {
    if (typeof input !== "string" || input.length > 64)
      return { ok: false, reason: "Enter the license key exactly as issued by A.R.J." };
    const compact = input.toUpperCase().replace(/[\s-]/g, "");
    if (!compact.startsWith("SFPRO"))
      return { ok: false, reason: "That key does not start with SFPRO. Check you pasted the whole SecureForge Pro key." };
    const body = compact.slice(5);
    if (body.length !== 16 || ![...body].every(c => LICENSE_ALPHABET.includes(c)))
      return { ok: false, reason: "That key has the wrong length or characters (letters I and O and digits 0 and 1 are never used)." };
    const payload = body.slice(0, 12), checksum = body.slice(12);
    if (licenseChecksum(payload) !== checksum)
      return { ok: false, reason: "That key failed its checksum, so a character is probably mistyped. Check it and try again." };
    const normalized = formatLicenseKey(payload);
    return { ok: true, normalized, last4: checksum, fingerprint: licenseFingerprint(normalized) };
  }
  function emptyLicenseState() {
    return { plan: "free", status: "none", keyLast4: "", keyFingerprint: "", activatedAt: null };
  }
  function normalizeLicenseState(raw) {
    const s = emptyLicenseState();
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return s;
    if (raw.plan !== "pro" || raw.status !== "active-local") return s;
    if (!/^[A-HJ-NP-Z2-9]{4}$/.test(raw.keyLast4 || "")) return s;
    if (!/^[0-9a-f]{16}$/.test(raw.keyFingerprint || "")) return s;
    s.plan = "pro"; s.status = "active-local";
    s.keyLast4 = raw.keyLast4; s.keyFingerprint = raw.keyFingerprint;
    s.activatedAt = Number.isFinite(raw.activatedAt) && raw.activatedAt > 0 &&
      raw.activatedAt < 4102444800000 ? Math.floor(raw.activatedAt) : null;
    return s;
  }
  function entitlementsFor(licenseState) {
    const state = normalizeLicenseState(licenseState);
    const isPro = state.plan === "pro" && state.status === "active-local";
    const features = {};
    for (const f of PRO_FEATURES) features[f.id] = isPro;
    return { plan: isPro ? "pro" : "free", isPro, features };
  }

  function defaultSettings() { return { autoLockMinutes: 5, clipboardSeconds: 30, lockOnHide: true, sort: "title", license: emptyLicenseState() }; }
  function normalizeSettings(raw) {
    const s = defaultSettings(); if (!raw || typeof raw !== "object") return s;
    if ([0, 1, 2, 5, 10, 15, 30, 60].includes(raw.autoLockMinutes)) s.autoLockMinutes = raw.autoLockMinutes;
    if ([0, 10, 20, 30, 60, 120].includes(raw.clipboardSeconds)) s.clipboardSeconds = raw.clipboardSeconds;
    if (typeof raw.lockOnHide === "boolean") s.lockOnHide = raw.lockOnHide;
    if (["title", "updated", "created"].includes(raw.sort)) s.sort = raw.sort;
    s.license = normalizeLicenseState(raw.license);
    return s;
  }
  function normalizeVault(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Vault data is invalid.");
    const seen = new Set(), items = [];
    const list = Array.isArray(raw.items) ? raw.items.slice(0, LIMITS.items) : [];
    for (const r of list) { const it = normalizeItem(r, seen); if (it) items.push(it); }
    return { version: 1, items, settings: normalizeSettings(raw.settings) };
  }
  function emptyVault() { return { version: 1, items: [], settings: defaultSettings() }; }

  // Encrypted backups saved by editors that prepend a UTF-8 BOM must
  // still restore: JSON.parse rejects a leading BOM.
  function parseEnvelopeText(text) {
    if (typeof text !== "string") throw new Error("Backup file is not text.");
    return validateEnvelope(JSON.parse(text.replace(/^\uFEFF/, "")));
  }
  function validateEnvelope(env) {
    if (!env || typeof env !== "object" || Array.isArray(env)) throw new Error("Backup file is not a SecureForge vault.");
    if (env.format !== "secureforge-vault" || ![1, 2].includes(env.version)) throw new Error("Unsupported vault format or version.");
    const k = env.kdf, c = env.cipher;
    if (!k || k.name !== "PBKDF2" || k.hash !== "SHA-256") throw new Error("Unsupported key derivation settings.");
    if (!Number.isInteger(k.iterations) || k.iterations < LIMITS.iterationsMin || k.iterations > LIMITS.iterationsMax)
      throw new Error("Key derivation work factor is outside the accepted range.");
    if (!c || c.name !== "AES-GCM") throw new Error("Unsupported cipher.");
    const salt = unb64(k.salt, 64), iv = unb64(c.iv, 32);
    if (salt.length < 16 || salt.length > 64) throw new Error("Invalid vault salt.");
    if (iv.length !== 12) throw new Error("Invalid vault IV.");
    if (typeof env.ciphertext !== "string" || env.ciphertext.length < 24) throw new Error("Vault ciphertext is missing.");
    const ct = unb64(env.ciphertext, LIMITS.envelopeBytes);
    if (ct.length < 17) throw new Error("Vault ciphertext is too short.");
    return { format: "secureforge-vault", version: env.version,
      kdf: { name: "PBKDF2", hash: "SHA-256", iterations: k.iterations, salt: k.salt },
      cipher: { name: "AES-GCM", iv: c.iv }, ciphertext: env.ciphertext,
      createdAt: Number.isFinite(env.createdAt) && env.createdAt > 0 && env.createdAt < 4102444800000
        ? Math.floor(env.createdAt) : null };
  }
  // Passwords are Unicode-normalized (NFC) before derivation so the same
  // passphrase typed on keyboards that emit different normalization forms
  // still unlocks. Decryption falls back to the un-normalized form so
  // vaults created before this rule keep opening with the exact password.
  async function deriveKey(password, salt, iterations, raw) {
    if (typeof password !== "string" || password.length < 1 || password.length > 1024) throw new Error("Master password is invalid.");
    const material = await subtle().importKey("raw", enc.encode(raw ? password : password.normalize("NFC")), "PBKDF2", false, ["deriveKey"]);
    return subtle().deriveKey({ name: "PBKDF2", salt, iterations, hash: "SHA-256" },
      material, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  }
  // Version 2 envelopes authenticate the header (format, KDF parameters,
  // salt, IV, creation time) as AES-GCM additional data, so no header field
  // can be altered without decryption failing. Version 1 backups (no AAD)
  // remain readable; every new save writes version 2.
  function envelopeAad(env) {
    return enc.encode(["secureforge-vault", env.version, env.kdf.name, env.kdf.hash,
      env.kdf.iterations, env.kdf.salt, env.cipher.name, env.cipher.iv, env.createdAt].join("|"));
  }
  async function encryptVault(vault, password, opts) {
    opts = opts || {};
    const salt = opts.salt || randomBytes(32);
    const iterations = opts.iterations || KDF_ITERATIONS;
    const key = opts.key || await deriveKey(password, salt, iterations);
    const iv = randomBytes(12); // Fresh IV for every save; never reused with a key.
    const header = { format: "secureforge-vault", version: 2,
      kdf: { name: "PBKDF2", hash: "SHA-256", iterations, salt: b64(salt) },
      cipher: { name: "AES-GCM", iv: b64(iv) }, createdAt: Date.now() };
    const plain = enc.encode(JSON.stringify(normalizeVault(vault)));
    const ct = await subtle().encrypt({ name: "AES-GCM", iv, additionalData: envelopeAad(header) }, key, plain);
    return { envelope: { ...header, ciphertext: b64(new Uint8Array(ct)) }, key, salt, iterations };
  }
  async function decryptVault(envelope, password) {
    const env = validateEnvelope(envelope);
    const salt = unb64(env.kdf.salt, 64);
    const params = { name: "AES-GCM", iv: unb64(env.cipher.iv, 32) };
    if (env.version >= 2) params.additionalData = envelopeAad(env);
    const ct = unb64(env.ciphertext, LIMITS.envelopeBytes);
    let key = await deriveKey(password, salt, env.kdf.iterations);
    let plain;
    try { plain = await subtle().decrypt(params, key, ct); }
    catch {
      // Legacy fallback: a vault created with a non-NFC password form.
      if (typeof password !== "string" || password.normalize("NFC") === password)
        throw new Error("Wrong master password, or the vault file is damaged or tampered with.");
      key = await deriveKey(password, salt, env.kdf.iterations, true);
      try { plain = await subtle().decrypt(params, key, ct); }
      catch { throw new Error("Wrong master password, or the vault file is damaged or tampered with."); }
    }
    let parsed; try { parsed = JSON.parse(dec.decode(plain)); } catch { throw new Error("Vault contents are damaged."); }
    return { vault: normalizeVault(parsed), key, salt, iterations: env.kdf.iterations };
  }

  // ---- Password generator (rejection sampling, no modulo bias) ----
  // Buffered CSPRNG pool: one getRandomValues call serves many draws,
  // which keeps bulk generation smooth. Rejection sampling is unchanged.
  let randomPool = null, randomPoolIndex = 0;
  function nextRandom32() {
    if (!randomPool || randomPoolIndex >= randomPool.length) {
      randomPool = new Uint32Array(256);
      global.crypto.getRandomValues(randomPool);
      randomPoolIndex = 0;
    }
    return randomPool[randomPoolIndex++];
  }
  function randomInt(max) {
    if (!Number.isInteger(max) || max < 1 || max > 0x100000000) throw new Error("Invalid random range.");
    const limit = Math.floor(0x100000000 / max) * max;
    let value;
    do { value = nextRandom32(); } while (value >= limit);
    return value % max;
  }
  function shuffle(arr) { for (let i = arr.length - 1; i > 0; i--) { const j = randomInt(i + 1); [arr[i], arr[j]] = [arr[j], arr[i]]; } return arr; }
  function generatePassword(opts) {
    opts = opts || {};
    const length = Math.min(128, Math.max(8, Number.isInteger(opts.length) ? opts.length : 20));
    const sets = [];
    if (opts.lower !== false) sets.push("abcdefghjkmnpqrstuvwxyz" + (opts.ambiguous ? "ilo" : ""));
    if (opts.upper !== false) sets.push("ABCDEFGHJKMNPQRSTUVWXYZ" + (opts.ambiguous ? "ILO" : ""));
    if (opts.digits !== false) sets.push("23456789" + (opts.ambiguous ? "01" : ""));
    if (opts.symbols) sets.push("!@#$%^&*()-_=+[]{};:,.?~");
    if (!sets.length) sets.push("abcdefghjkmnpqrstuvwxyz23456789");
    const pool = sets.join(""), out = sets.map(s => s[randomInt(s.length)]);
    while (out.length < length) out.push(pool[randomInt(pool.length)]);
    return shuffle(out).slice(0, length).join("");
  }
  function generatePassphrase(words, separator, capitalize, addNumber) {
    const n = Math.min(12, Math.max(3, Number.isInteger(words) ? words : 12));
    const parts = [];
    for (let i = 0; i < n; i++) { let w = WORDS[randomInt(WORDS.length)]; if (capitalize) w = w[0].toUpperCase() + w.slice(1); parts.push(w); }
    let phrase = parts.join(separator || "-");
    if (addNumber) phrase += (separator || "-") + randomInt(100);
    return phrase;
  }
  // Conservative strength estimate. A naive length x pool-size product
  // rates "aaaaaaaaaaaaaaaaaaaa" and "P@ssw0rd2024" as strong, so common
  // words (including simple leetspeak), keyboard walks, sequences, and
  // repeated patterns cap the estimate, and word passphrases are scored
  // per word instead of per character. This is still only an estimate:
  // it cannot know whether a password was reused or leaked elsewhere.
  const COMMON_WORDS = ["password", "passwd", "passphrase", "qwerty", "letmein",
    "admin", "welcome", "iloveyou", "monkey", "dragon", "football", "baseball",
    "sunshine", "master", "shadow", "superman", "batman", "trustno", "starwars",
    "whatever", "freedom", "hello", "secret", "secureforge", "princess",
    "computer", "internet", "login", "guest", "changeme", "default", "troubador",
    "troubadour", "correct", "horse", "battery", "staple", "charlie", "thomas",
    "jordan", "michael", "hunter", "buster", "soccer", "hockey", "killer",
    "george", "zxcvbn", "asdfgh", "qazwsx", "abcd", "aaaa", "pass", "word",
    "love", "god", "sex", "1234", "12345", "123456", "111111", "000000"];
  function entropyBits(password) {
    if (typeof password !== "string" || !password) return 0;
    const chars = [...password];
    const len = chars.length;
    let pool = 0;
    if (/[a-z]/.test(password)) pool += 26;
    if (/[A-Z]/.test(password)) pool += 26;
    if (/[0-9]/.test(password)) pool += 10;
    if (/[^\p{L}\p{N}]/u.test(password)) pool += 33;
    if (/[^\x00-\x7F]/u.test(password)) pool += 40; // non-ASCII letters/symbols
    let bits = len * Math.log2(Math.max(pool, 2));

    // Word passphrases: score per word, not per character. Words from the
    // built-in generator list carry exactly log2(128) = 7 bits each; other
    // words are credited ~12 bits (a large dictionary), plus a little for
    // digits. Every separator the generator offers (-, _, ., space) must
    // split here, or a dot-separated phrase falls through to the
    // per-character estimate and reads as hundreds of bits. Deterministic
    // Title Case capitalization earns no credit: the generator capitalizes
    // every word, so it adds no unpredictability.
    const words = password.split(/[\s\-_.]+/).filter(Boolean);
    const wordTokens = words.filter(w => /^[\p{L}]+[0-9]*$/u.test(w));
    if (wordTokens.length >= 3 && wordTokens.length >= words.length - 1) {
      let phraseBits = 0;
      const seenWords = new Map();
      for (const w of words) {
        if (/^[0-9]+$/.test(w)) { phraseBits += w.length * Math.log2(10); continue; }
        const bare = w.replace(/[0-9]+$/, "").toLowerCase();
        // Distinct words keep the per-word credit even if one happens to
        // be a common password word, because the other random words still
        // have to be guessed. A first repeat earns partial credit (random
        // generation repeats words by chance and the draw is still
        // unpredictable), further repeats almost nothing, so a phrase
        // repeating one chosen word stays weak.
        const seen = seenWords.get(bare) || 0;
        phraseBits += seen === 0 ? (WORDS.includes(bare) ? 7 : 12) : seen === 1 ? 4 : 1;
        seenWords.set(bare, seen + 1);
        const digits = w.match(/[0-9]+$/);
        if (digits) phraseBits += digits[0].length * Math.log2(10);
      }
      return Math.max(0, Math.round(Math.min(bits, phraseBits + 2)));
    }

    // Low character variety.
    const unique = new Set(chars).size;
    if (len >= 8 && unique / len < 0.5) bits *= 0.45 + 0.55 * (unique / len) * 2;
    // Long runs of one character.
    const runs = password.match(/(.)\1{2,}/g) || [];
    for (const run of runs) bits -= Math.min(18, (run.length - 2) * 3);
    // Ascending/descending sequences ("abcdefgh", "98765").
    let seq = 1, longestSeq = 1;
    for (let i = 1; i < len; i++) {
      const d = chars[i].codePointAt(0) - chars[i - 1].codePointAt(0);
      seq = (d === 1 || d === -1) ? seq + 1 : 1;
      longestSeq = Math.max(longestSeq, seq);
    }
    if (longestSeq >= 4) bits -= Math.min(20, (longestSeq - 3) * 4);
    // Repeated pattern ("abcabcabc", "aaaa..."): only the first period is
    // unpredictable; repetitions add almost nothing.
    for (let period = 1; period <= Math.floor(len / 2); period++) {
      let repeats = true;
      for (let i = period; i < len; i++) if (chars[i] !== chars[i % period]) { repeats = false; break; }
      if (repeats) {
        bits = Math.min(bits, period * Math.log2(Math.max(pool, 2)) + Math.log2(len / period) + 2);
        break;
      }
    }
    // Keyboard walks, forwards or backwards.
    const lower = password.toLowerCase();
    const rows = ["qwertyuiop", "asdfghjkl", "zxcvbnm", "1234567890"];
    let walk = 0;
    for (const row of rows) {
      for (let i = 0; i < Math.min(lower.length, 128); i++) {
        for (let j = i + 4; j <= Math.min(lower.length, i + row.length); j++) {
          const part = lower.slice(i, j);
          if (row.includes(part) || row.includes([...part].reverse().join("")))
            walk = Math.max(walk, part.length);
        }
      }
    }
    if (walk >= 4) bits = Math.min(bits, 34 - Math.min(10, walk));
    // Common words, including simple leetspeak substitutions. A common
    // word with only digits/symbols around it is guessable almost at once.
    const leetForms = [
      lower.replace(/[0-9]/g, "").replace(/@/g, "a").replace(/\$/g, "s")
        .replace(/!/g, "i").replace(/[^a-z]/g, ""),
      lower.replace(/[@4]/g, "a").replace(/0/g, "o").replace(/[1!|]/g, "i")
        .replace(/3/g, "e").replace(/[5$]/g, "s").replace(/7/g, "t").replace(/[^a-z]/g, "")
    ];
    for (const leet of leetForms) {
      for (const word of COMMON_WORDS) {
        if (word.length >= 4 && leet.includes(word)) {
          const rest = leet.replace(word, "");
          bits = Math.min(bits, rest.length <= 2 ? 20 : 30 + Math.min(18, rest.length * 2));
          break;
        }
      }
    }
    // A bare year is one of the first things guessing tools try.
    if (/(?:19|20)[0-9]{2}/.test(password)) bits -= 8;
    return Math.max(0, Math.round(bits));
  }
  function strengthLabel(bits) {
    if (bits < 40) return "Weak"; if (bits < 65) return "Fair";
    if (bits < 90) return "Strong"; if (bits < 120) return "Very strong"; return "Excellent";
  }

  // ---- TOTP (RFC 6238 / HOTP RFC 4226) ----
  function base32Decode(input) {
    const clean = String(input || "").toUpperCase().replace(/[\s=-]/g, "");
    if (!clean || !/^[A-Z2-7]+$/.test(clean) || clean.length > 512) throw new Error("TOTP secret is not valid Base32.");
    // Unpadded Base32 lengths mod 8 can only be 0, 2, 4, 5, or 7.
    if ([1, 3, 6].includes(clean.length % 8)) throw new Error("TOTP secret is not valid Base32.");
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
    let bits = 0, value = 0; const out = [];
    for (const ch of clean) { value = (value << 5) | alphabet.indexOf(ch); bits += 5;
      if (bits >= 8) { out.push((value >>> (bits - 8)) & 0xff); bits -= 8; } }
    if (bits > 0 && (value & ((1 << bits) - 1)) !== 0) throw new Error("TOTP secret is not valid Base32.");
    if (!out.length) throw new Error("TOTP secret is empty.");
    return new Uint8Array(out);
  }
  async function totpCode(secret, opts) {
    opts = opts || {};
    const digits = [6, 7, 8].includes(opts.digits) ? opts.digits : 6;
    const period = Number.isInteger(opts.period) && opts.period >= 10 && opts.period <= 120 ? opts.period : 30;
    const algorithm = ["SHA-1", "SHA-256", "SHA-512"].includes(opts.algorithm) ? opts.algorithm : "SHA-1";
    const timeMs = Number.isFinite(opts.timeMs) && opts.timeMs >= 0 ? opts.timeMs : Date.now();
    const counter = Math.floor(timeMs / 1000 / period);
    const msg = new Uint8Array(8); let c = BigInt(counter);
    for (let i = 7; i >= 0; i--) { msg[i] = Number(c & 0xffn); c >>= 8n; }
    const keyBytes = typeof secret === "string" ? base32Decode(secret) : secret;
    const key = await subtle().importKey("raw", keyBytes, { name: "HMAC", hash: algorithm }, false, ["sign"]);
    const sig = new Uint8Array(await subtle().sign("HMAC", key, msg));
    const offset = sig[sig.length - 1] & 0x0f;
    const binary = ((sig[offset] & 0x7f) << 24) | (sig[offset + 1] << 16) | (sig[offset + 2] << 8) | sig[offset + 3];
    const code = String(binary % (10 ** digits)).padStart(digits, "0");
    const secondsLeft = period - (Math.floor(timeMs / 1000) % period);
    return { code, secondsLeft, period, counter };
  }
  function parseOtpauth(uri) {
    const s = str(uri, 2048).trim();
    if (!/^otpauth:\/\/totp\//i.test(s)) throw new Error("Only otpauth://totp/ links are supported.");
    const u = new URL(s);
    let label; try { label = decodeURIComponent(u.pathname.replace(/^\//, "")); }
    catch { throw new Error("Setup link label is not valid."); }
    const secret = (u.searchParams.get("secret") || "").replace(/\s+/g, "").toUpperCase();
    base32Decode(secret); // validate
    const algoRaw = (u.searchParams.get("algorithm") || "SHA1").toUpperCase().replace("-", "");
    if (!["SHA1", "SHA256", "SHA512"].includes(algoRaw))
      throw new Error("Setup link uses an unsupported TOTP algorithm.");
    // Strict numeric: parseInt would silently read "6abc" as 6 and
    // "30.5" as 30, generating codes with parameters the service
    // never issued. The whole value must be digits.
    const strictInt = (raw, fallback) => {
      if (raw === null || raw.trim() === "") return fallback;
      return /^\d+$/.test(raw.trim()) ? parseInt(raw.trim(), 10) : NaN;
    };
    const digits = strictInt(u.searchParams.get("digits"), 6);
    const period = strictInt(u.searchParams.get("period"), 30);
    if (![6, 7, 8].includes(digits)) throw new Error("Setup link uses an unsupported digit count.");
    if (!Number.isInteger(period) || period < 10 || period > 120)
      throw new Error("Setup link uses an unsupported code period.");
    return normalizeItem({ type: "totp", title: label || u.searchParams.get("issuer") || "TOTP account",
      totpSecret: secret, totpIssuer: u.searchParams.get("issuer") || "",
      digits, period,
      algorithm: algoRaw === "SHA256" ? "SHA-256" : algoRaw === "SHA512" ? "SHA-512" : "SHA-1",
      category: "Other" });
  }

  // ---- Import / export ----
  function parseCsv(text) {
    const rows = []; let row = [], field = "", quoted = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (quoted) { if (ch === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false; } else field += ch; }
      else if (ch === '"') quoted = true;
      else if (ch === ",") { row.push(field); field = ""; }
      else if (ch === "\n" || ch === "\r") { if (ch === "\r" && text[i + 1] === "\n") i++; row.push(field); field = ""; if (row.some(c => c.trim())) rows.push(row); row = []; }
      else field += ch;
      if (rows.length > LIMITS.items + 1) throw new Error("Import contains too many rows.");
    }
    row.push(field); if (row.some(c => c.trim())) rows.push(row);
    return rows;
  }
  // Reverse csvEscape's formula guard: a leading apostrophe before an
  // optional-whitespace formula character was added by export and must
  // not accumulate on every round-trip. A genuine leading apostrophe
  // before other text is kept. This is only applied to SecureForge's
  // own CSV format (exact export header): in a third-party CSV the
  // same leading apostrophe is part of the real password ("'=secret"
  // from another manager) and stripping it would silently corrupt the
  // credential, so external files are imported byte-for-byte.
  const OWN_CSV_HEADER = "title,type,username,password,url,totpsecret,totpissuer,digits,period,algorithm,category,favorite,notes";
  function csvUnescape(v) {
    return typeof v === "string" && /^'+\s*[=+\-@]/.test(v) ? v.slice(1) : v;
  }
  function parsePlainImportReport(text) {
    if (typeof text !== "string" || !text.trim()) throw new Error("Import file is empty.");
    if (enc.encode(text).length > LIMITS.importBytes) throw new Error("Import file is too large (5 MB limit).");
    const trimmed = text.replace(/^\uFEFF/, "").trim();
    let rawItems = null;
    let droppedTotpSecrets = 0; // unreadable secrets dropped, reported below
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
      let data; try { data = JSON.parse(trimmed); } catch { throw new Error("Import file is not valid JSON."); }
      // Bare-array and {items} exports share one mapping: the common
      // shape nests credentials under it.login in both, and mapping
      // only {items} silently imported bare-array logins with no
      // username/password (and never counted their dropped TOTP).
      const mapCommonExport = list => list.map(it => {
        // Accept a common vault-export shape as well as the SecureForge shape.
        if (it && typeof it === "object" && it.login && typeof it.login === "object") {
          const base = { title: it.name, type: "login", username: it.login.username, password: it.login.password,
            url: Array.isArray(it.login.uris) && it.login.uris[0] ? it.login.uris[0].uri : "",
            totpSecret: typeof it.login.totp === "string" && !it.login.totp.startsWith("otpauth:") ? it.login.totp : "",
            notes: it.notes, favorite: it.favorite === true, category: "Other" };
          if (typeof it.login.totp === "string" && it.login.totp.startsWith("otpauth:")) {
            try { const otp = parseOtpauth(it.login.totp);
              base.totpSecret = otp.totpSecret; base.totpIssuer = otp.totpIssuer;
              base.digits = otp.digits; base.period = otp.period; base.algorithm = otp.algorithm;
            } catch { droppedTotpSecrets++; /* keep the login; an unreadable setup link drops only the code, and the report counts it */ }
          }
          return base;
        }
        return it;
      });
      if (Array.isArray(data)) rawItems = mapCommonExport(data);
      else if (Array.isArray(data.items)) rawItems = mapCommonExport(data.items);
      else throw new Error("JSON import must contain an items array.");
    } else {
      const rows = parseCsv(text.replace(/^\uFEFF/, ""));
      if (rows.length < 2) throw new Error("CSV import needs a header row and at least one item.");
      const head = rows[0].map(h => h.trim().toLowerCase());
      const idx = names => { for (const n of names) { const i = head.indexOf(n); if (i >= 0) return i; } return -1; };
      const col = { title: idx(["title", "name", "account"]), username: idx(["username", "user", "login", "email"]),
        password: idx(["password", "pass"]), url: idx(["url", "uri", "website", "site"]),
        notes: idx(["notes", "note", "comments"]), category: idx(["category", "folder", "group"]),
        totpSecret: idx(["totp", "totpsecret", "totp secret", "secret", "otp"]),
        type: idx(["type"]), favorite: idx(["favorite", "favourite"]),
        totpIssuer: idx(["totpissuer", "issuer"]), digits: idx(["digits"]),
        period: idx(["period"]), algorithm: idx(["algorithm"]) };
      if (col.title < 0) throw new Error("CSV import needs a title or name column.");
      const ownCsv = head.join(",") === OWN_CSV_HEADER;
      rawItems = rows.slice(1).map(r0 => { const r = ownCsv ? r0.map(csvUnescape) : r0;
        // Ragged rows (missing trailing cells) read as empty, never throw.
        const cell = i => (i >= 0 && typeof r[i] === "string" ? r[i] : "");
        return ({ title: cell(col.title), username: cell(col.username),
        password: cell(col.password), url: cell(col.url),
        notes: cell(col.notes), category: cell(col.category) || "Other",
        totpSecret: cell(col.totpSecret),
        type: col.type >= 0 ? cell(col.type).trim().toLowerCase() : undefined,
        favorite: col.favorite >= 0 && /^(true|1|yes)$/i.test(cell(col.favorite).trim()),
        totpIssuer: cell(col.totpIssuer),
        // Keep the raw cell text: parseInt would silently read
        // "8abc" as 8. normalizeItem validates the whole value.
        digits: col.digits >= 0 ? cell(col.digits).trim() : undefined,
        period: col.period >= 0 ? cell(col.period).trim() : undefined,
        algorithm: col.algorithm >= 0 ? cell(col.algorithm).trim() : undefined }); });
    }
    if (!Array.isArray(rawItems) || rawItems.length > LIMITS.items) throw new Error("Import contains too many items.");
    // Over-long fields are refused plainly, never silently truncated:
    // a password sliced to the limit imports as a wrong credential the
    // user only discovers at the login prompt. Nothing is imported
    // when this throws, so the file can be fixed and retried whole.
    const fieldLimits = [["title", LIMITS.title], ["name", LIMITS.title],
      ["username", LIMITS.username], ["password", LIMITS.password],
      ["url", LIMITS.url], ["uri", LIMITS.url], ["notes", LIMITS.notes],
      ["category", LIMITS.category], ["totpSecret", LIMITS.secret],
      ["secret", LIMITS.secret], ["totpIssuer", 120], ["issuer", 120], ["id", 80]];
    rawItems.forEach((r, i) => {
      if (!r || typeof r !== "object") return;
      for (const [field, max] of fieldLimits) {
        const v = r[field];
        if (typeof v !== "string") continue;
        if (v.length > max)
          throw new Error("Import item " + (i + 1) + " has a " + field + " longer than " +
            max + " characters; nothing was imported. Shorten it in the file and try again.");
      }
    });
    const seen = new Set(), items = [];
    let skippedInvalid = 0;
    const stats = { droppedTotpSecrets };
    for (const r of rawItems) {
      const it = normalizeItem(r, seen, stats);
      if (it) items.push(it); else skippedInvalid++;
    }
    if (!items.length) throw new Error("No valid items were found in the import file.");
    return { items, skippedInvalid, totalRows: rawItems.length,
      droppedTotpSecrets: stats.droppedTotpSecrets };
  }
  function parsePlainImport(text) { return parsePlainImportReport(text).items; }
  // Exact-content identity for import de-duplication: every user-visible
  // field, excluding id and timestamps. Importing the same file twice
  // must not silently double the vault.
  function itemFingerprint(item) {
    return JSON.stringify([item.type, item.title, item.username, item.password,
      item.url, item.totpSecret, item.totpIssuer, item.digits, item.period,
      item.algorithm, item.category, item.favorite, item.notes]);
  }
  function csvEscape(v) {
    let s = String(v == null ? "" : v);
    // Neutralize spreadsheet formula injection in readable exports.
    // Leading whitespace is included: some spreadsheet parsers trim it
    // before deciding a cell is a formula (OWASP CSV-injection guidance).
    // Also guard a genuine leading apostrophe before a formula char
    // ("'@Home2024"): export adds one more apostrophe so import's
    // csvUnescape removes only the guard and the real value round-trips.
    if (/^'*\s*[=+\-@]/.test(s)) s = "'" + s;
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function toCsv(items) {
    const head = "title,type,username,password,url,totpSecret,totpIssuer,digits,period,algorithm,category,favorite,notes";
    const lines = items.map(it => [it.title, it.type, it.username, it.password, it.url, it.totpSecret, it.totpIssuer, it.digits, it.period, it.algorithm, it.category, it.favorite ? "true" : "false", it.notes].map(csvEscape).join(","));
    return [head].concat(lines).join("\r\n") + "\r\n";
  }
  function searchItems(items, query, filter) {
    filter = filter || {};
    const q = String(query || "").trim().toLowerCase();
    return items.filter(it => {
      if (filter.type && filter.type !== "all" && it.type !== filter.type) return false;
      if (filter.category && filter.category !== "all" && it.category !== filter.category) return false;
      if (filter.favoritesOnly && !it.favorite) return false;
      if (!q) return true;
      return [it.title, it.username, it.url, it.category, it.totpIssuer].join(" ").toLowerCase().includes(q);
    });
  }
  function sortItems(items, sort) {
    const list = items.slice();
    if (sort === "updated") list.sort((a, b) => b.updatedAt - a.updatedAt);
    else if (sort === "created") list.sort((a, b) => b.createdAt - a.createdAt);
    else list.sort((a, b) => (b.favorite - a.favorite) || a.title.localeCompare(b.title));
    return list;
  }

  // Merge backup items into the current vault without duplicating items
  // that are already present. Identity is the item id: an identical item
  // is kept once, a newer version of the same item replaces the older
  // one, and an older backup version never overwrites a newer edit.
  // Items with a new id are added (even if their content matches another
  // item, because two identical logins can be intentional) until the
  // vault limit; updates still apply when the vault is full.
  const ITEM_CONTENT_FIELDS = ["type", "title", "username", "password", "url",
    "totpSecret", "totpIssuer", "digits", "period", "algorithm", "notes",
    "category", "favorite"];
  function mergeVaultItems(currentItems, incomingItems, limit) {
    const cap = Number.isInteger(limit) && limit > 0 ? limit : LIMITS.items;
    const seen = new Set();
    const items = [];
    for (const raw of Array.isArray(currentItems) ? currentItems : []) {
      const item = normalizeItem(raw, seen);
      if (item && items.length < cap) items.push(item);
    }
    const byId = new Map(items.map((item, index) => [item.id, index]));
    let added = 0, updated = 0, alreadyPresent = 0, skipped = 0;
    for (const raw of Array.isArray(incomingItems) ? incomingItems : []) {
      const probe = normalizeItem(raw, new Set());
      if (!probe) { skipped++; continue; }
      const index = byId.get(probe.id);
      if (index !== undefined) {
        const existing = items[index];
        const identical = ITEM_CONTENT_FIELDS.every(f => existing[f] === probe[f]);
        if (identical || probe.updatedAt <= existing.updatedAt) { alreadyPresent++; continue; }
        probe.createdAt = Math.min(existing.createdAt, probe.createdAt);
        items[index] = probe; updated++;
        continue;
      }
      if (items.length >= cap) { skipped++; continue; }
      const item = normalizeItem(raw, seen);
      if (!item) { skipped++; continue; }
      byId.set(item.id, items.length);
      items.push(item); added++;
    }
    return { items, added, updated, alreadyPresent, skipped };
  }

  function summarizeItems(items) {
    const list = Array.isArray(items) ? items : [];
    return { total: list.length,
      logins: list.filter(i => i.type === "login").length,
      totp: list.filter(i => i.type === "totp" || i.totpSecret).length,
      notes: list.filter(i => i.type === "note").length,
      favorites: list.filter(i => i.favorite).length };
  }
  // Local-calendar date stamp for export file names (not UTC, so the name
  // matches the user's day near midnight in every time zone).
  function localDateStamp(date) {
    const d = date instanceof Date && Number.isFinite(date.getTime()) ? date : new Date();
    const pad = n => String(n).padStart(2, "0");
    return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
  }
  const api = { LIMITS, KDF_ITERATIONS, TYPES, CATEGORIES, WORDS, b64, unb64, uid, safeUrl,
    normalizeItem, normalizeVault, normalizeSettings, emptyVault, validateEnvelope, parseEnvelopeText,
    deriveKey, encryptVault, decryptVault, randomInt, generatePassword, generatePassphrase,
    entropyBits, strengthLabel, base32Decode, totpCode, parseOtpauth,
    parsePlainImport, parsePlainImportReport, itemFingerprint, parseCsv, csvUnescape, toCsv, searchItems, sortItems, mergeVaultItems, summarizeItems, localDateStamp,
    SUPPORT_CONFIG, PRO_FEATURES, formatLicenseKey, validateLicenseKey,
    emptyLicenseState, normalizeLicenseState, entitlementsFor };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.SecureForgeCore = api;
})(typeof window !== "undefined" ? window : globalThis);
