# SecureForge User Guide

SecureForge is an installable encrypted vault for **Android** and **Windows**, published by **A.R.J** under the **FORGE** brand ([github.com/ARJ-CODEX/secureforge](https://github.com/ARJ-CODEX/secureforge)). It stores logins, TOTP two-factor secrets, and secure notes in one encrypted vault on your device. There is no account, no server, and no tracking; the app works fully offline. Your master password is never stored and never leaves the device. The same guide is available inside the app under **Guide**.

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

## Quick start

1. **Create your vault** with a long master password — several unrelated words are strong and easier to type. Tap **Show** beside a password field to check your typing. There is no password reset.
2. On the welcome screen choose **Login**, **Two-factor code**, or **Secure note**. Only a title is required to save an item.
3. Open **Security** (encrypted backup is the first section) and choose **Export encrypted backup**. Keep that file in at least two safe places.

## Installing

### Android
Install the SecureForge APK from [github.com/ARJ-CODEX/secureforge](https://github.com/ARJ-CODEX/secureforge/releases), then open **SecureForge** from your home screen. If Android asks, allow installation from the source you downloaded the APK from. Keep the app updated.

### Windows
Run the **NSIS installer** (`SecureForge-Setup-<version>-x64.exe`) for a normal installed app with Start-menu and desktop shortcuts, choosing the installation folder if you wish. Or run the **portable** executable (`SecureForge-Portable-<version>-x64.exe`) with no installation. Unsigned builds may show a Windows SmartScreen prompt; only continue if you obtained the file from A.R.J and trust the source.

Your vault is stored locally inside the installed app on each device. Moving to a new device means exporting an encrypted backup on the old device and restoring it on the new one.

## Creating your vault

On first launch, choose a long master password (at least 12 characters; 12 generated words, or another password of at least 80 bits), type it again, and acknowledge that there is no recovery. **Show** buttons let you check your typing, and the form tells you as soon as the two entries match. SecureForge derives a 256-bit AES-GCM key from it with PBKDF2-HMAC-SHA256 at 600,000 iterations and a random 32-byte salt.

**There is no password reset.** If you forget the master password, the vault cannot be recovered — by design. Store an encrypted backup and keep the master password somewhere safe.

## Adding items

On an empty vault, pick **Login**, **Two-factor code**, or **Secure note** directly on the welcome screen. Afterwards use **+ Add item** and choose a type. Only a title is required (a secure note also needs its text; a two-factor item also needs its secret key).

- **Login** — title, username, password, website, category, notes. The **Generate** button inside the editor creates a strong unique password. Two-factor fields are hidden until you tap **+ Add a two-factor code for this login (optional)**.
- **Two-factor code (TOTP)** — title and the secret key from the service, or paste its setup link (`otpauth://totp/…`) and press **Fill from link**. Codes refresh every period (30 seconds by default) with a countdown bar. Digits (6–8), period, and algorithm (SHA-1/256/512) live under **Advanced code settings** for the rare service that differs.
- **Secure note** — free-form encrypted text for recovery codes, keys, and private notes.

Mark important items as **favorites** and assign **categories** to find them quickly. Leaving the editor with unsaved changes asks before discarding them.

## Finding and using items

Search matches titles, usernames, websites, categories, and issuers. Filter chips narrow by type, category, or favorites; sorting can be by title, recently updated, or recently created. Open an item to reveal its password, copy fields, open its website, or read the live TOTP code. Copied secrets are cleared from the clipboard after the timeout set in **Security**, where the platform allows it.

Navigation: every sheet has a **Close** button and a **Back** action; **Escape** and the browser/Android back gesture close sheets and return through sections.

## Password generator

The **Generator** creates random passwords (8–128 characters, with character-class and ambiguous-character options) or word passphrases, using cryptographically secure randomness with no modulo bias. The strength meter estimates entropy in bits and discounts guessable patterns (common words and leetspeak, keyboard walks, sequences, and repeats); word passphrases are scored per word. Each generated word adds 7 bits, so the 12-word default with its appended number carries about 91 bits. Aim for at least 80 bits for important accounts and at least that much for the master password. **Use in new login** starts an item with the generated password filled in.

## Locking and auto-lock

Use the **Lock** button whenever you step away. Auto-lock locks the vault after the idle time chosen in **Security** (1–60 minutes, or never — not recommended), and optionally as soon as the app is hidden or backgrounded. Scrolling and reading count as activity, the countdown badge warns during the final 30 seconds, and changing the vault in another tab locks this tab instead of letting it overwrite the newer vault. A countdown badge shows the remaining time. Locking discards the encryption key and decrypted items from memory and clears the screen. If the editor has unsaved changes when auto-lock or lock-on-hide fires, those changes are discarded for security and the lock message says so plainly; save before stepping away.

## Backup and restore (encrypted)

**Security → Export encrypted backup** saves a `.secureforge.json` file containing only ciphertext, protected by your master password. This is the recommended way to back up and to move between Android and Windows. Keep backups in at least two safe places.

**Restore encrypted backup** asks for that backup's master password and verifies it by decrypting, then shows a **preview** (backup date and item counts). Inside an unlocked vault you choose **Merge** (add to the current vault; items already present are kept once, a newer version of the same item replaces the older one, and an older backup never overwrites a newer edit) or **Replace** (use the backup, including its master password). On the lock screen, restore replaces the vault stored on the device — useful after reinstalling. Before any restore or plain import, SecureForge downloads an encrypted **auto-backup** of the current vault and keeps an **undo snapshot** on the device; use **Security → Undo last restore/import** (or the lock-screen button) to go back. Undo also restores the master password from snapshot time. If device storage is too full to save the undo snapshot, SecureForge says so plainly and removes any older snapshot so Undo can never roll back to the wrong vault; keep the downloaded auto-backup in that case.

## Import and plain export (handle with care)

**Import** accepts SecureForge JSON, a common vault-export JSON shape, and CSV with `title,username,password,url,notes,category,totp` columns (5 MB file limit; a vault holds at most 5,000 items). A preview shows what was found and how much room is left before anything is added. Hostile or malformed rows are validated, capped, and rendered as plain text, never as HTML.

**Plain JSON/CSV export** contains readable passwords and TOTP secrets. SecureForge warns you and requires typing `EXPORT`. Only use it to migrate, store it encrypted, and delete it afterwards.

## Changing the master password

**Security → Change master password** verifies your current password, then re-encrypts the whole vault under the new password with a fresh salt. Old encrypted backups still open with the old password, so export a fresh backup afterwards and retire the old ones.

## Data safety

- **Encryption:** AES-256-GCM with a fresh random 12-byte IV on every save; tampering is detected and decryption fails. Current backups (version 2) also authenticate the header fields; older version 1 backups still restore.
- **Key derivation:** PBKDF2-HMAC-SHA256, 600,000 iterations, 32-byte random salt, following OWASP guidance. Hostile backup files with absurd work factors are rejected before derivation. PBKDF2 is not memory-hard like Argon2id (Web Crypto does not provide Argon2id), so use a long master passphrase.
- There is no stored password verifier; your password is proven only by successful decryption.
- The vault at rest is ciphertext only. An unlocked device, malware, or a weak master password can still compromise it — keep your device locked and updated.
- If device storage is full, SecureForge refuses the change and keeps the previous vault rather than reporting a save that did not happen.
- Clipboard clearing is best-effort: some platforms restrict clipboard access, and other apps may read the clipboard while a secret is on it. Locking also attempts to clear a copied secret.
- On Android the app window uses FLAG_SECURE, so screenshots and the recent-apps snapshot do not show the vault, and Android auto-backup of app storage is disabled; encrypted exports are the backup path. Lock-on-hide also clears the screen when backgrounded.
- **Delete vault** in Security permanently removes the vault stored in the app on that device (type `DELETE` to confirm). Exported backups are not affected.

## Pro, license key, and support

**Free is the complete vault:** up to 5,000 logins, two-factor codes, and secure notes, the generator, encrypted backup and restore, import, and plain export. Nothing already in the app is locked behind Pro.

The **Pro** tab shows your current plan and the planned Pro extras (vault health report, priority support, early access builds). **Pro is not on sale in this build and no payment is taken inside SecureForge.**

If A.R.J has issued you a license key (`SFPRO-XXXX-XXXX-XXXX-XXXX`), enter it under **Pro → License key**. SecureForge works offline, so the key is checked on your device for format and checksum only; the app cannot verify a purchase and contacts no server. Only the key's last group and a fingerprint are kept, inside your encrypted vault. **Remove Pro from this device** returns to Free without touching your items.

To support A.R.J, use the coffee (donate) icon in the Pro panel, which opens the official donate page: https://arj-donate.pages.dev. Only trust donation details on that official page; do not send money or crypto to any address or link claiming to be SecureForge from anywhere else. For help, use the [issues page](https://github.com/ARJ-CODEX/secureforge/issues) and never post passwords or secrets there.

## Troubleshooting

- **“Wrong master password”** — check caps lock and keyboard layout. There is no recovery if the password is truly forgotten; restore an encrypted backup whose password you know.
- **TOTP codes rejected** — confirm the device clock is set automatically; TOTP depends on accurate time. Also confirm digits, period, and algorithm match the service (usually 6 digits, 30 seconds, SHA-1).
- **Import rejected** — files are limited to 5 MB, a vault holds at most 5,000 items, and CSV needs a title or name column.
- **Vault empty after reinstall** — the local vault was removed with the app. Restore your encrypted backup from the lock screen.
- **Damaged vault message** — the stored data failed validation. Restore an encrypted backup, download the damaged data for inspection, or erase and start again.

## Platform notes

- **Android:** packaged with Capacitor and distributed as an APK from the repository releases. SecureForge is proprietary A.R.J software, so it is not distributed through F-Droid, which requires a free-software license; the vault uses Web Crypto in a secure context (`https://localhost` scheme, no cleartext) and works offline. The Android back gesture closes sheets and returns through sections.
- **Windows:** hardened Electron shell — sandboxed renderer, context isolation, no Node access for the page, strict navigation and permission denial, single-instance behavior — packaged as an NSIS installer and a portable executable.
- The shared app core can also be installed as a PWA where supported, as an offline foundation; the supported products are the Android and Windows apps.

SecureForge is proprietary software by A.R.J — [github.com/ARJ-CODEX/secureforge](https://github.com/ARJ-CODEX/secureforge). See the `LICENSE` file included with the app.

## Bug reports and contributor credit

A person who submits a valid bug report that A.R.J verifies may opt in to public credit as a development contributor. With explicit consent, the contributor's chosen display name and GitHub profile may be listed in `CONTRIBUTORS.md` and linked from the README or guide.

Credit is never added without both verification and consent. Reporters may remain anonymous or use a pseudonym. Do not include passwords, API keys, private files, personal data, or unredacted security details in a public report. Duplicate, spam, self-promotional, abusive, or unverifiable reports are not eligible for credit.

Contributor credit is recognition only. It does not transfer ownership, copyright, licensing rights, payment rights, or project decision authority. A.R.J remains the owner of this app. A credited contributor may request correction or removal of their public credit. See `CONTRIBUTING.md` for the reporting and opt-in process.

## Back button and exiting

Back inside the app returns to the previous screen or closes the open dialog immediately. If a form has unsaved changes, Back first asks whether to discard or keep editing. On the main (root) screen, the Android Back button and closing the desktop window ask Stay or Exit before the app closes, with a clear warning when unsaved work or a running operation (a vault save, file picker, or share sheet) would be lost.
