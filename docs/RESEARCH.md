# SecureForge Research Notes

Research completed before implementation. SecureForge is an installable Android and Windows app by A.R.J (FORGE brand); the shared web core is the offline implementation foundation.

## Authoritative standards consulted

- **OWASP Password Storage Cheat Sheet** — Argon2id is preferred for password storage; where PBKDF2 is used (it is the KDF available in Web Crypto), PBKDF2-HMAC-SHA256 needs **600,000 iterations** (PBKDF2-HMAC-SHA512: 220,000). SecureForge uses PBKDF2-HMAC-SHA256 at 600,000 iterations with a 32-byte random salt, because Web Crypto has no Argon2id and shipping a hand-rolled or WASM KDF adds supply-chain and audit risk. Iteration counts in imported envelopes are range-checked (100,000–2,000,000) to prevent denial-of-service via hostile backups.
- **Web Crypto API (MDN / W3C)** — `crypto.subtle` requires a secure context (HTTPS, localhost, Capacitor's `https://localhost`, Electron file app). AES-GCM is authenticated encryption; a fresh random 12-byte IV per encryption is mandatory, keys should be non-extractable. SecureForge derives a non-extractable AES-256-GCM key and generates a fresh IV on every save.
- **RFC 6238 (TOTP) / RFC 4226 (HOTP)** — default 30-second step, HMAC-SHA-1 default with SHA-256/512 allowed, dynamic truncation. Implemented directly and verified against all RFC 6238 Appendix B vectors for SHA-1/256/512. Secrets are Base32 (RFC 4648); `otpauth://` links follow the de-facto Key URI format.
- **Electron security guidance** — context isolation on, Node integration off, process sandbox on, only load local content, validate IPC, restrict navigation/window-open and permissions. The Windows shell follows the full checklist and exposes a single narrow preload capability (validated external-link opening).
- **Capacitor documentation** — `appId` in reverse-domain form, `webDir` pointing at built web assets, Android scheme `https`, no cleartext. SecureForge uses `com.arj.secureforge`, stages assets into `www/`, and requests no Android permissions beyond defaults.
- **WCAG / platform accessibility** — visible focus, 44px touch targets, aria labels/live regions, `prefers-reduced-motion` support, keyboard Escape/Back behavior.

## Competitor landscape (feature expectations)

Mainstream password managers set user expectations: encrypted vault with strong KDF, generator, TOTP, categories/favorites/search, auto-lock, clipboard clearing, encrypted backup, import from other managers, and installable Android/Windows apps. SecureForge covers these locally and offline, without accounts or cloud sync; sync is intentionally out of scope for 1.0.0 and encrypted-backup files are the transfer mechanism. SecureForge keeps the vault inside the installed app with explicit encrypted export.

## Platform limits (honest constraints)

- Web Crypto has no Argon2id; PBKDF2 at OWASP parameters is the standards-based choice in this runtime. Unlock takes a noticeable fraction of a second by design.
- Clipboard clearing is best-effort: browsers/WebViews may deny clipboard reads; SecureForge verifies content when readable and otherwise clears only while focused.
- Android release signing and Windows code signing require owner keys/certificates that are never stored in the repository; CI builds debug artifacts (the Android debug APK is signed with the standard Android debug key, not the A.R.J release key; Windows builds are unsigned) until signing secrets are configured. Unsigned Windows builds may show SmartScreen prompts.
- Local storage inside the app is removed on uninstall; encrypted backups are the recovery path.
- No biometric unlock in 1.0.0 (platform keystore integration is a future enhancement); the master password is the single factor.

## Decisions

- Single encrypted envelope (whole-vault AES-GCM) instead of per-item encryption: simpler integrity story, atomic saves, metadata (titles/categories) also encrypted. Trade-off: every save re-encrypts the vault; measured fast for thousands of items.
- No third-party runtime dependencies in the app core: smaller attack surface, full offline behavior, reproducible builds.
- Plain export exists for migration but is gated behind typed confirmation and explicit warnings.
