# SecureForge

**SecureForge** is an installable encrypted vault for **Android** and **Windows**, published by **A.R.J** under the **FORGE** brand ([github.com/ARJ-CODEX](https://github.com/ARJ-CODEX) · [repository](https://github.com/ARJ-CODEX/secureforge)). It stores logins, TOTP two-factor secrets, and secure notes in one encrypted vault on your device — offline, with no account and no tracking.

![SecureForge icon](icon-192.png)

<!-- download-status:start -->
## Download

**Current version:** 1.0.5 (2026-12-26)

**Official downloads:** [GitHub Releases](https://github.com/ARJ-CODEX/secureforge/releases) (tag `v1.0.5`)

Version 1.0.5 is a native Android release by A.R.J. Download `SecureForge-1.0.5-android.apk` from the official GitHub Releases page above; it is signed with the A.R.J Android release key. There is no Web/PWA release. This download section names only that Android APK: the Windows installer/portable described below are build outputs of this repository and are a download only when a Windows file is actually listed among that release's assets — check the asset list on the release page and do not download Windows builds from anywhere else.

### Verify before installing

- Download only from the official GitHub Releases page above.
- Verify the SHA-256 checksum of every downloaded asset against `SHA256SUMS` published with this release before installing or running it; checksum verification does not replace code signing.
- No Pro checkout is configured in this release, and no payment is taken in the app. To support A.R.J, use the coffee (donate) icon in the app or the official donate page: https://arj-donate.pages.dev. The free version is complete.
- See [CHANGELOG.md](CHANGELOG.md) for version history and update notes. Back up or export your data before updating when the app provides an export option.
<!-- download-status:end -->

## Back button and exiting

Back inside SecureForge works immediately: it closes the open panel, sheet, or view and returns to the previous screen. Back on the main (root) screen does not exit silently; it asks **Stay** or **Exit** first. If unsaved changes or a running operation would be lost, the prompt says so clearly, and unsaved edits ask **Discard** or **Keep editing** instead of being lost silently.

## Quick start

1. Open SecureForge and create a vault with a long master password (several unrelated words work well). Use **Show** to check your typing. There is no password reset.
2. Choose **Login**, **Two-factor code**, or **Secure note** on the welcome screen — only a title is required to save. For a login, the two-factor fields stay hidden until you tap **+ Add a two-factor code for this login**.
3. Go to **Security → Export encrypted backup** and keep the backup file in at least two safe places.

## Install

### Android (APK)
1. Download `SecureForge-*.apk` from the [release assets](https://github.com/ARJ-CODEX/secureforge/releases) (built by the Android workflow in this repository).
2. Open the APK on your phone and allow installation from that source if Android asks.
3. Launch **SecureForge** from your home screen and create your vault.

A signed release build (AAB/APK) requires the owner's Android signing key; see *Building* below. The CI artifact (`SecureForge-Android-debug-test-build.apk`, with `SHA256SUMS`) is a debug build signed with the standard Android debug key, for testing only — the release-signed APK is the one on GitHub Releases.

### Windows (installer or portable)
- **Installer (recommended):** run `SecureForge-Setup-<version>-x64.exe` (NSIS). It installs per-user, lets you choose the folder, and creates Start-menu and desktop shortcuts.
- **Portable:** run `SecureForge-Portable-<version>-x64.exe` directly — no installation.

Unsigned builds may trigger a Windows SmartScreen prompt. Only continue if you obtained the file from A.R.J.

## Features

- **Encrypted vault** — AES-256-GCM with a fresh random IV on every save; key derived with PBKDF2-HMAC-SHA256 at **600,000 iterations** (OWASP guidance) and a 32-byte random salt. Tampering is detected, and current (version 2) envelopes also authenticate their header fields as AES-GCM additional data; older version 1 backups remain readable.
- **Logins, TOTP, secure notes** — live RFC 6238 TOTP codes with countdown, `otpauth://` link parsing, SHA-1/256/512, 6–8 digits.
- **Generator** — random passwords (8–128 chars, character classes, ambiguous-character control) and word passphrases (12 words by default, about 91 bits with the appended number), with entropy estimates. Cryptographically secure randomness, no modulo bias.
- **Organize** — instant search, categories, favorites, type filters, sorting.
- **Auto-lock** — idle timeout (1–60 minutes), lock-on-hide, manual lock; locking drops keys and decrypted data and clears the screen (JavaScript cannot guarantee physical memory wiping — see limits).
- **Clipboard timeout** — copied secrets are cleared after your chosen delay, and on lock, where the platform permits.
- **Encrypted backup/restore** — ciphertext-only `.secureforge.json` files; move your vault between Android and Windows. Restore shows a preview (item counts and backup date) before merge or replace, downloads an encrypted auto-backup of the current vault first, and keeps an on-device undo snapshot.
- **Import** — SecureForge JSON, common vault-export JSON, and CSV, with hostile-data validation, caps (5 MB, 5,000 items per vault), a preview, auto-backup, and undo.
- **Plain export with strong warnings** — JSON/CSV migration export requires typing `EXPORT`.
- **Change master password** — re-encrypts the vault under a fresh salt.
- **Complete guide** — in the app and in [GUIDE.md](GUIDE.md).
- **Free is complete; Pro is prepared, not sold** — the **Pro** tab shows the current plan, planned Pro extras (vault health report, priority support, early access), and license-key activation checked locally for format/checksum (the offline app cannot verify a purchase and contacts no server). No Pro checkout is configured and no payment is taken in the app. To support A.R.J, use the coffee (donate) icon in the app or the official donate page: https://arj-donate.pages.dev — only trust donation details on that official page.
- **Offline by design** — no server, no account, no analytics. The shared app core is also installable as a PWA where supported, as an offline foundation; the supported products are the Android and Windows apps.

## Security model and limits

- The master password is never stored, and there is no separate password verifier to steal: a password is proven only by successful AES-GCM decryption. **There is no password reset** — a forgotten master password means the vault cannot be recovered. Keep encrypted backups.
- At rest, only ciphertext is stored. An unlocked device, malware, or a weak master password can still compromise the vault.
- Key derivation is PBKDF2-HMAC-SHA256 at 600,000 iterations because that is the password KDF Web Crypto provides; it is not memory-hard like Argon2id, so a long master passphrase matters. A fresh random 96-bit IV is used on every save and the salt is replaced when the master password changes.
- If device storage is full or unavailable, a change is refused and the previous vault is kept — SecureForge never reports a save that did not happen. Export an encrypted backup if you see that warning.
- Clipboard clearing is best-effort because platforms restrict clipboard access and other apps may read the clipboard while a secret is on it. Locking also attempts to clear a secret SecureForge copied.
- TOTP codes depend on the device clock being correct (automatic time); the time zone does not affect codes.
- On Android the app window is protected with `FLAG_SECURE`, so screenshots and the recent-apps snapshot do not show the vault, and Android auto-backup of app storage is disabled (`allowBackup=false`); your encrypted exports are the backup path. Lock-on-hide also clears the screen when the app is backgrounded.
- Web Crypto requires a secure context; the installed Android (Capacitor, `https://localhost` scheme) and Windows (Electron) shells provide it.

## Bug reports and contributor credit

A person who submits a valid bug report that A.R.J verifies may opt in to public credit as a development contributor. With explicit consent, the contributor's chosen display name and GitHub profile may be listed in `CONTRIBUTORS.md` and linked from the README or guide.

Credit is never added without both verification and consent. Reporters may remain anonymous or use a pseudonym. Do not include passwords, API keys, private files, personal data, or unredacted security details in a public report. Duplicate, spam, self-promotional, abusive, or unverifiable reports are not eligible for credit.

Contributor credit is recognition only. It does not transfer ownership, copyright, licensing rights, payment rights, or project decision authority. A.R.J remains the owner of this app. A credited contributor may request correction or removal of their public credit. See `CONTRIBUTING.md` for the reporting and opt-in process.

## Distribution and license

SecureForge is proprietary software under the A.R.J License (see [LICENSE](LICENSE)). Because that license is not a free-software license, SecureForge is **not distributed through F-Droid**, whose inclusion policy requires free software; the Android app is distributed as an APK from this repository's releases instead. No F-Droid listing should be trusted unless A.R.J announces one here.

## Building

Requirements: Node.js 20+, JDK 21 + Android SDK for Android.

```bash
npm ci
npm test                 # heavy automated test suite
npm run build:web        # stage shared app into www/ for Capacitor

# Android APK (debug)
npx cap add android      # first time only; generates android/
npm run android:apk      # sync + assembleDebug

# Windows installer + portable (run on Windows)
npm run dist:win
```

CI workflows in `.github/workflows/` build an Android debug test APK (debug-key signed, not release-signed) with its `SHA256SUMS` (`android.yml`), the Windows NSIS installer and portable executable with `SHA256SUMS` (`windows.yml`), and run tests (`ci.yml`). CI never release-signs: release signing keys are owner secrets and are never stored in this repository, and the release-signed APK is published only on GitHub Releases by A.R.J with its `SHA256SUMS`. Do not treat a CI artifact as the signed release.

## Documentation

- [GUIDE.md](GUIDE.md) — complete user guide (also inside the app)
- [CHANGELOG.md](CHANGELOG.md)
- [docs/RESEARCH.md](docs/RESEARCH.md) — standards and competitor research
- [docs/LESSONS_LEARNED.md](docs/LESSONS_LEARNED.md)
- [docs/icon-framing-proof.png](docs/icon-framing-proof.png) — launcher mask framing proof

## License

Proprietary **A.R.J License** — see [LICENSE](LICENSE). All rights reserved by A.R.J.
