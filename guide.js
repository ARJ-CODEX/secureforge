/* SecureForge in-app guide content. Copyright (c) A.R.J. All rights reserved. */
(function (global) {
  "use strict";
  global.SecureForgeGuide = [
    { h: "Download", p: ["Current version: 1.0.0 (development version on main)", "Official downloads: GitHub Releases: https://github.com/ARJ-CODEX/secureforge/releases", "No GitHub Release has been published for this app yet, so there is no official installer to download from that page today. The link is kept here so the first official release is easy to find.", "Platform availability and install steps:", "| Android — APK build configured; not published as a GitHub Release — When published, download the official APK, open it, and allow installation from that source if Android asks. — | Windows — NSIS installer and portable builds configured; not published as a GitHub Release — When published, run the installer or portable executable from the official release. — | Linux — No dedicated Linux package — No Linux installer is currently offered; do not use unofficial packages claiming to be this app. |", "Verify before installing", "- Download only from the official GitHub Releases page above. - When release assets are published, verify the SHA-256 checksum if a checksum file is provided with that release. No checksum is claimed here for an unpublished or older asset. - Android release signing and Windows code signing require owner signing material. Until a release explicitly states otherwise, treat Android builds as debug-signed or unsigned and Windows builds as unsigned; operating-system warnings may appear. - See CHANGELOG.md: CHANGELOG.md for version history and update notes. Back up or export your data before updating when the app provides an export option."] },
    { h: "Quick start", list: [
      "1. Create your vault with a long master password — several unrelated words are strong and easier to type. Tap Show beside a password field to check your typing. There is no password reset.",
      "2. On the welcome screen choose Login, Two-factor code, or Secure note. Only a title is required to save an item.",
      "3. Open Security (encrypted backup is the first section) and export an encrypted backup. Keep that file in at least two safe places."] },
    { h: "What SecureForge is", p: [
      "SecureForge is an installable encrypted vault for Android and Windows, published by A.R.J under the FORGE brand. It stores logins, TOTP two-factor secrets, and secure notes in one encrypted vault on your device.",
      "There is no account, no server, and no tracking. The app works fully offline. Your master password is never stored and never leaves the device."] },
    { h: "Installing", p: [
      "Android: install the SecureForge APK from github.com/ARJ-CODEX/secureforge, then open SecureForge from your home screen. Keep the app updated and allow it to stay in recent apps only if you are comfortable with that; auto-lock protects the vault either way.",
      "Windows: run the SecureForge NSIS installer for a normal installed app with Start-menu and desktop shortcuts, or use the portable executable if you prefer no installation. Unsigned builds may show a Windows SmartScreen prompt; only continue if you obtained the file from A.R.J and trust the source.",
      "Your vault is stored locally inside the installed app on each device. Moving to a new device means exporting an encrypted backup on the old device and restoring it on the new one."] },
    { h: "Creating your vault", p: [
      "On first launch, choose a long master password (a passphrase of several words is a good choice), type it again, and use the Show buttons to check your typing. The form tells you as soon as the two entries match. SecureForge derives a 256-bit AES-GCM key from it with PBKDF2-HMAC-SHA256 at 600,000 iterations and a random salt.",
      "There is no password reset. If you forget the master password, the vault cannot be recovered — by design. Store an encrypted backup and keep the master password somewhere safe."] },
    { h: "Adding items", list: [
      "On an empty vault, pick Login, Two-factor code, or Secure note on the welcome screen. Afterwards use + Add item. Only a title is required (a note also needs its text; a two-factor item also needs its secret key).",
      "Login: title, username, password, website, category, notes. Use Generate for a strong unique password. Two-factor fields stay hidden until you tap + Add a two-factor code for this login.",
      "Two-factor code (TOTP): title and the secret key from the service, or paste its setup link (otpauth://totp/…) and press Fill from link. Codes refresh every period (30 seconds by default); digits, period, and algorithm are under Advanced code settings.",
      "Secure note: free-form encrypted text for recovery codes, keys, and private notes.",
      "Mark important items as favorites and assign categories to find them quickly."] },
    { h: "Finding and using items", p: [
      "Search matches titles, usernames, websites, categories, and issuers. Filter chips narrow by type, category, or favorites, and sorting can be by title, recently updated, or recently created.",
      "Open an item to reveal its password, copy fields, open its website, or see the live TOTP code. Copied secrets are cleared from the clipboard after the timeout you set in Security, where the platform allows it."] },
    { h: "Password generator", p: [
      "The Generator creates random passwords (8–128 characters, with character-class and ambiguous-character options) or word passphrases, using cryptographically secure randomness with no modulo bias. The strength meter estimates entropy in bits and discounts guessable patterns such as common words, keyboard walks, sequences, and repeats; word passphrases are scored per word. Aim for at least 80 bits for important accounts and far more for the master password."] },
    { h: "Locking and auto-lock", p: [
      "Use the Lock button whenever you step away. Auto-lock locks the vault after the idle time you choose in Security, and optionally as soon as the app is hidden or backgrounded. Scrolling counts as activity, and changing the vault in another tab locks this tab so it cannot overwrite the newer vault. Locking discards the encryption key and decrypted items from memory and clears the screen."] },
    { h: "Backup and restore (encrypted)", p: [
      "Security → Export encrypted backup downloads a .secureforge.json file containing only ciphertext. It is protected by your master password and is the recommended way to back up and to move between Android and Windows.",
      "Restore asks for that backup's master password, verifies it by decrypting, and shows a preview (backup date and item counts) before you merge the items into the current vault (items already present are kept once and the newer version of an item wins) or replace the current vault. Before restoring or importing, SecureForge downloads an encrypted auto-backup of the current vault and keeps an undo snapshot (Security → Undo last restore/import); if storage is too full to save that snapshot, SecureForge warns you and the downloaded auto-backup is the way back. Keep backups in at least two safe places."] },
    { h: "Import and plain export (handle with care)", p: [
      "Import accepts SecureForge JSON, a common vault-export JSON shape, and CSV with title/username/password/url/notes/category/totp columns (5 MB limit; a vault holds at most 5,000 items). A preview shows what was found before anything is added. Hostile or malformed rows are validated, capped, and rendered as plain text, never as HTML.",
      "Plain JSON/CSV export contains readable passwords. SecureForge warns you and requires explicit confirmation. Only use it to migrate, store it encrypted, and delete it afterwards."] },
    { h: "Changing the master password", p: [
      "Security → Change master password verifies your current password, then re-encrypts the whole vault under a new password with a fresh salt. Old encrypted backups still open with the old password, so replace your backups after changing it."] },
    { h: "Data safety", list: [
      "Encryption: AES-256-GCM with a fresh random IV on every save; tampering is detected and decryption fails. Current backups also authenticate their header fields; older backups still restore.",
      "Key derivation: PBKDF2-HMAC-SHA256, 600,000 iterations, 32-byte random salt, following OWASP guidance.",
      "The vault file at rest is ciphertext only. An unlocked device, malware, or a weak master password can still compromise it — keep your device locked and updated.",
      "Clipboard clearing is best-effort: some platforms restrict clipboard access, and other apps may read the clipboard while a secret is on it. Locking also attempts to clear a copied secret.",
      "If device storage is full, SecureForge refuses the change and keeps the previous vault instead of reporting a save that did not happen.",
      "Lock-on-hide clears the screen when backgrounded, but this build does not set Android screenshot/recent-apps protection; lock manually before switching apps if that concerns you."] },
    { h: "Pro, license key, and support", p: [
      "Free is the complete vault: up to 5,000 logins, two-factor codes, and secure notes, the generator, encrypted backup and restore, import, and plain export. Nothing already in the app is locked behind Pro.",
      "The Pro tab shows your current plan and the planned Pro extras (vault health report, priority support, early access builds). Pro is not on sale in this build and no payment is taken inside SecureForge.",
      "If A.R.J has issued you a license key (SFPRO-XXXX-XXXX-XXXX-XXXX), enter it under Pro → License key. SecureForge works offline, so the key is checked on your device for format and checksum only; the app cannot verify a purchase and contacts no server. Only the key's last group and a fingerprint are kept, inside your encrypted vault. Remove Pro from this device returns to Free without touching your items.",
      "A.R.J has not published sponsor or crypto payment details for SecureForge yet, so those buttons are disabled placeholders. Do not send money or crypto to any address or link claiming to be SecureForge; real details will only ever appear in the app and at github.com/ARJ-CODEX/secureforge. For help, use github.com/ARJ-CODEX/secureforge/issues and never post passwords or secrets there."] },
    { h: "Troubleshooting", list: [
      "“Wrong master password”: check caps lock and keyboard layout. There is no recovery if the password is truly forgotten; restore an encrypted backup whose password you know.",
      "TOTP codes rejected: confirm the device clock is set automatically; TOTP depends on accurate time. Also confirm digits, period, and algorithm match the service (usually 6 digits, 30 seconds, SHA-1).",
      "Import rejected: files are limited to 5 MB, a vault holds at most 5,000 items, and CSV needs a title or name column.",
      "Vault looks empty after reinstall: the local vault was removed with the app. Restore your encrypted backup."] },
    { h: "Platform notes", p: [
      "Android builds are packaged with Capacitor; the vault uses the WebView's Web Crypto in a secure context and works offline. Windows builds use a hardened Electron shell (sandboxed renderer, context isolation, no Node access for the page) packaged as an NSIS installer and a portable executable.",
      "SecureForge is proprietary software by A.R.J — github.com/ARJ-CODEX/secureforge. See the LICENSE file included with the app."] },
    { h: "Bug reports and contributor credit", p: ["A person who submits a valid bug report that A.R.J verifies may opt in to public credit as a development contributor. With explicit consent, the chosen display name and GitHub profile may be listed in CONTRIBUTORS.md and linked from the README or guide.", "Credit is never added without both verification and consent. Reporters may remain anonymous or use a pseudonym. Do not include passwords, API keys, private files, personal data, or unredacted security details in a public report. Duplicate, spam, self-promotional, abusive, or unverifiable reports are not eligible for credit.", "Contributor credit is recognition only. It does not transfer ownership, copyright, licensing rights, payment rights, or project decision authority. A.R.J remains the owner of this app. A credited contributor may request correction or removal of their public credit. See CONTRIBUTING.md for the reporting and opt-in process."] }
  ];
})(typeof window !== "undefined" ? window : globalThis);
