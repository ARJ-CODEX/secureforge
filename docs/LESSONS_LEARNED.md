# SecureForge Lessons Learned

Recorded during the 1.0.0 build for reuse in later FORGE apps.

## Decisions and lessons

- **Present the product, not the implementation.** The owner clarified SecureForge is an installable Android/Windows app. README, guide, and marketing copy lead with APK / NSIS installer / portable; the shared web/PWA core is described only as the offline foundation.
- **KDF choice is runtime-bound.** Web Crypto offers PBKDF2 only, so OWASP's 600,000-iteration PBKDF2-HMAC-SHA256 parameter is the correct standards-based setting; document why Argon2id is not used instead of silently picking a weaker custom scheme.
- **Validate before deriving.** A hostile backup can specify an absurd PBKDF2 iteration count and hang unlock. Range-check envelope fields (iterations, salt/IV lengths, base64, size) before any expensive work.
- **Fresh IV per save, fresh salt per password.** AES-GCM security collapses on IV reuse; generate the IV inside the encrypt function so callers cannot forget.
- **Never render user data as HTML.** Building DOM with `textContent` everywhere removes the entire XSS class for imported/hostile items; a test asserts no `innerHTML` assignment exists in app code.
- **Clipboard clearing needs a fallback policy.** Clipboard reads are often denied. Verify-and-clear when readable; otherwise clear only while focused so a later copy in another app is not erased.
- **Unsaved-change confirmation only when dirty.** Snapshot the editor form on open and compare on close/Back/Escape; confirm only when data would actually be lost.
- **Icon safe zone first.** Insetting the brand frame ~10.5% (frame corners inside the full-canvas circle mask; a 9% inset left corner pixels outside the circle) keeps the complete artwork visible under circle, squircle, and rounded-square launcher masks at 32px; proof sheet generated with the icon script.
- **Fuse motifs instead of stacking generic symbols.** The original shield-plus-key icon read as generic security clip art. The redesign fuses three motifs into one mark — shield silhouette, vault-door wheel with red locking-bolt studs and spokes, and a keyhole pierced through the red hub — so the icon is recognizable as SecureForge at 32px by its red center and bolted gold ring alone. Keep every fused element bold (no detail thinner than ~4% of canvas) so the fusion survives small sizes, and mirror the same geometry in the SVG master.
- **Tests must include RFC vectors.** TOTP correctness is proven against RFC 6238 Appendix B for all three hashes, not by eyeballing a code.
- **Packaging honesty.** CI can build APK/NSIS/portable artifacts, but release signing needs owner secrets. Workflows and docs state this plainly instead of implying store-ready signed builds.

## Bugs caught by testing during development

- Editor type switching initially left login fields in the saved candidate for TOTP/note items; candidate construction now blanks fields that do not belong to the chosen type.
- Auto-lock badge kept counting while a modal was open; activity tracking now covers pointer/keyboard across the whole app, and lock clears modal/sheet state.
- `[hidden]` was overridden by `display:grid` on the lock/app views, stacking both screens; caught by visual screenshot inspection, fixed with `[hidden]{display:none!important}` and a computed-style browser assertion. Property-based checks (`element.hidden`) cannot catch this class of bug.
- Search re-rendering stole input focus; the grid now re-renders independently of the toolbar.

## Reusable patterns

- `core.js` as a dependency-free UMD module: pure logic + Web Crypto, unit-testable in Node, shared by Android/Windows/PWA shells.
- Envelope format with explicit `format`/`version`/`kdf`/`cipher` fields for future migration.
- CDP-driven real-Chromium interaction tests with screenshots and overflow/console checks.

## Pro / monetization architecture (added after 1.0.0)

- **Never gate what already shipped free.** Pro entitlements cover planned extras only; the free plan remains the complete vault, so adding a paid path cannot break existing users' workflows or trust.
- **Offline license checks are typo protection, not payment proof.** A checksum in shipped code can be reproduced by anyone, so the UI, guide, and README say plainly that activation is a local format/checksum check and that the app cannot verify a purchase. Claiming otherwise would be fake DRM.
- **Store the minimum license state.** Only the key's last group, a fingerprint, and activation date are kept, inside the encrypted vault (so encrypted backups carry the entitlement and plain exports never do); the full key is never persisted.
- **Placeholders must be visibly disabled and anti-scam.** Sponsor/crypto buttons stay disabled with "not configured yet" labels until the owner supplies real details, plus an explicit warning not to send funds to addresses claiming to be the app. Inventing a wallet or checkout to look finished would endanger users.
- **Entitlement state is hostile input too.** License state restored from a backup is normalized (plan/status/last-group/fingerprint shapes) before it can switch any flag on, and unknown shapes fall back to Free.

## Verification pass lessons

- **Mutate-then-save is a false-success bug.** Changing in-memory state before `localStorage.setItem` means a quota failure leaves the screen showing data that was never persisted. Build a candidate, encrypt, write, and only then commit; every caller (editor, settings, license, import, restore, password change) follows the same transaction.
- **Overwrite needs preview + auto-backup + undo.** Decrypting a backup is not consent to replace: show counts/date, download an encrypted auto-backup, and keep a ciphertext-only undo snapshot. Undo must also clear on vault deletion so deleted data cannot resurrect.
- **Optional assets must not be in `cache.addAll`.** One missing icon rejects the whole service-worker install. Required shell assets use `addAll`; optional binaries use `Promise.allSettled`, and offline asset misses return 504 instead of HTML.
- **Authenticate the envelope header.** AES-GCM alone does not bind KDF parameters or the creation date; version 2 uses them as additional data while version 1 stays readable.
- **Lock-on-hide must know about the file picker.** Backgrounding for the OS picker is not abandonment; suppress hide-locking while picking, and re-check idle time on return because background timers are throttled.
- **Render caps and per-period caching keep large vaults smooth.** 200 cards at a time plus TOTP codes cached per counter avoid layout and HMAC storms with thousands of items.

## Re-review lessons

- **Flex items do not shrink below their label by default.** A fixed-width Lock button next to content-sized rail buttons slid offscreen at 360px and vanished at large fonts. Every rail button now flexes from a zero basis with `min-width: 0` and wrapping labels; verify with real Chromium at 280-390px and 150%/200% root font size, checking the button's bounding box, not just document scroll width (fixed bars can overflow without widening the document).
- **Length x pool-size is not entropy.** It rated twenty identical characters "Strong" and a generated 5-word passphrase at ~180 bits. Discount common words/leet, keyboard walks, sequences, and repeats, and score passphrases per word.
- **Merge by identity and timestamp, not by appending.** Re-merging the same backup duplicated every item. Same id + identical content is kept once; the newer `updatedAt` wins; an older backup never overwrites a newer edit.
- **A snapshot that failed to write must delete the stale one.** Otherwise Undo silently restores an earlier state while claiming to undo the latest operation. Report the failure and point at the downloaded auto-backup.
- **Reading is activity, and other tabs are writers.** Scroll/wheel reset the idle timer, the file picker pauses auto-lock, and a `storage` event locks a stale tab before its next save can overwrite a newer vault.

## Contributor credit policy

- Verified bug reporters may opt in to public credit by chosen display name and GitHub profile.
- Never publish contributor credit without both verification and explicit consent; anonymous and pseudonymous reporting must remain available.
- Keep private data, secrets, and sensitive security details out of public reports and contributor entries.
- Credit is recognition only and does not change A.R.J ownership, copyright, licensing, payment, or decision authority.

## Back law (2026-12-17)

- Root-exit prompt was missing: Android Back / desktop close exited silently. The shipped Android shell is the manual WebView shell in `native-build/build-android-shells.py`, not Capacitor, so Capacitor `backButton` listeners never fire in the APK; the shell now delegates Back to `window.__arjBack()` and the web layer asks Stay/Exit at root, with stronger wording for unsaved data or running operations. Desktop close asks through `window.__arjRequestExit()`.
- Lesson: verify which native shell actually ships before trusting framework back handlers; test root Back, dirty-form Back, and window close on a real device/desktop before release.

## Permanent-test audit 2026-12-17 (group A, Android early)

- Evidence grading is mandatory: mock/unit = E1, real Chromium/dex/APK
  tools = E2, packaged artifact = E3, real phone/hardware = E4. This audit
  reached E2 (real Chromium overflow/CSP/focus/Back checks, real
  aapt2/dexdump on the staged APK); real-phone install/launch/Back/icon
  framing is still E4-untested and must be stated upfront.
- Added `tests/permanent-tests.test.mjs` (10 tests): strict CSP with no
  `unsafe-inline`, no inline style attributes or injected `<style>`
  (dynamic widths via CSSOM only — the GameBoostForge 100%-bar trap),
  root Back Stay/Exit + Escape + single-dialog guard + focus restore,
  maskable icon opaque full-bleed verified from real PNG pixels,
  overflow guards, timer cleanup (no `unref`), service-worker precache
  completeness, corrupt-data/busy guards, hostile core inputs.
- Android shell: added adaptive-icon layers (foreground artwork fitted
  inside the 66/108 safe circle), round icons for every density, and
  `android:roundIcon`; removed the unused INTERNET permission (the app
  makes no network requests; external links open in the browser).
  Dex completeness re-verified: 7 classes including anonymous `$1`-`$4`
  and `ArjBridge` (the HabitForge crash lesson).
- Fixed: maskable icon was transparent and identical to the any-purpose icon; rebuilt opaque full-bleed glossy black with artwork inside the 66/108 safe circle (also synced `www/` copy). Decorative background rings overflow the viewport by design but are clipped by `#bg{overflow:hidden}` — verified no document horizontal scroll at 360/412/800px. SW cache bumped.
