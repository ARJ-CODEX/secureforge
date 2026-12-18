# Changelog

Official downloads: https://github.com/ARJ-CODEX/secureforge/releases

All notable changes to SecureForge are recorded here. SecureForge is published by A.R.J under the FORGE brand.

## [1.0.3] - 2026-12-18

- Scroll and layout fixes: long unbreakable tokens in the in-app guide now wrap (`overflow-wrap:anywhere`) instead of widening the layout beyond the phone screen, and the bottom navigation rail now shares its width with the Lock button (5:1 flex) instead of squeezing Lock to a few pixels. Service worker cache bumped to `secureforge-v9`.

## [1.0.2] - 2026-12-17

- Back law: Back on the main screen and closing the desktop window now ask Stay or Exit first, with a clear warning when unsaved work or a running operation would be lost. Internal Back stays immediate unless a form has unsaved changes.

## Unreleased

## 1.0.1 — 2026-12-16

- Added a prominent Download section near the top of the README and guide with version 1.0.1, honest platform availability, official GitHub Releases link, install steps, checksum guidance, signing status, and changelog link.


- Added an opt-in contributor-credit policy for verified bug reporters, with consent, privacy, and anti-spam safeguards.
- Re-review fixes: the Lock button and every rail destination now stay fully on screen on narrow phones and at large system font sizes (labels wrap inside their buttons); the strength meter no longer rates guessable passwords such as repeated characters, keyboard walks, sequences, or leetspeak common words as strong, and generated passphrases are scored per word; merging a backup keeps identical items once, applies newer versions, and never lets an older backup overwrite a newer edit; a failed undo snapshot is reported plainly and any stale snapshot is removed so Undo cannot roll back to the wrong vault; scrolling counts as auto-lock activity, auto-lock does not fire while the file picker is open, and changing the vault in another tab locks this tab instead of being overwritten.

- Verification and hardening pass: transactional saves (a storage-quota failure now refuses the change and keeps the previous vault instead of reporting success); restore/import preview with item counts and backup date, encrypted auto-backup download before overwrite, and an on-device undo snapshot; envelope version 2 authenticates header fields as AES-GCM additional data while version 1 backups still restore; master-password Unicode normalization with legacy fallback; service worker caches optional binary icons best-effort so a missing PNG/ICO never breaks offline install, with an SVG icon fallback in the manifest and UI; clipboard secret cleared on lock as well as on timeout; lock-on-hide no longer fires while the OS file picker is open and idle auto-lock is enforced immediately on return; CSV export neutralizes spreadsheet formula injection and import handles BOM files and otpauth setup links in common exports; strict Base32/otpauth validation; local-date export file names; 200-card render cap and per-period TOTP caching for smooth large vaults; generator length slider now reaches the documented 128 characters; honest limits documented (PBKDF2 vs Argon2id, no stored verifier, clipboard and recent-apps snapshot limits, proprietary license means no F-Droid distribution); "unlimited" wording corrected to the real 5,000-item cap. Heavy stress tests added (5,000-item vault, hostile imports, repeated saves/generator/TOTP, missing-icon service worker) and browser workflows extended (quota rollback, import/restore preview and undo, 3,000-item vault, zombie-timer check).

- Pro & Support section: new **Pro** tab showing the current plan (Free stays the complete vault; nothing existing is gated), planned Pro extras with entitlement flags (vault health report, priority support, early access), and license-key activation (`SFPRO-…`) validated locally for format and checksum only — honestly labelled as not purchase verification, with only the key's last group and a fingerprint stored inside the encrypted vault and a remove-Pro path that leaves items untouched. Sponsor and crypto payment buttons are disabled placeholders: A.R.J has not published payment details yet, no wallet address or checkout is invented, and users are warned not to send funds to addresses claiming to be SecureForge. Support links to the repository issues page. README, GUIDE.md, and the in-app guide document the same rules.

- Usability pass for first-time users: plain-language create/unlock screens with Show/Hide password toggles and live match feedback; an empty vault now shows only three clear starting choices (Login, Two-factor code, Secure note) plus restore/guide instead of search, sort, stats, and filter clutter; login editor hides two-factor fields behind one optional toggle and advanced code settings behind a disclosure; clearer labels (2FA codes, Fill from link, Add/Remove favorite, look-alike characters); Generator puts Copy first; Security puts encrypted backup first and groups readable export under a danger zone; quick-start steps added to the guide and README. Security behavior is unchanged.
- Ownership metadata: repository URL (github.com/ARJ-CODEX/secureforge) added to the app, guide, README, license, and package metadata; A.R.J remains the only named owner/author, and third-party product names were removed from research notes (platform/API names remain only where technically necessary).

- Icon framing-law fix: brand frame inset increased so its corners stay inside circle, squircle, and rounded-square launcher masks with zero cropped pixels; maskable icon keeps the complete framed mark with transparency outside the frame; faint resampling halo removed so outside-frame pixels are strictly transparent at every size including favicons. Framing proof now masks the icon itself over a checker tile with no filler disc.

- Redesigned the SecureForge icon as a distinctive vault/shield fusion: an arched gold shield containing a vault-door wheel with eight red locking-bolt studs, dial ticks, and three spokes around a red hub pierced by a gold keyhole. Flat 2D FORGE glossy black/gold/red, no white or off-white, transparent outside the brand frame, complete inside the maskable safe zone. All PNG, maskable, Apple touch, favicon, ICO, build, and SVG icons regenerated with a new launcher framing proof.

## 1.0.0

- Initial release: installable Android (Capacitor APK) and Windows (Electron NSIS installer + portable) encrypted vault.
- AES-256-GCM vault with PBKDF2-HMAC-SHA256 key derivation at 600,000 iterations, random 32-byte salt, fresh IV per save, tamper detection, and hostile-envelope validation.
- Logins, RFC 6238 TOTP (SHA-1/256/512, 6–8 digits, otpauth:// parsing), and secure notes.
- Password and passphrase generator with entropy estimates.
- Search, categories, favorites, type filters, and sorting.
- Auto-lock with countdown, lock-on-hide, manual lock, clipboard timeout.
- Encrypted backup/restore (merge or replace), JSON/CSV import with validation, plain export behind typed confirmation.
- Change master password with full re-encryption.
- Distinct FORGE shield/key icon with launcher-mask framing proof; PWA/offline foundation.
- Complete user guide in the app and in GUIDE.md.
- Heavy automated tests: crypto round-trips, RFC 6238 vectors, hostile data, generator properties, packaging and brand checks, plus real-Chromium interaction tests.
