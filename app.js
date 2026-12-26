/* SecureForge application. Copyright (c) A.R.J. All rights reserved.
   All user data is rendered with textContent; no user HTML is ever injected. */
(function () {
  "use strict";
  const Core = window.SecureForgeCore;
  const STORE_KEY = "secureforge.vault.v1";
  const UNDO_KEY = "secureforge.vault.undo.v1"; // previous ciphertext only, for restore/import undo
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));

  let envelope = null;        // encrypted envelope object (at rest)
  let session = null;         // { vault, key, salt, iterations } while unlocked
  let view = "vault";
  let query = "", typeFilter = "all", categoryFilter = "all", favoritesOnly = false;
  let lastActivity = Date.now();
  let tickTimer = null, clipboardTimer = null, clipboardValue = null;
  let sheetState = null;      // { kind, itemId, dirty, snapshot }
  let deadSheetEntry = false; // current history entry is a UI-closed sheet's
  let modalResolve = null;
  let pickingFile = false;    // suppress lock-on-hide while the OS file picker is open
  let sharingFile = false;    // suppress lock-on-hide while the Android share sheet is open
  const totpCache = new Map(); // itemId -> { counter, code } avoids re-signing every second
  const gen = { mode: "password", length: 20, lower: true, upper: true, digits: true,
    symbols: true, ambiguous: false, words: 12, separator: "-", capitalize: true, number: true, value: "" };

  function h(tag, attrs, children) {
    const el = document.createElement(tag);
    if (attrs) for (const [k, v] of Object.entries(attrs)) {
      if (k === "class") el.className = v;
      else if (k === "text") el.textContent = v;
      else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
      else if (v === true) el.setAttribute(k, "");
      else if (v !== false && v != null) el.setAttribute(k, v);
    }
    for (const c of [].concat(children || [])) {
      if (c == null) continue;
      el.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
    }
    return el;
  }
  function toast(message, isError) {
    const t = h("div", { class: "toast" + (isError ? " err" : ""), role: "status", text: message });
    const root = $("#toastRoot");
    while (root.children.length >= 3) root.firstChild.remove();
    root.appendChild(t);
    setTimeout(() => { t.style.opacity = "0"; setTimeout(() => t.remove(), 300); }, 3600);
  }
  function isNative() {
    return !!(window.Capacitor && window.Capacitor.isNativePlatform &&
      window.Capacitor.isNativePlatform());
  }
  // Opening a website: the Android WebView has no window.open target, so
  // _blank is a dead button there. Native goes through the Capacitor
  // Browser plugin (system browser / Custom Tab); desktop uses its
  // external-open bridge; only a real browser uses window.open.
  async function openWebsite(url) {
    try {
      if (window.SecureForgeDesktop && window.SecureForgeDesktop.openExternal) {
        const opened = await window.SecureForgeDesktop.openExternal(url);
        if (opened === false) throw new Error("desktop refused the address");
        return;
      }
      const plugins = window.Capacitor && window.Capacitor.Plugins;
      if (isNative() && plugins && plugins.Browser && plugins.Browser.open) {
        await plugins.Browser.open({ url }); return;
      }
      if (isNative()) throw new Error("no browser plugin");
      // With noopener, window.open returns null even on success (that
      // is the spec, so the new page gets no opener reference), which
      // means a popup-blocked open cannot be detected this way. Do not
      // fake detection with a dead null/false check, and do not drop
      // noopener to regain it: a hostile item website must never get
      // a window.opener handle on the vault tab.
      window.open(url, "_blank", "noopener,noreferrer");
    } catch {
      toast("Could not open the website. Copy the address and open it in your browser.", true);
    }
  }
  // Static external links (issues page)
  // are plain target=_blank anchors, which are dead in the Android
  // WebView just like window.open was. Route a plain left click through
  // openWebsite (Capacitor Browser on Android, desktop bridge on
  // Windows, window.open in a browser) and allow https only; the href
  // stays for copy/right-click, and modified clicks keep the browser's
  // own new-tab behavior where there is a browser.
  function externalClick(url) {
    return e => {
      if (e.defaultPrevented || e.button !== 0 ||
          e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      if (/^https:\/\//i.test(url)) openWebsite(url);
      else toast("Could not open the website. Copy the address and open it in your browser.", true);
    };
  }
  function externalLink(url, text, className) {
    return h("a", { class: className || "", href: url, target: "_blank",
      rel: "noopener noreferrer", text, onclick: externalClick(url) });
  }

  // The single A.R.J link set (GitHub, apps home, donate) plus the
  // (c) A.R.J line. Menu-only: it is built here and placed only inside
  // the Pro panel support box (renderPro), reachable via the Pro tab.
  // There is deliberately no copy in the rail/bottom nav, on the lock
  // screen, or in any footer, in any state or at any width.
  function arjLinks() {
    const link = (url, label, title, child) => h("a", { href: url, target: "_blank",
      rel: "noopener noreferrer", "aria-label": label, title, onclick: externalClick(url) }, [child]);
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 16 16"); svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", "M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z");
    svg.appendChild(path);
    return h("div", { class: "arj-links-wrap" }, [
      h("nav", { class: "arj-links", "aria-label": "A.R.J links" }, [
        link("https://github.com/ARJ-CODEX", "A.R.J on GitHub", "GitHub", svg),
        link("https://arj-apps.pages.dev", "A.R.J apps", "A.R.J apps",
          h("img", { src: "arj-home.webp", alt: "" })),
        link("https://arj-donate.pages.dev", "Support A.R.J", "Support A.R.J",
          h("img", { src: "arj-donate.webp", alt: "" }))
      ]),
      h("p", { class: "arj-copy", text: "\u00A9 A.R.J" })
    ]);
  }
  let exportSeq = 0; // makes every Android CACHE export copy unique
  // Android WebView ignores a[download] blob links, so native exports go
  // through Capacitor Filesystem + the system share sheet. Resolves true
  // only when the file was handed off; callers must not claim success or
  // proceed past an auto-backup when this resolves false.
  async function download(name, text, type) {
    const plugins = window.Capacitor && window.Capacitor.Plugins;
    if (isNative() && plugins && plugins.Filesystem && plugins.Share) {
      let written = null, shared = false;
      // Export names carry only a day stamp, so two same-kind exports on
      // one day would share one CACHE path: the second write would
      // overwrite the first copy and the first export's grace-period
      // delete would then remove the second copy while its recipient
      // may still be reading it. Give every CACHE copy a unique name
      // (the share title keeps the friendly name); the startup cleanup
      // pattern still matches the unique names.
      const unique = Date.now().toString(36) + "-" + (++exportSeq).toString(36) +
        "-" + Math.random().toString(36).slice(2, 8);
      const cacheName = /(\.secureforge\.json|\.[^.]+)$/.test(name)
        ? name.replace(/(\.secureforge\.json|\.[^.]+)$/, "-" + unique + "$1")
        : name + "-" + unique;
      sharingFile = true;
      try {
        written = await plugins.Filesystem.writeFile(
          { path: cacheName, data: text, directory: "CACHE", encoding: "utf8" });
        await plugins.Share.share({ title: name, files: [written.uri] });
        shared = true;
        return true;
      } catch {
        toast("Export was cancelled or could not be shared. Nothing was exported.", true);
        return false;
      } finally {
        // The CACHE copy may hold readable secrets (plain export) and
        // must not linger, but deleting it the instant Share resolves
        // can starve a recipient app that reads the granted URI lazily.
        // After a successful share, delete after a grace period with
        // retries; a cancelled/failed share has no recipient, so delete
        // immediately. A copy stranded by an app kill is removed by the
        // startup cleanup below.
        if (written && plugins.Filesystem.deleteFile) {
          const remove = async attempt => {
            try { await plugins.Filesystem.deleteFile({ path: cacheName, directory: "CACHE" }); }
            catch { if (attempt < 3) setTimeout(() => remove(attempt + 1), 15000); }
          };
          if (shared) setTimeout(() => remove(1), 60000);
          else await remove(1); // cancelled: same retry path, not one attempt
        }
        sharingFile = false; markActivity();
      }
    }
    if (isNative()) {
      toast("Export is unavailable in this Android build. Nothing was exported.", true);
      return false;
    }
    // Windows shell: a blob a[download] click cannot report whether the
    // user cancelled the save dialog, so it must never gate a Replace
    // on its "success". The desktop bridge shows the real save dialog
    // and resolves only after the file is actually written; cancel or
    // a write error resolves false and the caller stops.
    const desktop = window.SecureForgeDesktop;
    if (desktop && typeof desktop.saveFile === "function") {
      try {
        const result = await desktop.saveFile(name, text);
        if (result && result.ok) return true;
        toast(result && result.canceled
          ? "Export was cancelled. Nothing was exported."
          : "Export could not be saved. Nothing was exported.", true);
        return false;
      } catch {
        toast("Export could not be saved. Nothing was exported.", true);
        return false;
      }
    }
    const blob = new Blob([text], { type: type || "application/json" });
    const url = URL.createObjectURL(blob);
    const a = h("a", { href: url, download: name });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    return true;
  }
  function stamp() { return Core.localDateStamp(); }
  function cloneVault(vault) { return JSON.parse(JSON.stringify(vault || session.vault)); }

  // ---------- Modal ----------
  function closeModal(result) {
    $("#modalRoot").replaceChildren();
    if (modalResolve) { const r = modalResolve; modalResolve = null; r(result); }
  }
  function confirmModal(opts) {
    return new Promise(resolve => {
      modalResolve = resolve;
      const root = $("#modalRoot");
      const input = opts.typed ? h("input", { type: "text", autocomplete: "off",
        "aria-label": "Type " + opts.typed + " to confirm", placeholder: "Type " + opts.typed }) : null;
      const okBtn = h("button", { class: "btn " + (opts.danger ? "danger" : "primary"), text: opts.okLabel || "Confirm" });
      if (input) { okBtn.disabled = true; input.addEventListener("input", () => { okBtn.disabled = input.value !== opts.typed; }); }
      okBtn.addEventListener("click", () => closeModal(true));
      const cancelBtn = h("button", { class: "btn ghost", text: "Cancel", onclick: () => closeModal(false) });
      const modal = h("div", { class: "modal", role: "alertdialog", "aria-modal": "true", "aria-label": opts.title }, [
        h("h3", { text: opts.title }),
        h("p", { class: "modal-body", text: opts.body }),
        input ? h("label", { text: "Type " + opts.typed + " to continue" }) : null, input,
        h("div", { class: "row-actions" }, [cancelBtn, okBtn])
      ]);
      const back = h("div", { class: "modal-back" }, [modal]);
      back.addEventListener("mousedown", e => { if (e.target === back) closeModal(false); });
      root.replaceChildren(back);
      (input || cancelBtn).focus();
    });
  }
  // Multi-choice modal (e.g. Merge / Replace / Cancel). Resolves the chosen
  // value, or null when cancelled. Body text may contain line breaks.
  function choiceModal(opts) {
    return new Promise(resolve => {
      modalResolve = resolve;
      const buttons = opts.choices.map(c =>
        h("button", { class: "btn " + (c.kind || ""), text: c.label,
          onclick: () => closeModal(c.value) }));
      buttons.push(h("button", { class: "btn ghost", text: "Cancel", onclick: () => closeModal(null) }));
      const modal = h("div", { class: "modal", role: "alertdialog", "aria-modal": "true", "aria-label": opts.title }, [
        h("h3", { text: opts.title }), h("p", { class: "modal-body", text: opts.body }),
        h("div", { class: "row-actions" }, buttons)
      ]);
      const back = h("div", { class: "modal-back" }, [modal]);
      back.addEventListener("mousedown", e => { if (e.target === back) closeModal(null); });
      $("#modalRoot").replaceChildren(back);
      buttons[buttons.length - 1].focus();
    });
  }
  function promptPasswordModal(title, body) {
    return new Promise(resolve => {
      modalResolve = resolve;
      const input = h("input", { type: "password", autocomplete: "off", "aria-label": "Backup master password" });
      const err = h("div", {});
      const okBtn = h("button", { class: "btn primary", text: "Decrypt backup" });
      okBtn.addEventListener("click", () => { const v = input.value; input.value = ""; closeModal(v || null); });
      input.addEventListener("keydown", e => { if (e.key === "Enter") okBtn.click(); });
      const modal = h("div", { class: "modal", role: "dialog", "aria-modal": "true", "aria-label": title }, [
        h("h3", { text: title }), h("p", { text: body }), err,
        h("label", { text: "Backup master password" }), input,
        h("div", { class: "row-actions" }, [
          h("button", { class: "btn ghost", text: "Cancel", onclick: () => closeModal(null) }), okBtn])
      ]);
      const back = h("div", { class: "modal-back" }, [modal]);
      back.addEventListener("mousedown", e => { if (e.target === back) closeModal(null); });
      $("#modalRoot").replaceChildren(back);
      input.focus();
    });
  }

  // ---------- Storage ----------
  function loadEnvelope() {
    let raw = null;
    try { raw = localStorage.getItem(STORE_KEY); } catch { raw = null; }
    if (!raw) return { status: "none" };
    try {
      if (raw.length > Core.LIMITS.envelopeBytes * 1.4) throw new Error("Stored vault is too large.");
      envelope = Core.validateEnvelope(JSON.parse(raw));
      return { status: "ok" };
    } catch (e) { return { status: "corrupt", error: e.message, raw }; }
  }
  function loadEnvelopeRaw() {
    try { return localStorage.getItem(STORE_KEY); } catch { return null; }
  }
  // Another tab may have replaced the vault while this tab was locked,
  // picking/sharing a file, or awaiting crypto. The storage event is a
  // courtesy, not a guarantee, so every commit re-reads storage and
  // refuses to overwrite an envelope this tab did not start from.
  function storedEnvelopeIs(expected) {
    const raw = loadEnvelopeRaw();
    if (!expected) return raw === null;
    if (!raw) return false;
    try {
      return JSON.stringify(Core.validateEnvelope(JSON.parse(raw))) ===
        JSON.stringify(Core.validateEnvelope(expected));
    } catch { return false; }
  }
  function assertStoredEnvelopeIs(expected) {
    if (!storedEnvelopeIs(expected))
      throw new Error("The vault was changed in another tab; nothing was changed. Unlock the current vault to continue.");
  }
  // Persist an envelope, throwing a clear error on quota/unavailable
  // storage. Callers must commit in-memory state only after this succeeds,
  // so a failed save never looks successful and never half-applies.
  function persistEnvelope(env) {
    const text = JSON.stringify(env);
    try { localStorage.setItem(STORE_KEY, text); }
    catch {
      toast("Could not save: device storage is full or unavailable (" +
        Math.round(text.length / 1024) + " KB vault). Nothing was changed. " +
        "Free space or export an encrypted backup now.", true);
      throw new Error("storage");
    }
    return text;
  }
  // Erase the stored vault and verify removal; never claim deletion when
  // storage refused (H6: swallowed removeItem failures).
  function eraseStoredVault() {
    try { localStorage.removeItem(STORE_KEY); } catch { return false; }
    try { return localStorage.getItem(STORE_KEY) === null; } catch { return false; }
  }
  // Transactional save: encrypt the candidate vault, write it, and only
  // then commit it as the live vault. On failure the live vault, the stored
  // envelope, and the screen all keep the previous state (rollback).
  let saveQueue = Promise.resolve();
  let vaultOpsInFlight = 0; // queued/running vault operations (Back warning)
  // Every vault-replacing operation (save, master-password change) runs
  // through this one queue; an operation outside it could persist an
  // envelope encrypted under a stale key/session over a newer one.
  function enqueueVaultOp(run) {
    vaultOpsInFlight++;
    const tracked = async () => {
      try { return await run(); } finally { vaultOpsInFlight--; }
    };
    const pending = saveQueue.then(tracked, tracked);
    saveQueue = pending.catch(() => {});
    return pending;
  }
  // candidate may be a mutator function: it receives a fresh clone of the
  // latest committed vault *inside* the queue, so two rapid changes can
  // never clone the same stale vault and silently drop the first change.
  function saveVault(candidate, opts) {
    // Serialize saves: concurrent encrypt/persist races must never let an
    // older candidate overwrite a newer one. Session is rechecked after
    // the async encrypt so a lock during saving cannot resurrect state.
    return enqueueVaultOp(async () => {
      const startSession = session;
      if (!startSession) throw new Error("Vault is locked.");
      const startEnvelope = envelope;
      assertStoredEnvelopeIs(startEnvelope);
      const next = typeof candidate === "function"
        ? candidate(cloneVault(startSession.vault))
        : (candidate || startSession.vault);
      const result = await Core.encryptVault(next, null,
        { key: startSession.key, salt: startSession.salt, iterations: startSession.iterations });
      if (session !== startSession) throw new Error("Vault locked while saving; nothing was changed.");
      assertStoredEnvelopeIs(startEnvelope);
      // Undo snapshot inside the queue, after earlier saves have landed
      // and immediately before this commit replaces the envelope: a
      // snapshot taken outside the queue could capture an envelope that
      // a queued save was about to supersede, so Undo would roll back
      // past a change the user had already made.
      const priorUndoRaw = opts && opts.snapshotLabel ? captureUndoRaw() : null;
      const snapshotOk = opts && opts.snapshotLabel
        ? saveUndoSnapshot(opts.snapshotLabel) : null;
      try { persistEnvelope(result.envelope); }
      catch (e) {
        // The commit failed, so the new snapshot must not stay behind
        // (it would later roll back past unrelated changes) and the
        // previous undo snapshot it replaced is restored as-is.
        if (opts && opts.snapshotLabel) restoreUndoRaw(priorUndoRaw);
        throw e;
      }
      envelope = result.envelope;
      session.vault = Core.normalizeVault(next);
      totpCache.clear();
      return snapshotOk;
    });
  }
  // Keep the previous ciphertext so a restore/import can be undone. Only
  // ciphertext is stored, under its own key, with a label and time.
  function saveUndoSnapshot(label) {
    if (!envelope) return false;
    try {
      localStorage.setItem(UNDO_KEY, JSON.stringify(
        { label, savedAt: Date.now(), envelope }));
      return true;
    } catch {
      // Never leave an older snapshot behind: after this restore/import
      // it would roll back to the wrong vault while looking current.
      clearUndoSnapshot();
      return false;
    }
  }
  // Undo availability must never be claimed when the snapshot could not
  // be written (for example when device storage is full).
  function undoNote(snapshotOk) {
    return snapshotOk
      ? " Undo is available in Security."
      : " Warning: the undo snapshot could not be saved because device storage is full or unavailable. Keep the downloaded encrypted auto-backup; it is the way back.";
  }
  function undoSnapshotState() {
    let raw = null;
    try { raw = localStorage.getItem(UNDO_KEY); } catch { return "none"; }
    if (!raw) return "none";
    return loadUndoSnapshot() ? "ok" : "corrupt";
  }
  function loadUndoSnapshot() {
    try {
      const raw = localStorage.getItem(UNDO_KEY);
      if (!raw) return null;
      const data = JSON.parse(raw);
      return { label: String(data.label || "previous vault").slice(0, 80),
        savedAt: Number.isFinite(data.savedAt) ? data.savedAt : null,
        envelope: Core.validateEnvelope(data.envelope) };
    } catch { return null; }
  }
  function clearUndoSnapshot() { try { localStorage.removeItem(UNDO_KEY); } catch {} }
  // Raw undo-slot capture/restore so a failed commit can put back the
  // exact previous snapshot instead of leaving its own behind.
  function captureUndoRaw() {
    try { return localStorage.getItem(UNDO_KEY); } catch { return null; }
  }
  function restoreUndoRaw(raw) {
    try {
      if (raw === null) localStorage.removeItem(UNDO_KEY);
      else localStorage.setItem(UNDO_KEY, raw);
    } catch {}
  }
  async function undoLastRestore() {
    const snap = loadUndoSnapshot();
    if (!snap) { toast("There is no undo snapshot on this device.", true); return; }
    const when = snap.savedAt ? new Date(snap.savedAt).toLocaleString("en-US") : "an earlier time";
    if (!(await confirmModal({ title: "Undo and restore previous vault?", danger: true,
      okLabel: "Restore previous vault",
      body: "This replaces the current device vault with the encrypted snapshot saved " + when +
        " (" + snap.label + "), including its master password at that time. " +
        "Changes made since then will be lost. You will need to unlock again." }))) return;
    const wasUnlocked = !!session;
    try {
      // Through the queue: a save still in flight must land (or fail on
      // its session recheck) before the snapshot replaces the envelope,
      // never persist over the restored vault afterwards.
      await enqueueVaultOp(async () => {
        if (!storedEnvelopeIs(envelope))
          throw new Error("changed-in-another-tab");
        persistEnvelope(snap.envelope);
        clearUndoSnapshot();
        envelope = snap.envelope;
      });
    } catch (e) {
      if (e && e.message === "changed-in-another-tab")
        toast("The vault was changed in another tab, so undo was not applied. Unlock the current vault to continue.", true);
      return;
    }
    lockApp("Previous vault restored. Unlock with its master password.");
    renderLock();
    // From the lock screen there is no session, so lockApp above
    // returns early and its confirmation toast never shows; say it
    // here or the undo looks like it silently did nothing.
    if (!wasUnlocked)
      toast("Previous vault restored. Unlock with its master password.");
  }
  function previewText(vault, env) {
    const sum = Core.summarizeItems(vault.items);
    const created = env && env.createdAt
      ? new Date(env.createdAt).toLocaleString("en-US") +
        (env.version >= 2 ? " (authenticated)" : " (date not authenticated in this older backup)")
      : "unknown";
    return "Backup created: " + created + "\n" +
      "Items: " + sum.total + " (" + sum.logins + " logins, " + sum.totp +
      " with two-factor codes, " + sum.notes + " secure notes, " + sum.favorites + " favorites)";
  }

  // ---------- Lock screen ----------
  function strengthUI(input, bar, label) {
    input.addEventListener("input", () => {
      const bits = Core.entropyBits(input.value);
      bar.style.width = Math.min(100, bits / 1.4) + "%";
      label.textContent = input.value ? "Estimated strength: " + Core.strengthLabel(bits) + " (" + bits + " bits)" : "";
    });
  }
  // Keep an editor password field's Show/Hide toggle in sync when the
  // password is revealed programmatically (Generate, generator "Use in
  // new login") instead of by tapping the toggle itself.
  function syncPasswordToggle(input) {
    const row = input && input.parentElement;
    const btn = row && row.querySelector("[data-password-toggle]");
    if (!btn) return;
    const shown = input.type !== "password";
    btn.textContent = shown ? "Hide" : "Show";
    btn.setAttribute("aria-pressed", String(shown));
  }
  // Wrap a password input with a Show/Hide toggle so long passphrases can
  // be checked while typing, especially on phones.
  function passwordField(input, what) {
    const btn = h("button", { class: "btn", type: "button", text: "Show",
      "aria-pressed": "false", "aria-label": "Show " + what });
    btn.addEventListener("click", () => {
      const show = input.type === "password";
      input.type = show ? "text" : "password";
      btn.textContent = show ? "Hide" : "Show";
      btn.setAttribute("aria-pressed", String(show));
      btn.setAttribute("aria-label", (show ? "Hide " : "Show ") + what);
      input.focus();
    });
    return h("div", { class: "field-row" }, [input, btn]);
  }
  function renderLock() {
    $("#appView").hidden = true;
    $("#lockView").hidden = false;
    closeSheet(true); closeModal(false);
    const body = $("#lockBody"); body.replaceChildren();
    const state = loadEnvelope();
    if (state.status === "corrupt") {
      body.append(
        h("div", { class: "error", role: "alert", text: "The stored vault is damaged or invalid: " + state.error }),
        h("p", { class: "muted", text: "Restore an encrypted backup, download the damaged data for inspection, or erase it and start again." }),
        h("div", { class: "row-actions" }, [
          h("button", { class: "btn primary", text: "Restore encrypted backup", onclick: () => restoreFromLock() }),
          h("button", { class: "btn", text: "Download damaged data", onclick: () => download("secureforge-damaged-vault.txt", state.raw, "text/plain") }),
          h("button", { class: "btn danger", text: "Erase and start again", onclick: async () => {
            if (await confirmModal({ title: "Erase damaged vault?", danger: true, typed: "ERASE",
              body: "This permanently deletes the stored vault data on this device. Encrypted backups you exported elsewhere are not affected." })) {
              if (!eraseStoredVault()) { toast("Could not erase the stored vault: device storage is unavailable. It has not been deleted.", true); return; }
              clearUndoSnapshot();
              envelope = null; renderLock();
            } } })
        ]));
      return;
    }
    if (state.status === "none") {
      const pw = h("input", { type: "password", autocomplete: "off", id: "setupPw", "aria-label": "Master password" });
      const pw2 = h("input", { type: "password", autocomplete: "off", id: "setupPw2", "aria-label": "Confirm master password" });
      const bar = h("i", {}), label = h("div", { class: "strength-label" });
      strengthUI(pw, bar, label);
      const ack = h("input", { type: "checkbox", id: "setupAck" });
      const matchLabel = h("div", { class: "strength-label", "aria-live": "polite" });
      const syncMatch = () => {
        matchLabel.textContent = !pw2.value ? "" :
          pw.value === pw2.value ? "Passwords match." : "Passwords do not match yet.";
      };
      pw.addEventListener("input", syncMatch); pw2.addEventListener("input", syncMatch);
      const err = h("div", {});
      const btn = h("button", { class: "btn primary block", type: "submit", text: "Create encrypted vault" });
      const form = h("form", { "aria-label": "Create vault" }, [
        h("h2", { class: "lock-heading", text: "Create your vault" }),
        h("p", { class: "muted lock-intro", text: "One master password unlocks everything in SecureForge. It is never stored or sent anywhere." }),
        h("label", { for: "setupPw", text: "Master password (at least 12 characters)" }),
        passwordField(pw, "master password"),
        h("p", { class: "hint", text: "Tip: use 12 generated words (about 91 bits with the appended number) or another password of at least 80 bits." }),
        h("div", { class: "strength" }, [bar]), label,
        h("label", { for: "setupPw2", text: "Type it again" }), passwordField(pw2, "confirmation password"),
        matchLabel,
        h("div", { class: "warn", text: "There is no password reset. If you forget this password, nobody can recover your vault." }),
        h("label", { class: "check" }, [ack, h("span", { text: "I understand, and I will keep an encrypted backup (Security \u2192 Export encrypted backup)." })]),
        err, btn,
        h("p", { class: "muted lock-alt", text: "Moving from another device?" }),
        h("button", { class: "btn ghost block", type: "button", text: "Restore encrypted backup", onclick: () => restoreFromLock() })
      ]);
      form.addEventListener("submit", async e => {
        e.preventDefault(); err.replaceChildren();
        const fail = m => err.appendChild(h("div", { class: "error", role: "alert", text: m }));
        if (pw.value.length < 12) { fail("Master password must be at least 12 characters. A 12-word generated passphrase is much stronger."); pw.focus(); return; }
        if (pw.value.length > 1024) { fail("Master password must be at most 1,024 characters."); pw.focus(); return; }
        if (pw.value !== pw2.value) { fail("Passwords do not match."); pw2.focus(); return; }
        if (!ack.checked) { fail("Please tick the box to confirm you understand there is no password recovery."); ack.focus(); return; }
        btn.disabled = true; btn.textContent = "Deriving key (600,000 iterations)…";
        try {
          const fresh = Core.emptyVault();
          const result = await Core.encryptVault(fresh, pw.value, {});
          if (loadEnvelopeRaw() !== null) {
            renderLock();
            // renderLock replaced this form, so the form's error box is
            // detached; report via toast or the message is silently lost.
            toast("A vault was created in another tab; unlock it instead of replacing it.", true);
            return;
          }
          persistEnvelope(result.envelope); // commit only after the write succeeds
          // A stale undo snapshot from a previous vault must never
          // resurrect it over this newly created one.
          clearUndoSnapshot();
          session = { vault: fresh, key: result.key, salt: result.salt, iterations: result.iterations };
          envelope = result.envelope;
          pw.value = pw2.value = "";
          enterApp();
          toast("Vault created. Choose what to add first.");
        } catch (ex) { session = null;
          // "storage" is persistEnvelope's sentinel; it already showed
          // the plain storage-full toast, never leak the raw sentinel.
          if (!ex || ex.message !== "storage")
            fail((ex && ex.message) || "Could not create the vault."); }
        btn.disabled = false; btn.textContent = "Create encrypted vault";
      });
      body.appendChild(form);
      pw.focus();
      return;
    }
    // Unlock existing vault.
    const pw = h("input", { type: "password", autocomplete: "off", id: "unlockPw", "aria-label": "Master password" });
    const err = h("div", {});
    const btn = h("button", { class: "btn primary block", type: "submit", text: "Unlock vault" });
    const form = h("form", { "aria-label": "Unlock vault" }, [
      h("h2", { class: "lock-heading", text: "Unlock your vault" }),
      h("label", { for: "unlockPw", text: "Master password" }), passwordField(pw, "master password"), err, btn,
      h("p", { class: "muted", text: "Forgot it? There is no reset. You can restore an encrypted backup whose password you know." }),
      h("button", { class: "btn ghost block", type: "button", text: "Restore encrypted backup instead", onclick: () => restoreFromLock() }),
      loadUndoSnapshot() ? h("button", { class: "btn ghost block", type: "button",
        text: "Undo last restore/import", onclick: () => undoLastRestore() }) : null
    ]);
    form.addEventListener("submit", async e => {
      e.preventDefault(); err.replaceChildren();
      if (!pw.value) { err.appendChild(h("div", { class: "error", role: "alert", text: "Enter your master password." })); return; }
      btn.disabled = true; btn.textContent = "Unlocking…";
      try {
        // Re-read at submit: another tab may have replaced the vault
        // while this lock screen sat open; never unlock (and later
        // overwrite) the stale envelope captured at render time.
        const freshState = loadEnvelope();
        if (freshState.status !== "ok") { renderLock(); return; }
        const startEnvelope = envelope;
        const result = await Core.decryptVault(startEnvelope, pw.value);
        // Decryption takes a while; another tab may have replaced the
        // vault meanwhile. Entering with the stale vault would let
        // this tab's next save fight the newer envelope, so refuse
        // and reload the lock screen for the current vault instead.
        if (!storedEnvelopeIs(startEnvelope)) {
          pw.value = "";
          renderLock();
          toast("The vault was changed in another tab while unlocking, so this unlock was not applied. Unlock the current vault to continue.", true);
          return;
        }
        session = { vault: result.vault, key: result.key, salt: result.salt, iterations: result.iterations };
        // Legacy KDF upgrade: a vault below the current iteration
        // default can only be re-derived where the master password
        // exists, which is here at unlock (the session deliberately
        // never retains the password, so a later save cannot do it).
        // Re-encrypt the same vault under a fresh salt at the current
        // default and persist only if storage still holds the exact
        // envelope just unlocked; any failure keeps the legacy
        // envelope and the unlocked session exactly as they were.
        if (result.iterations < Core.KDF_ITERATIONS) {
          try {
            const upgraded = await Core.encryptVault(result.vault, pw.value,
              { iterations: Core.KDF_ITERATIONS });
            if (storedEnvelopeIs(startEnvelope)) {
              persistEnvelope(upgraded.envelope);
              envelope = upgraded.envelope;
              session = { vault: result.vault, key: upgraded.key,
                salt: upgraded.salt, iterations: upgraded.iterations };
            }
          } catch (e) {
            // Storage toast already shown; the legacy envelope is
            // untouched and this unlock still proceeds with it.
            if (e && e.message === "storage")
              toast("Vault unlocked. Its older key-derivation settings could not be upgraded because storage is unavailable; SecureForge will retry at the next unlock.", true);
          }
          // The upgrade derive is another window for another tab to
          // replace the vault; never enter with a stale session.
          if (!storedEnvelopeIs(envelope)) {
            session = null; pw.value = "";
            renderLock();
            toast("The vault was changed in another tab while unlocking, so this unlock was not applied. Unlock the current vault to continue.", true);
            return;
          }
        }
        pw.value = "";
        enterApp();
      } catch (ex) {
        err.appendChild(h("div", { class: "error", role: "alert", text: ex.message }));
        pw.select();
      }
      btn.disabled = false; btn.textContent = "Unlock vault";
    });
    body.appendChild(form);
    pw.focus();
  }

  async function pickFile(accept) {
    pickingFile = true;
    try {
      return await new Promise(resolve => {
        const input = h("input", { type: "file", accept, class: "sr-only", "aria-label": "Choose file" });
        document.body.appendChild(input);
        let settled = false;
        const settle = f => {
          if (settled) return; settled = true;
          window.removeEventListener("focus", onReturn);
          document.removeEventListener("visibilitychange", onReturn);
          input.remove(); resolve(f);
        };
        // Some WebViews never fire "cancel": when the window regains
        // focus/visibility with no file chosen, treat it as a cancel so
        // pickingFile cannot suppress auto-lock forever.
        const onReturn = () => {
          if (document.hidden) return; // picker just opened, not a return
          setTimeout(() => {
            if (!input.files || !input.files.length) settle(null);
          }, 600);
        };
        input.addEventListener("change", () => settle(input.files[0] || null));
        input.addEventListener("cancel", () => settle(null));
        window.addEventListener("focus", onReturn);
        document.addEventListener("visibilitychange", onReturn);
        // Hard cap: a WebView that fires no change/cancel/focus event at
        // all must not suppress auto-lock forever.
        setTimeout(() => settle(null), 5 * 60 * 1000);
        try { input.click(); } catch { settle(null); }
      });
    } finally { pickingFile = false; markActivity(); }
  }
  async function readFileText(file, maxBytes) {
    if (!file) return null;
    if (file.size > maxBytes) throw new Error("File is too large.");
    return file.text();
  }
  async function restoreFromLock() {
    try {
      const file = await pickFile(".json,application/json");
      if (!file) return;
      const text = await readFileText(file, Core.LIMITS.envelopeBytes);
      let env; try { env = Core.parseEnvelopeText(text); }
      catch { toast("That file is not a valid SecureForge encrypted backup.", true); return; }
      const password = await promptPasswordModal("Restore encrypted backup",
        "Enter the master password that protects this backup. Restoring replaces the vault stored on this device.");
      if (!password) return;
      const result = await Core.decryptVault(env, password);
      const rawCurrent = loadEnvelopeRaw();
      const hadVault = !!rawCurrent;
      let currentEnvelope = null;
      if (rawCurrent) {
        try { currentEnvelope = Core.validateEnvelope(JSON.parse(rawCurrent)); } catch { currentEnvelope = null; }
      }
      const corruptCurrent = hadVault && !currentEnvelope;
      if (!(await confirmModal({ title: "Replace device vault?", danger: true, okLabel: "Replace vault",
        body: previewText(result.vault, env) + "\n\n" +
          (!hadVault ? "No vault is currently stored on this device."
            : corruptCurrent
              ? "The vault currently stored on this device is damaged, so no undo snapshot can be kept for it. Before replacing, SecureForge downloads the damaged data as-is for inspection; restoring then permanently replaces it."
              : "This replaces the vault currently stored on this device. Before replacing, SecureForge downloads an encrypted auto-backup of the current vault and keeps an undo snapshot on this device.") }))) return;
      let snapshotOk = true;
      const priorUndoRaw = captureUndoRaw();
      if (hadVault) {
        const backedUp = await download(
          corruptCurrent ? "secureforge-damaged-vault-before-restore-" + stamp() + ".txt"
            : "secureforge-auto-backup-before-restore-" + stamp() + ".secureforge.json",
          corruptCurrent ? rawCurrent : JSON.stringify(currentEnvelope, null, 2),
          corruptCurrent ? "text/plain" : "application/json");
        if (!backedUp) return; // never replace without the promised backup
        if (currentEnvelope) {
          envelope = currentEnvelope;
          snapshotOk = saveUndoSnapshot("before lock-screen restore");
        } else { clearUndoSnapshot(); snapshotOk = false; }
      }
      if (loadEnvelopeRaw() !== rawCurrent) {
        restoreUndoRaw(priorUndoRaw);
        throw new Error("The vault was changed in another tab during restore; nothing was changed. Try again from the current vault.");
      }
      try { persistEnvelope(env); }
      catch (e) { restoreUndoRaw(priorUndoRaw); throw e; }
      // Restoring onto an empty device must not keep a stale undo
      // snapshot from some previous vault either.
      if (!hadVault) clearUndoSnapshot();
      envelope = env;
      session = { vault: result.vault, key: result.key, salt: result.salt, iterations: result.iterations };
      enterApp();
      toast("Encrypted backup restored." +
        (corruptCurrent ? " The damaged previous vault was downloaded before replacing; undo is not available for it."
          : hadVault ? undoNote(snapshotOk) : ""),
        hadVault && !snapshotOk);
    } catch (e) { if (!e || e.message !== "storage") toast(e.message, true); }
  }

  // ---------- App shell ----------
  function enterApp() {
    $("#lockBody").replaceChildren(); // drop lock-screen form from the DOM
    $("#lockView").hidden = true;
    $("#appView").hidden = false;
    lastActivity = Date.now();
    startTicker();
    showView("vault", true);
    $("#main").focus({ preventScroll: true });
  }
  function lockApp(reason) {
    if (!session) return;
    // Locking (auto-lock, lock-on-hide, another tab) cannot keep a
    // plaintext editor draft without defeating the lock, so the draft
    // is discarded — but never silently.
    if (reason && sheetState && sheetState.dirty)
      reason += " Unsaved editor changes were discarded.";
    session = null; sheetState = null; deadSheetEntry = false;
    gen.value = "";
    totpCache.clear();
    // Best-effort: do not leave a copied secret behind after locking.
    clearClipboardNow();
    clearClipboardTimer(); clipboardValue = null;
    stopTicker();
    closeModal(false); // a discard/confirm dialog must not outlive the lock
    // Neutralize the sheet's history entry: the sheet is gone, so a
    // leftover sfSheet entry would eat a Back press after unlocking.
    try { history.replaceState({ sfView: view }, ""); } catch {}
    $("#sheetRoot").replaceChildren();
    $$(".panel").forEach(p => p.replaceChildren());
    renderLock();
    if (reason) toast(reason);
  }
  function startTicker() {
    stopTicker();
    tickTimer = setInterval(tick, 1000);
  }
  function stopTicker() { if (tickTimer) { clearInterval(tickTimer); tickTimer = null; } }
  function tick() {
    if (!session || pickingFile || sharingFile) return; // OS picker/share sheet is not inactivity
    const mins = session.vault.settings.autoLockMinutes;
    const badge = $("#autoLockBadge");
    if (mins > 0) {
      const left = mins * 60 - Math.floor((Date.now() - lastActivity) / 1000);
      if (left <= 0) { lockApp("Vault auto-locked after inactivity."); return; }
      badge.textContent = "Auto-lock " + Math.floor(left / 60) + ":" + String(left % 60).padStart(2, "0");
      badge.classList.toggle("warn-badge", left <= 30);
      badge.title = left <= 30 ? "Auto-lock is about to lock the vault. Interact with the app to stay unlocked."
        : "Auto-lock countdown";
    } else { badge.textContent = ""; badge.classList.remove("warn-badge"); }
    updateTotpDisplays();
  }
  function markActivity() { lastActivity = Date.now(); }
  // Reading counts as activity too: scrolling or using the wheel must not
  // let the vault lock mid-read. Events are cheap timestamp writes.
  ["pointerdown", "keydown", "touchstart", "touchmove", "wheel", "scroll", "input", "change"].forEach(ev =>
    document.addEventListener(ev, () => { if (session) markActivity(); }, { passive: true, capture: ev === "scroll" }));
  // Another tab replacing the vault must not be silently overwritten by
  // this tab's next save: lock here and make the user unlock the new vault.
  window.addEventListener("storage", e => {
    if (!session || (e.key !== null && e.key !== STORE_KEY)) return;
    if (e.newValue !== JSON.stringify(envelope))
      lockApp("The vault was changed in another tab, so this tab locked to avoid overwriting it. Unlock to continue.");
  });
  document.addEventListener("visibilitychange", () => {
    if (!session || pickingFile || sharingFile) return;
    if (document.hidden && session.vault.settings.lockOnHide)
      lockApp("Vault locked because the app was hidden.");
    else if (!document.hidden) tick(); // enforce idle auto-lock immediately on return
  });
  window.addEventListener("pagehide", () => {
    if (session && !pickingFile && !sharingFile && session.vault.settings.lockOnHide)
      lockApp("Vault locked because the app was hidden.");
  });
  window.addEventListener("focus", () => { if (session) tick(); });
  window.addEventListener("beforeunload", e => {
    if (sheetState && sheetState.dirty) { e.preventDefault(); e.returnValue = ""; }
  });

  const VIEW_META = {
    vault: ["Vault", "Your encrypted items"],
    generator: ["Generator", "Strong passwords and passphrases, generated on-device"],
    settings: ["Security", "Encrypted backup first, then locking, import, and master password"],
    guide: ["Guide", "Complete SecureForge user guide"],
    pro: ["Pro & Support", "Free stays complete; Pro, license key, and sponsoring"]
  };
  function showView(name, replace) {
    if (!session) return; // locked mid-await: never render vault data
    view = name;
    $$(".rail-btn[data-view]").forEach(b => b.setAttribute("aria-selected", String(b.dataset.view === name)));
    for (const key of Object.keys(VIEW_META)) $("#panel-" + key).hidden = key !== name;
    $("#viewTitle").textContent = VIEW_META[name][0];
    $("#viewSub").textContent = VIEW_META[name][1];
    $("#addBtn").style.visibility = name === "vault" ? "visible" : "hidden";
    if (name === "vault") renderVault();
    if (name === "generator") renderGenerator();
    if (name === "settings") renderSettings();
    if (name === "guide") renderGuide();
    if (name === "pro") renderPro();
    const state = { sfView: name };
    // A new/replaced view entry supersedes any dead sheet entry: a
    // pushed entry leaves the dead one below, where the popstate
    // sfSheet skip handles it; a replaced entry overwrites it.
    deadSheetEntry = false;
    if (replace) history.replaceState(state, ""); else history.pushState(state, "");
    markActivity();
  }
  $$(".rail-btn[data-view]").forEach(b => b.addEventListener("click", async () => {
    if (b.dataset.view === view) return;
    if (sheetState && !(await requestCloseSheet())) return;
    showView(b.dataset.view);
  }));
  $("#lockNowBtn").addEventListener("click", async () => {
    if (sheetState && sheetState.dirty && !(await requestCloseSheet())) return;
    lockApp("Vault locked.");
  });
  $("#addBtn").addEventListener("click", () => openEditor(null));
  window.addEventListener("popstate", async e => {
    if (!session) return;
    if (modalResolve) { deadSheetEntry = false; closeModal(false); return; }
    if (sheetState) {
      // Back consumed the sheet entry; if the user keeps editing (discard
      // cancelled), restore it so the next Back closes the sheet again.
      if (!(await requestCloseSheet(true)))
        history.pushState({ sfView: view, sfSheet: true }, "");
      return;
    }
    // A sheet closed from the UI leaves its history entry behind; landing
    // on it must skip straight past instead of eating a Back press.
    if (e.state && e.state.sfSheet) { history.back(); return; }
    // Back just left a UI-closed sheet's dead entry and landed on the
    // view entry below it: nothing visibly changed, so that press
    // would be eaten. Skip once more in the same press so Back does
    // what the user sees (previous view, or leave at the root).
    if (deadSheetEntry) { deadSheetEntry = false; history.back(); return; }
    const target = e.state && e.state.sfView;
    if (target && target !== view) showView(target, true);
  });
  document.addEventListener("keydown", async e => {
    if (e.key !== "Escape") return;
    if (modalResolve) { closeModal(false); return; }
    if (sheetState) await requestCloseSheet();
  });

  // ---------- Clipboard ----------
  function clearClipboardTimer() { if (clipboardTimer) { clearTimeout(clipboardTimer); clipboardTimer = null; } }
  // Clear only the value SecureForge copied: verify by reading when the
  // platform allows; otherwise clear only while focused, so a value the
  // user copied later in another app is not erased. Best-effort by design.
  async function clearClipboardNow() {
    if (!clipboardValue) return;
    const mine = clipboardValue;
    try {
      const current = await navigator.clipboard.readText();
      if (current === mine) await navigator.clipboard.writeText("");
    } catch {
      if (document.hasFocus()) { try { await navigator.clipboard.writeText(""); } catch {} }
    }
    if (clipboardValue === mine) clipboardValue = null;
  }
  async function copySecret(value, label) {
    if (!value) { toast("Nothing to copy.", true); return; }
    if (!session) { toast("Unlock the vault before copying a secret.", true); return; }
    const startSession = session;
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      // Fallback for older WebViews.
      const ta = h("textarea", { class: "sr-only" }); ta.value = value;
      document.body.appendChild(ta); ta.select();
      let ok = false; try { ok = document.execCommand("copy"); } catch {}
      ta.remove();
      if (!ok) { toast("Clipboard is unavailable on this platform.", true); return; }
    }
    // Lock race: the vault may have locked (auto-lock, lock-on-hide,
    // another tab) while the clipboard write was in flight. lockApp
    // already ran its clipboard clear before this secret landed, so
    // clear it now instead of leaving it behind a locked vault with
    // only a fresh timer between it and the next user of the device.
    if (!session || session !== startSession) {
      clipboardValue = value;
      await clearClipboardNow();
      return;
    }
    clipboardValue = value;
    clearClipboardTimer();
    const secs = session.vault.settings.clipboardSeconds;
    toast(label + " copied" + (secs > 0 ? ". Clipboard clears in " + secs + " seconds where permitted." : "."));
    if (secs > 0) {
      clipboardTimer = setTimeout(() => { clipboardTimer = null; clearClipboardNow(); }, secs * 1000);
    }
    markActivity();
  }

  // ---------- Vault list ----------
  function categoriesInUse() {
    const set = new Set(Core.CATEGORIES);
    if (session) session.vault.items.forEach(it => set.add(it.category));
    return Array.from(set).sort();
  }
  function renderVault() {
    if (!session) return;
    const panel = $("#panel-vault"); panel.replaceChildren();
    const items = session.vault.items;
    if (!items.length) {
      // First run: no search, sort, stats, or filters to wade through —
      // just the three things a new user can add, plus restore/guide.
      const startCard = (icon, title, desc, type) => h("button", { class: "start-card",
        onclick: () => openEditor(null, type) }, [
        h("span", { class: "start-icon", "aria-hidden": "true", text: icon }),
        h("b", { text: title }), h("span", { class: "muted", text: desc })]);
      panel.appendChild(h("div", { class: "empty welcome" }, [
        h("h3", { text: "Add your first item" }),
        h("p", { text: "Choose what you want to keep safe. Everything is encrypted on this device; only a title is required to save." }),
        h("div", { class: "start-grid" }, [
          startCard("\uD83D\uDD11", "Login", "Username and password for a website or app", "login"),
          startCard("\u23F1", "Two-factor code", "The 6-digit code a service asks for after your password (TOTP)", "totp"),
          startCard("\uD83D\uDCDD", "Secure note", "Recovery codes, keys, or any private text", "note")
        ]),
        h("div", { class: "row-actions welcome-alt" }, [
          h("button", { class: "btn ghost", text: "Import or restore a backup", onclick: () => showView("settings") }),
          h("button", { class: "btn ghost", text: "Read the quick guide", onclick: () => showView("guide") })
        ])
      ]));
      return;
    }
    const stats = h("div", { class: "stats" }, [
      stat(items.length, "items"), stat(items.filter(i => i.type === "login").length, "logins"),
      stat(items.filter(i => i.type === "totp" || i.totpSecret).length, "with TOTP"),
      stat(items.filter(i => i.favorite).length, "favorites")
    ]);
    const search = h("input", { type: "search", placeholder: "Search your vault",
      value: query, "aria-label": "Search vault", id: "vaultSearch" });
    search.addEventListener("input", () => { query = search.value; renderGrid(); markActivity(); });
    const sortSel = h("select", { "aria-label": "Sort items" }, [
      option("title", "Sort: Title", session.vault.settings.sort),
      option("updated", "Sort: Recently updated", session.vault.settings.sort),
      option("created", "Sort: Recently created", session.vault.settings.sort)
    ]);
    sortSel.addEventListener("change", async () => {
      const sortValue = sortSel.value;
      try { await saveVault(c => { c.settings.sort = sortValue; return c; }); } catch { if (session) sortSel.value = session.vault.settings.sort; return; }
      renderGrid();
    });
    const chips = h("div", { class: "chips", role: "group", "aria-label": "Filters" });
    const chip = (label, pressed, fn) => {
      const c = h("button", { class: "chip", "aria-pressed": String(pressed), text: label });
      c.addEventListener("click", () => { fn(); renderVault(); $("#vaultSearch").value = query; });
      return c;
    };
    chips.append(
      chip("All", typeFilter === "all" && !favoritesOnly, () => { typeFilter = "all"; favoritesOnly = false; }),
      chip("★ Favorites", favoritesOnly, () => { favoritesOnly = !favoritesOnly; }),
      chip("Logins", typeFilter === "login", () => { typeFilter = typeFilter === "login" ? "all" : "login"; }),
      chip("2FA codes", typeFilter === "totp", () => { typeFilter = typeFilter === "totp" ? "all" : "totp"; }),
      chip("Secure notes", typeFilter === "note", () => { typeFilter = typeFilter === "note" ? "all" : "note"; })
    );
    for (const cat of categoriesInUse()) {
      if (!items.some(i => i.category === cat)) continue;
      chips.appendChild(chip(cat, categoryFilter === cat,
        () => { categoryFilter = categoryFilter === cat ? "all" : cat; }));
    }
    panel.append(stats,
      h("div", { class: "toolbar" }, [h("div", { class: "search" }, [search]), sortSel]),
      chips, h("div", { id: "vaultGrid" }));
    renderGrid();
  }
  function stat(n, label) { return h("div", { class: "stat" }, [h("b", { text: String(n) }), h("span", { text: label })]); }
  function option(value, label, current) {
    const o = h("option", { value, text: label }); if (value === current) o.selected = true; return o;
  }
  function typeIcon(type) { return type === "login" ? "🔑" : type === "totp" ? "⏱" : "📝"; }
  function renderGrid() {
    const host = $("#vaultGrid"); if (!host || !session) return;
    const found = Core.sortItems(Core.searchItems(session.vault.items, query,
      { type: typeFilter, category: categoryFilter, favoritesOnly }), session.vault.settings.sort);
    host.replaceChildren();
    if (!session.vault.items.length) {
      host.appendChild(h("div", { class: "empty" }, [
        h("span", { class: "big", "aria-hidden": "true", text: "🛡" }),
        h("h3", { text: "Add your first item" }),
        h("p", { text: "Add a login, a TOTP secret, or a secure note. Everything is encrypted on this device." }),
        h("button", { class: "btn primary", text: "+ Add your first item", onclick: () => openEditor(null) })
      ]));
      return;
    }
    if (!found.length) {
      host.appendChild(h("div", { class: "empty" }, [
        h("span", { class: "big", "aria-hidden": "true", text: "🔍" }),
        h("h3", { text: "No items match" }),
        h("p", { text: "Try a different search or clear the filters." }),
        h("button", { class: "btn", text: "Clear search and filters", onclick: () => {
          query = ""; typeFilter = "all"; categoryFilter = "all"; favoritesOnly = false; renderVault(); } })
      ]));
      return;
    }
    const grid = h("div", { class: "grid" });
    const RENDER_CAP = 200; // keep scrolling smooth with thousands of items
    found.slice(0, RENDER_CAP).forEach((item, i) => {
      const card = h("button", { class: "card", "aria-label": "Open " + item.title });
      card.style.animationDelay = Math.min(i * 35, 350) + "ms";
      card.appendChild(h("h3", {}, [
        h("span", { "aria-hidden": "true", text: typeIcon(item.type) }),
        h("span", { text: item.title }),
        item.favorite ? h("span", { class: "fav", "aria-label": "Favorite", text: "★" }) : null
      ]));
      const sub = item.type === "note" ? "Secure note" :
        (item.username || item.totpIssuer || item.url || "—");
      card.appendChild(h("div", { class: "sub", text: sub }));
      if (item.totpSecret) {
        card.appendChild(h("div", { class: "totp-code", "data-totp-id": item.id, text: "••• •••" }));
        card.appendChild(h("div", { class: "totp-bar" }, [h("i", { "data-totp-bar": item.id })]));
      }
      card.appendChild(h("div", { class: "meta" }, [
        h("span", { class: "tag gold", text: item.category }),
        h("span", { class: "tag", text: item.type === "login" ? "Login" : item.type === "totp" ? "TOTP" : "Note" }),
        item.url ? h("span", { class: "tag", text: safeHost(item.url) }) : null
      ]));
      card.addEventListener("click", () => openDetail(item.id));
      grid.appendChild(card);
    });
    host.appendChild(grid);
    if (found.length > RENDER_CAP)
      host.appendChild(h("p", { class: "muted render-cap", text: "Showing the first " + RENDER_CAP +
        " of " + found.length + " matching items. Search or filter to narrow the list." }));
    updateTotpDisplays();
  }
  function safeHost(url) { try { return new URL(url).hostname; } catch { return ""; } }
  async function updateTotpDisplays() {
    if (!session) return;
    const nowSec = Math.floor(Date.now() / 1000);
    const startSession = session;
    // The same item can show two countdown bars at once (vault grid card
    // plus the open detail sheet). Every matching bar must move: picking
    // only the first match always returned the grid card (it precedes
    // the sheet in the DOM), leaving the sheet bar frozen at full width.
    const barsById = new Map();
    for (const bar of $$("[data-totp-bar]")) {
      const list = barsById.get(bar.dataset.totpBar);
      if (list) list.push(bar); else barsById.set(bar.dataset.totpBar, [bar]);
    }
    for (const el of $$("[data-totp-id]")) {
      if (session !== startSession) return; // locked mid-loop
      const item = startSession.vault.items.find(i => i.id === el.dataset.totpId);
      if (!item || !item.totpSecret) continue;
      const period = item.period || 30;
      const counter = Math.floor(nowSec / period);
      const secondsLeft = period - (nowSec % period);
      for (const bar of barsById.get(item.id) || [])
        bar.style.width = (secondsLeft / period * 100) + "%";
      const cached = totpCache.get(item.id);
      if (cached && cached.counter === counter) {
        if (el.textContent !== cached.grouped) el.textContent = cached.grouped;
        continue;
      }
      try {
        const r = await Core.totpCode(item.totpSecret, item);
        // Lock may have fired during the await and cleared the cache;
        // never cache or render a code behind the lock screen.
        if (session !== startSession) return;
        const grouped = r.code.length === 6 ? r.code.slice(0, 3) + " " + r.code.slice(3) : r.code;
        totpCache.set(item.id, { counter: r.counter, grouped });
        if (el.textContent !== grouped) el.textContent = grouped;
      } catch { if (session === startSession) el.textContent = "Invalid secret"; }
    }
  }

  // ---------- Sheet: detail & editor ----------
  function openSheet(node, state) {
    // Reopening over an open sheet (favorite toggle, detail -> editor)
    // replaces its history entry instead of stacking dead entries that
    // each eat a later Back press.
    const replacing = !!sheetState;
    sheetState = state;
    const back = h("div", { class: "sheet-back" }, [node]);
    back.addEventListener("mousedown", async e => { if (e.target === back) await requestCloseSheet(); });
    $("#sheetRoot").replaceChildren(back);
    if (replacing) history.replaceState({ sfView: view, sfSheet: true }, "");
    else { deadSheetEntry = false; history.pushState({ sfView: view, sfSheet: true }, ""); }
    const first = node.querySelector("input,select,textarea,button:not(.icon-btn)") || node.querySelector("button");
    if (first) first.focus();
    updateTotpDisplays();
  }
  function closeSheet(force) {
    $("#sheetRoot").replaceChildren();
    // Closing from the UI leaves the sheet's history entry current
    // and dead; remember it so the next Back skips it in the same
    // press. force (lock screen, or Back already consumed the
    // entry) must not set the flag.
    if (sheetState && !force) deadSheetEntry = true;
    sheetState = null;
  }
  async function requestCloseSheet(fromPopstate) {
    if (!sheetState) return true;
    if (sheetState.dirty) {
      const discard = await confirmModal({ title: "Discard unsaved changes?", danger: true,
        okLabel: "Discard changes",
        body: "This item has unsaved changes. Discarding will lose them; the saved vault item stays unchanged." });
      if (!discard) return false;
      // Auto-lock/lock-on-hide may have fired while the dialog was open:
      // the sheet and session are already gone, nothing left to close.
      if (!session || !sheetState) return true;
    }
    closeSheet(!!fromPopstate);
    if (view === "vault") renderVault();
    return true;
  }
  function sheetHead(title, subtitle) {
    return h("div", { class: "sheet-head" }, [
      h("div", {}, [h("h3", { text: title }), subtitle ? h("p", { class: "muted", text: subtitle }) : null]),
      h("button", { class: "icon-btn", "aria-label": "Close", text: "✕", onclick: () => requestCloseSheet() })
    ]);
  }
  function detailRow(key, value, actions, mono) {
    return h("div", { class: "detail-row" }, [
      h("span", { class: "k", text: key }),
      h("span", { class: "v" + (mono ? " mono" : ""), text: value }),
      actions || null
    ]);
  }
  function openDetail(id) {
    const item = session.vault.items.find(i => i.id === id);
    if (!item) return;
    let revealed = false;
    const sheet = h("div", { class: "sheet", role: "dialog", "aria-modal": "true", "aria-label": item.title });
    sheet.appendChild(sheetHead((item.favorite ? "★ " : "") + item.title,
      item.category + " · " + (item.type === "login" ? "Login" : item.type === "totp" ? "TOTP" : "Secure note")));
    const body = h("div", {});
    sheet.appendChild(body);
    const render = () => {
      body.replaceChildren();
      if (item.username) body.appendChild(detailRow("Username", item.username,
        h("button", { class: "btn small", text: "Copy", onclick: () => copySecret(item.username, "Username") })));
      if (item.password) {
        const pwSpan = h("span", { class: "v mono", text: revealed ? item.password : "••••••••••••" });
        body.appendChild(h("div", { class: "detail-row" }, [
          h("span", { class: "k", text: "Password" }), pwSpan,
          h("span", {}, [
            h("button", { class: "btn small ghost", text: revealed ? "Hide" : "Show",
              onclick: () => { revealed = !revealed; render(); } }),
            h("button", { class: "btn small", text: "Copy", onclick: () => copySecret(item.password, "Password") })
          ])
        ]));
        const bits = Core.entropyBits(item.password);
        body.appendChild(detailRow("Strength", Core.strengthLabel(bits) + " (" + bits + " bits)"));
      }
      if (item.url) body.appendChild(detailRow("Website", item.url,
        h("button", { class: "btn small", text: "Open", onclick: () => openWebsite(item.url) })));
      if (item.totpSecret) {
        body.appendChild(h("div", { class: "detail-row" }, [
          h("span", { class: "k", text: "Two-factor code" }),
          h("span", { class: "totp-code", "data-totp-id": item.id, text: "••• •••" }),
          h("button", { class: "btn small", text: "Copy code", onclick: async () => {
            try { const r = await Core.totpCode(item.totpSecret, item); copySecret(r.code, "TOTP code"); }
            catch { toast("This item's secret key is not valid Base32, so no code can be copied. Edit the item to fix it.", true); } } })
        ]));
        body.appendChild(h("div", { class: "totp-bar" }, [h("i", { "data-totp-bar": item.id })]));
        if (item.totpIssuer) body.appendChild(detailRow("Issuer", item.totpIssuer));
      }
      if (item.notes) {
        body.appendChild(h("label", { text: "Notes" }));
        const pre = h("div", { class: "gen-out", text: item.notes });
        pre.style.fontSize = "1rem"; pre.style.fontFamily = "inherit"; pre.style.color = "var(--text)";
        body.appendChild(pre);
        body.appendChild(h("div", { class: "row-actions" }, [
          h("button", { class: "btn small", text: "Copy notes", onclick: () => copySecret(item.notes, "Notes") })]));
      }
      body.appendChild(detailRow("Updated", new Date(item.updatedAt).toLocaleString("en-US")));
      body.appendChild(h("div", { class: "row-actions" }, [
        h("button", { class: "btn primary", text: "Edit", onclick: () => openEditor(item.id) }),
        h("button", { class: "btn", text: item.favorite ? "★ Remove favorite" : "☆ Add to favorites", onclick: async () => {
          try { await saveVault(c => {
            const target = c.items.find(i => i.id === item.id);
            if (target) { target.favorite = !target.favorite; target.updatedAt = Date.now(); }
            return c;
          }); } catch { return; }
          openDetail(item.id); renderVault();
        } }),
        h("button", { class: "btn danger", text: "Delete", onclick: async () => {
          if (await confirmModal({ title: "Delete this item?", danger: true, okLabel: "Delete item",
            body: "“" + item.title + "” will be permanently removed from the encrypted vault." })) {
            try { await saveVault(c => {
              c.items = c.items.filter(i => i.id !== item.id); return c;
            }); } catch { return; }
            closeSheet(); renderVault(); toast("Item deleted.");
          } } }),
        h("button", { class: "btn ghost", text: "← Back to vault", onclick: () => requestCloseSheet() })
      ]));
      updateTotpDisplays();
    };
    render();
    openSheet(sheet, { kind: "detail", itemId: id, dirty: false });
  }

  function openEditor(id, presetType) {
    const existing = id ? session.vault.items.find(i => i.id === id) : null;
    const draft = existing ? { ...existing } : {
      type: presetType || "login", title: "", username: "", password: "", url: "", totpSecret: "",
      totpIssuer: "", digits: 6, period: 30, algorithm: "SHA-1", notes: "",
      category: "Personal", favorite: false
    };
    const sheet = h("div", { class: "sheet", role: "dialog", "aria-modal": "true",
      "aria-label": existing ? "Edit item" : "Add item" });
    sheet.appendChild(sheetHead(existing ? "Edit item" : "Add item",
      "Saved only inside the encrypted vault on this device."));
    const form = h("form", { "aria-label": "Item editor" });
    const fields = {};
    const textField = (key, label, attrs) => {
      const input = h("input", Object.assign({ value: draft[key] || "", "aria-label": label }, attrs || {}));
      fields[key] = input;
      return [h("label", { text: label }), input];
    };
    const typeSel = h("select", { "aria-label": "Item type" }, [
      option("login", "Login (username + password)", draft.type),
      option("totp", "Two-factor code (TOTP)", draft.type),
      option("note", "Secure note", draft.type)
    ]);
    fields.type = typeSel;
    const loginBox = h("div", {}), totpBox = h("div", {}), noteHint = h("p", { class: "muted" });
    // Login fields
    const pwInput = h("input", { type: "password", value: draft.password, autocomplete: "new-password", "aria-label": "Password" });
    fields.password = pwInput;
    const pwBar = h("i", {}), pwLabel = h("div", { class: "strength-label" });
    strengthUI(pwInput, pwBar, pwLabel);
    if (draft.password) pwInput.dispatchEvent(new Event("input"));
    loginBox.append(
      ...textField("username", "Username / email", { autocomplete: "off" }),
      h("label", { text: "Password" }),
      h("div", { class: "field-row" }, [pwInput,
        h("button", { class: "btn", type: "button", text: "Show",
          "data-password-toggle": "", "aria-pressed": "false", onclick: () => {
          pwInput.type = pwInput.type === "password" ? "text" : "password";
          syncPasswordToggle(pwInput); } }),
        h("button", { class: "btn", type: "button", text: "⚡ Generate", onclick: () => {
          pwInput.value = Core.generatePassword({ length: 20, symbols: true });
          pwInput.type = "text"; syncPasswordToggle(pwInput);
          pwInput.dispatchEvent(new Event("input")); markDirty();
          toast("Strong password generated. Save the item to keep it."); } })
      ]),
      h("div", { class: "strength" }, [pwBar]), pwLabel,
      ...textField("url", "Website (https://…)", { inputmode: "url", placeholder: "https://example.com" })
    );
    // TOTP fields
    const otpLink = h("input", { placeholder: "otpauth://totp/…", "aria-label": "Setup link from the service" });
    const secretInput = h("input", { value: draft.totpSecret, autocomplete: "off", "aria-label": "Secret key (Base32)" });
    fields.totpSecret = secretInput;
    const digitsSel = h("select", { "aria-label": "TOTP digits" },
      [6, 7, 8].map(d => option(String(d), d + " digits", String(draft.digits))));
    const periodValues = Array.from(new Set([30, 60, draft.period]
      .filter(p => Number.isInteger(p) && p >= 10 && p <= 120))).sort((a, b) => a - b);
    const periodSel = h("select", { "aria-label": "TOTP period" },
      periodValues.map(p => option(String(p), p + " seconds", String(draft.period))));
    const ensurePeriodOption = p => {
      if (!Array.from(periodSel.options).some(o => o.value === String(p)))
        periodSel.appendChild(option(String(p), p + " seconds", String(p)));
      periodSel.value = String(p);
    };
    const algoSel = h("select", { "aria-label": "TOTP algorithm" },
      ["SHA-1", "SHA-256", "SHA-512"].map(a => option(a, a, draft.algorithm)));
    fields.digits = digitsSel; fields.period = periodSel; fields.algorithm = algoSel;
    totpBox.append(
      h("label", { text: "Setup link from the service (optional)" }),
      h("div", { class: "field-row" }, [otpLink,
        h("button", { class: "btn", type: "button", text: "Fill from link", onclick: () => {
          try {
            const parsed = Core.parseOtpauth(otpLink.value);
            fields.title.value = parsed.title; secretInput.value = parsed.totpSecret;
            fields.totpIssuer.value = parsed.totpIssuer;
            digitsSel.value = String(parsed.digits); ensurePeriodOption(parsed.period);
            algoSel.value = parsed.algorithm; markDirty(); toast("otpauth link parsed.");
          } catch (e) { toast(e.message, true); }
        } })]),
      h("p", { class: "hint", text: "Or type the secret key the service showed you when you turned on two-factor sign-in:" }),
      ...textField("totpIssuer", "Service name (optional)", {}),
      h("label", { text: "Secret key (Base32)" }), secretInput,
      h("details", { class: "advanced" }, [
        h("summary", { text: "Advanced code settings (rarely needed)" }),
        h("div", { class: "field-row" }, [
          h("div", {}, [h("label", { text: "Digits" }), digitsSel]),
          h("div", {}, [h("label", { text: "Seconds per code" }), periodSel]),
          h("div", {}, [h("label", { text: "Algorithm" }), algoSel])
        ])
      ])
    );
    // For logins the two-factor fields stay hidden behind one clear toggle,
    // so the common case is just title + username + password.
    let totpOpen = !!(existing && existing.totpSecret);
    const totpToggle = h("button", { class: "btn ghost block totp-toggle", type: "button",
      "aria-expanded": String(totpOpen) });
    totpToggle.addEventListener("click", () => { totpOpen = !totpOpen; syncType(); });
    const categoryInput = h("input", { value: draft.category, list: "sf-categories", "aria-label": "Category" });
    fields.category = categoryInput;
    const datalist = h("datalist", { id: "sf-categories" },
      categoriesInUse().map(c => h("option", { value: c })));
    const notesInput = h("textarea", { rows: "5", "aria-label": "Notes" });
    notesInput.value = draft.notes || ""; fields.notes = notesInput;
    const favCheck = h("input", { type: "checkbox" }); favCheck.checked = !!draft.favorite; fields.favorite = favCheck;
    const err = h("div", {});
    form.append(
      h("label", { text: "Item type" }), typeSel,
      ...textField("title", "Title *", { placeholder: "e.g. Email account" }),
      loginBox, totpToggle, totpBox, noteHint,
      h("label", { text: "Category (pick one or type your own)" }), categoryInput, datalist,
      h("label", { class: "check" }, [favCheck, h("span", { text: "Favorite" })]),
      h("label", { text: "Notes (encrypted)" }), notesInput,
      err,
      h("div", { class: "row-actions" }, [
        h("button", { class: "btn ghost", type: "button", text: "← Back", onclick: () => requestCloseSheet() }),
        h("button", { class: "btn primary", type: "submit", text: existing ? "Save changes" : "Add to vault" })
      ])
    );
    const syncType = () => {
      const t = typeSel.value;
      loginBox.style.display = t === "login" ? "" : "none";
      totpToggle.style.display = t === "login" ? "" : "none";
      totpBox.style.display = t === "note" || (t === "login" && !totpOpen) ? "none" : "";
      totpToggle.textContent = totpOpen
        ? "Hide two-factor code fields"
        : "+ Add a two-factor code for this login (optional)";
      totpToggle.setAttribute("aria-expanded", String(totpOpen));
      noteHint.textContent = t === "note" ? "Write the private text in Notes below. Only a title and the note text are required." :
        t === "totp" ? "The live code will appear in your vault and refresh automatically. A title and the secret key are required." :
        "Only a title is required. Use Generate for a strong password you do not need to remember.";
    };
    typeSel.addEventListener("change", () => { syncType(); markDirty(); });
    syncType();
    const snapshot = () => JSON.stringify(Object.fromEntries(
      Object.entries(fields).map(([k, el]) => [k, el.type === "checkbox" ? el.checked : el.value])));
    let initial = "";
    function markDirty() { if (sheetState) sheetState.dirty = snapshot() !== initial; }
    form.addEventListener("input", markDirty);
    form.addEventListener("submit", async e => {
      e.preventDefault(); err.replaceChildren();
      const fail = m => err.appendChild(h("div", { class: "error", role: "alert", text: m }));
      const candidate = {
        id: existing ? existing.id : undefined,
        type: typeSel.value, title: fields.title.value,
        username: fields.username.value,
        password: pwInput.value,
        url: fields.url.value,
        totpSecret: secretInput.value,
        totpIssuer: fields.totpIssuer.value,
        digits: parseInt(digitsSel.value, 10), period: parseInt(periodSel.value, 10),
        algorithm: algoSel.value, notes: notesInput.value,
        category: categoryInput.value, favorite: favCheck.checked,
        createdAt: existing ? existing.createdAt : Date.now(), updatedAt: Date.now()
      };
      // Fields hidden by the chosen type are not validated (and not
      // kept): a note must not be blocked by a stale login URL or TOTP
      // secret the user cannot see. normalizeItem drops them too.
      if (candidate.type !== "login") { candidate.username = ""; candidate.password = ""; candidate.url = ""; }
      if (candidate.type === "note") { candidate.totpSecret = ""; candidate.totpIssuer = ""; }
      if (!candidate.title.trim()) return fail("Title is required.");
      // Refuse over-long fields plainly; normalizeItem's caps must never
      // silently slice what the user typed (e.g. a 25,000-char note).
      const tooLong = [["Title", candidate.title, Core.LIMITS.title],
        ["Username", candidate.username, Core.LIMITS.username],
        ["Password", candidate.password, Core.LIMITS.password],
        ["Website", candidate.url, Core.LIMITS.url],
        ["Secret key", candidate.totpSecret, Core.LIMITS.secret],
        ["Service name", candidate.totpIssuer, 120],
        ["Category", candidate.category, Core.LIMITS.category],
        ["Notes", candidate.notes, Core.LIMITS.notes]]
        .find(([, v, max]) => typeof v === "string" && v.length > max);
      if (tooLong) return fail(tooLong[0] + " is too long: " +
        tooLong[1].length.toLocaleString("en-US") + " characters, maximum " +
        tooLong[2].toLocaleString("en-US") + ". Nothing was saved; shorten it first.");
      if (candidate.url && !Core.safeUrl(candidate.url)) return fail("Website must be a valid http:// or https:// address without embedded credentials.");
      if (candidate.type === "totp" && !candidate.totpSecret.trim()) { fail("A two-factor item needs the secret key, or a setup link filled in above."); secretInput.focus(); return; }
      if (candidate.totpSecret) { try { Core.base32Decode(candidate.totpSecret); }
        catch { fail("That secret key is not valid Base32 (letters A–Z and digits 2–7). Check for copied spaces or missing characters.");
          if (candidate.type === "login" && !totpOpen) { totpOpen = true; syncType(); }
          secretInput.focus(); return; } }
      if (candidate.type === "note" && !candidate.notes.trim()) return fail("A secure note needs some text.");
      const seen = new Set(session.vault.items.filter(i => !existing || i.id !== existing.id).map(i => i.id));
      const item = Core.normalizeItem(candidate, seen);
      if (!item) return fail("Item is invalid.");
      if (!existing && session.vault.items.length >= Core.LIMITS.items)
        return fail("This vault already holds the maximum of " + Core.LIMITS.items.toLocaleString("en-US") + " items.");
      try { await saveVault(c => {
        if (existing) {
          const idx = c.items.findIndex(i => i.id === existing.id);
          if (idx < 0) throw new Error("This item no longer exists in the vault; nothing was changed.");
          c.items[idx] = item;
        } else {
          if (c.items.length >= Core.LIMITS.items)
            throw new Error("This vault already holds the maximum of " +
              Core.LIMITS.items.toLocaleString("en-US") + " items.");
          c.items.push(item);
        }
        return c;
      }); } catch (e) { if (e.message !== "storage") fail(e.message); return; }
      closeSheet(); renderVault();
      toast(existing ? "Item updated and re-encrypted." : "Item added to the encrypted vault.");
    });
    sheet.appendChild(form);
    openSheet(sheet, { kind: "editor", itemId: id, dirty: false });
    initial = snapshot();
    fields.title.focus();
  }

  // ---------- Generator ----------
  function renderGenerator() {
    const panel = $("#panel-generator"); panel.replaceChildren();
    const out = h("div", { class: "gen-out", id: "genOut", "aria-live": "polite", text: gen.value || "Press Generate" });
    const bar = h("i", {}), label = h("div", { class: "strength-label" });
    const refreshStrength = () => {
      const bits = Core.entropyBits(gen.value);
      bar.style.width = Math.min(100, bits / 1.4) + "%";
      label.textContent = gen.value ? "Estimated strength: " + Core.strengthLabel(bits) + " (" + bits + " bits)" : "";
    };
    const generate = () => {
      gen.value = gen.mode === "password"
        ? Core.generatePassword(gen)
        : Core.generatePassphrase(gen.words, gen.separator, gen.capitalize, gen.number);
      out.textContent = gen.value; refreshStrength(); markActivity();
    };
    const modeSel = h("select", { "aria-label": "Generator mode" }, [
      option("password", "Random password", gen.mode),
      option("passphrase", "Word passphrase", gen.mode)
    ]);
    const pwBox = h("div", {}), phraseBox = h("div", {});
    const lenRange = h("input", { type: "range", min: "8", max: "128", value: String(gen.length), "aria-label": "Password length" });
    const lenLabel = h("span", { text: gen.length + " characters" });
    lenRange.addEventListener("input", () => { gen.length = parseInt(lenRange.value, 10); lenLabel.textContent = gen.length + " characters"; generate(); });
    const toggle = (key, text) => {
      const input = h("input", { type: "checkbox", "aria-label": text }); input.checked = !!gen[key];
      input.addEventListener("change", () => { gen[key] = input.checked; generate(); });
      return h("div", { class: "switch-row" }, [h("span", { text }), input]);
    };
    pwBox.append(h("label", { text: "Length" }),
      h("div", { class: "field-row" }, [lenRange, lenLabel]),
      toggle("lower", "Lowercase letters"), toggle("upper", "Uppercase letters"),
      toggle("digits", "Digits"), toggle("symbols", "Symbols"),
      toggle("ambiguous", "Include look-alike characters (l, I, 1, O, 0)"));
    const wordsRange = h("input", { type: "range", min: "3", max: "12", value: String(gen.words), "aria-label": "Number of words" });
    const wordsLabel = h("span", { text: gen.words + " words" });
    wordsRange.addEventListener("input", () => { gen.words = parseInt(wordsRange.value, 10); wordsLabel.textContent = gen.words + " words"; generate(); });
    const sepSel = h("select", { "aria-label": "Word separator" },
      ["-", "_", ".", " "].map(s => option(s, s === " " ? "Space" : "Separator “" + s + "”", gen.separator)));
    sepSel.addEventListener("change", () => { gen.separator = sepSel.value; generate(); });
    phraseBox.append(h("label", { text: "Words" }),
      h("div", { class: "field-row" }, [wordsRange, wordsLabel]),
      h("label", { text: "Separator" }), sepSel,
      toggle("capitalize", "Capitalize words"), toggle("number", "Append a number"));
    const syncMode = () => {
      gen.mode = modeSel.value;
      pwBox.style.display = gen.mode === "password" ? "" : "none";
      phraseBox.style.display = gen.mode === "passphrase" ? "" : "none";
    };
    modeSel.addEventListener("change", () => { syncMode(); generate(); });
    syncMode();
    panel.appendChild(h("div", { class: "two-col" }, [
      h("div", { class: "box" }, [
        h("h3", { text: "Generated secret" }),
        h("p", { class: "muted", text: "Generated on this device with cryptographically secure randomness. Nothing is stored until you save it in an item." }),
        out, h("div", { class: "strength" }, [bar]), label,
        h("div", { class: "row-actions" }, [
          h("button", { class: "btn primary", text: "Copy", onclick: () => copySecret(gen.value, "Generated secret") }),
          h("button", { class: "btn", text: "↻ Generate another", onclick: generate }),
          h("button", { class: "btn ghost", text: "Use in new login", onclick: () => {
            showView("vault"); openEditor(null);
            const pw = document.querySelector('.sheet input[type="password"]');
            if (pw) { pw.value = gen.value; pw.type = "text"; syncPasswordToggle(pw);
              pw.dispatchEvent(new Event("input", { bubbles: true })); }
          } })
        ])
      ]),
      h("div", { class: "box" }, [
        h("h3", { text: "Options" }), h("label", { text: "What to generate" }), modeSel, pwBox, phraseBox,
        h("p", { class: "muted", text: "Aim for at least 80 bits: 16+ random characters or 12 generated words. Use at least that much for the master password." })
      ])
    ]));
    if (!gen.value) generate(); else refreshStrength();
  }

  // ---------- Settings / security ----------
  function renderSettings() {
    const panel = $("#panel-settings"); panel.replaceChildren();
    const s = session.vault.settings;
    const autoSel = h("select", { "aria-label": "Auto-lock after inactivity" },
      [[0, "Never (not recommended)"], [1, "1 minute"], [2, "2 minutes"], [5, "5 minutes"],
       [10, "10 minutes"], [15, "15 minutes"], [30, "30 minutes"], [60, "60 minutes"]]
        .map(([v, l]) => option(String(v), l, String(s.autoLockMinutes))));
    autoSel.addEventListener("change", async () => {
      const minutes = parseInt(autoSel.value, 10); markActivity();
      try { await saveVault(c => { c.settings.autoLockMinutes = minutes; return c; }); } catch { if (session) autoSel.value = String(session.vault.settings.autoLockMinutes); return; }
      toast("Auto-lock setting saved.");
    });
    const clipSel = h("select", { "aria-label": "Clear clipboard after" },
      [[0, "Never"], [10, "10 seconds"], [20, "20 seconds"], [30, "30 seconds"], [60, "60 seconds"], [120, "120 seconds"]]
        .map(([v, l]) => option(String(v), l, String(s.clipboardSeconds))));
    clipSel.addEventListener("change", async () => {
      const seconds = parseInt(clipSel.value, 10);
      try { await saveVault(c => { c.settings.clipboardSeconds = seconds; return c; }); } catch { if (session) clipSel.value = String(session.vault.settings.clipboardSeconds); return; }
      toast("Clipboard setting saved.");
    });
    const hideCheck = h("input", { type: "checkbox", "aria-label": "Lock when app is hidden" });
    hideCheck.checked = s.lockOnHide;
    hideCheck.addEventListener("change", async () => {
      const lockOnHide = hideCheck.checked;
      try { await saveVault(c => { c.settings.lockOnHide = lockOnHide; return c; }); } catch { if (session) hideCheck.checked = session.vault.settings.lockOnHide; }
    });

    // Change master password
    const curPw = h("input", { type: "password", autocomplete: "off", "aria-label": "Current master password" });
    const newPw = h("input", { type: "password", autocomplete: "off", "aria-label": "New master password" });
    const newPw2 = h("input", { type: "password", autocomplete: "off", "aria-label": "Confirm new master password" });
    const pwErr = h("div", {});
    const changeBtn = h("button", { class: "btn primary", text: "Change master password" });
    changeBtn.addEventListener("click", async () => {
      pwErr.replaceChildren();
      const fail = m => pwErr.appendChild(h("div", { class: "error", role: "alert", text: m }));
      if (newPw.value.length < 12) return fail("New master password must be at least 12 characters.");
      if (newPw.value.length > 1024) return fail("New master password must be at most 1,024 characters.");
      if (newPw.value !== newPw2.value) return fail("New passwords do not match.");
      changeBtn.disabled = true; changeBtn.textContent = "Verifying and re-encrypting…";
      try {
        const startSession = session;
        // Serialized with every save: a save already in flight must land
        // first, and no save may persist under the old key afterwards.
        // Envelope is captured inside the queue, after queued saves land.
        await enqueueVaultOp(async () => {
          const startEnvelope = envelope;
          if (session !== startSession)
            throw new Error("Vault changed while changing the password; nothing was changed.");
          assertStoredEnvelopeIs(startEnvelope);
          await Core.decryptVault(startEnvelope, curPw.value); // verifies current password
          if (session !== startSession || envelope !== startEnvelope)
            throw new Error("Vault locked while changing the password; nothing was changed.");
          const result = await Core.encryptVault(startSession.vault, newPw.value, {});
          if (session !== startSession || envelope !== startEnvelope)
            throw new Error("Vault locked while changing the password; nothing was changed.");
          assertStoredEnvelopeIs(startEnvelope);
          persistEnvelope(result.envelope); // commit key/envelope only after write
          startSession.key = result.key; startSession.salt = result.salt;
          startSession.iterations = result.iterations;
          envelope = result.envelope;
        });
        curPw.value = newPw.value = newPw2.value = "";
        toast("Master password changed. Export a fresh encrypted backup; old backups still use the old password.");
      } catch (e) { if (!e || e.message !== "storage") fail(e.message); }
      changeBtn.disabled = false; changeBtn.textContent = "Change master password";
    });

    panel.appendChild(h("div", { class: "two-col" }, [
      h("div", { class: "box" }, [
        h("h3", { text: "Encrypted backup" }),
        h("p", { class: "muted", text: "The backup file contains ciphertext only and opens with your master password. Use it to move between Android and Windows and to recover after reinstalling." }),
        h("div", { class: "row-actions" }, [
          h("button", { class: "btn primary", text: "Export encrypted backup", onclick: async () => {
            try { await saveVault(); } catch { return; }
            if (await download("secureforge-backup-" + stamp() + ".secureforge.json", JSON.stringify(envelope, null, 2)))
              toast("Encrypted backup exported. Store it in at least two safe places."); } }),
          loadUndoSnapshot() ? h("button", { class: "btn", text: "Undo last restore/import",
            onclick: () => undoLastRestore() }) : null,
          h("button", { class: "btn", text: "Restore encrypted backup", onclick: restoreIntoSession })
        ]),
        h("p", { class: "muted", text: "Stored encrypted vault size: " +
          Math.max(1, Math.round((loadEnvelopeRaw() || "").length / 1024)) + " KB. " +
          "If device storage fills up, SecureForge refuses the change and keeps the previous vault instead of pretending it saved." }),
        undoSnapshotState() === "corrupt"
          ? h("div", { class: "warn", text: "The saved undo snapshot on this device is damaged and cannot be used. Your current vault and exported encrypted backups are not affected." })
          : null,
        h("h3", { text: "Import" }),
        h("p", { class: "muted", text: "Import SecureForge JSON, a common vault-export JSON, or CSV (title, username, password, url, notes, category, totp). Imported data is validated and capped before it enters the vault." }),
        h("div", { class: "row-actions" }, [
          h("button", { class: "btn", text: "Import JSON / CSV…", onclick: importPlain })])
      ]),
      h("div", { class: "box" }, [
        h("h3", { text: "Locking & clipboard" }),
        h("label", { text: "Auto-lock after inactivity" }), autoSel,
        h("label", { text: "Clear copied secrets from clipboard after" }), clipSel,
        h("div", { class: "switch-row" }, [h("span", { text: "Lock immediately when the app is hidden or backgrounded" }), hideCheck]),
        h("p", { class: "muted", text: "Clipboard clearing is best-effort: some platforms restrict clipboard reading, so SecureForge only clears a value it can verify, or clears while the app is focused." }),
        h("div", { class: "row-actions" }, [
          h("button", { class: "btn danger", text: "🔒 Lock vault now", onclick: () => lockApp("Vault locked.") })])
      ]),
      h("div", { class: "box" }, [
        h("h3", { text: "Change master password" }),
        h("label", { text: "Current master password" }), curPw,
        h("label", { text: "New master password (at least 12 characters)" }), newPw,
        h("label", { text: "Confirm new master password" }), newPw2,
        pwErr,
        h("div", { class: "row-actions" }, [changeBtn])
      ]),
      h("div", { class: "box" }, [
        h("h3", { text: "Danger zone: readable export" }),
        h("div", { class: "warn", text: "Plain exports contain readable passwords and TOTP secrets. Anyone with the file owns your accounts. Use only to migrate, then delete the file securely." }),
        h("div", { class: "row-actions" }, [
          h("button", { class: "btn danger", text: "Export plain JSON", onclick: () => plainExport("json") }),
          h("button", { class: "btn danger", text: "Export plain CSV", onclick: () => plainExport("csv") })
        ]),
        h("h3", { text: "Delete vault" }),
        h("p", { class: "muted", text: "Permanently deletes the encrypted vault stored in this app on this device. Exported backups are not affected." }),
        h("div", { class: "row-actions" }, [
          h("button", { class: "btn danger", text: "Delete vault on this device", onclick: async () => {
            if (await confirmModal({ title: "Delete the vault?", danger: true, typed: "DELETE",
              body: "All " + session.vault.items.length + " item(s) stored on this device will be permanently deleted. This cannot be undone." })) {
              if (!eraseStoredVault()) { toast("Could not delete the vault: device storage is unavailable. It has not been deleted.", true); return; }
              clearUndoSnapshot();
              envelope = null; lockApp("Vault deleted from this device.");
            } } })
        ])
      ]),
      h("div", { class: "box" }, [
        h("h3", { text: "About SecureForge" }),
        h("p", { class: "muted", text: "SecureForge 1.0.5 · FORGE · by A.R.J. Installable encrypted vault for Android and Windows. Offline, no account, no tracking." }),
        h("p", { class: "muted", text: "AES-256-GCM · PBKDF2-HMAC-SHA256 with 600,000 iterations · fresh random salt and IV · TOTP per RFC 6238." }),
        h("p", { class: "muted", text: "Proprietary A.R.J License. See GUIDE.md / the in-app Guide for complete instructions." })
      ])
    ]));
  }
  async function restoreIntoSession() {
    const startSession = session;
    try {
      const file = await pickFile(".json,application/json");
      if (!file) return;
      const text = await readFileText(file, Core.LIMITS.envelopeBytes);
      let env; try { env = Core.parseEnvelopeText(text); }
      catch { toast("That file is not a valid SecureForge encrypted backup.", true); return; }
      const password = await promptPasswordModal("Restore encrypted backup",
        "Enter the master password that protects this backup.");
      if (!password) return;
      const result = await Core.decryptVault(env, password);
      if (session !== startSession) { toast("Vault locked during restore; nothing was changed.", true); return; }
      const current = Core.summarizeItems(session.vault.items);
      const choice = await choiceModal({ title: "Restore preview",
        body: previewText(result.vault, env) + "\n" +
          "Current vault: " + current.total + " item(s).\n\n" +
          "Merge adds backup items to the current vault. Items already present are kept once, a newer version of the same item replaces the older one, and an older backup never overwrites a newer edit. " +
          "Replace discards the current vault items and settings and uses the backup, including its master password. " +
          "Either way, an encrypted auto-backup of the current vault is downloaded first and an undo snapshot is kept in Security.",
        choices: [
          { label: "Merge into current vault", value: "merge", kind: "primary" },
          { label: "Replace current vault", value: "replace", kind: "danger" }
        ] });
      if (!choice) return;
      if (session !== startSession) { toast("Vault locked during restore; nothing was changed.", true); return; }
      // Capture the auto-backup inside the queue so it includes every
      // save that had already been queued when restore began.
      const backupText = await enqueueVaultOp(async () => JSON.stringify(envelope, null, 2));
      if (!(await download("secureforge-auto-backup-before-restore-" + stamp() + ".secureforge.json",
        backupText))) return;
      if (session !== startSession) { toast("Vault locked during restore; nothing was changed.", true); return; }
      let snapshotOk = false;
      if (choice === "replace") {
        // Serialized with saves: an in-flight save must land first and can
        // never persist its old envelope over the replaced vault.
        await enqueueVaultOp(async () => {
          if (session !== startSession)
            throw new Error("Vault locked during restore; nothing was changed.");
          assertStoredEnvelopeIs(envelope);
          const priorUndoRaw = captureUndoRaw();
          snapshotOk = saveUndoSnapshot("before restore (replace)");
          try { persistEnvelope(env); }
          catch (e) { restoreUndoRaw(priorUndoRaw); throw e; }
          envelope = env;
          session = { vault: result.vault, key: result.key, salt: result.salt, iterations: result.iterations };
          totpCache.clear();
        });
        renderSettings();
        toast("Vault replaced from encrypted backup." + undoNote(snapshotOk), !snapshotOk);
        return;
      }
      let merged = null;
      try { snapshotOk = await saveVault(c => {
        merged = Core.mergeVaultItems(c.items, result.vault.items, Core.LIMITS.items);
        c.items = merged.items; return c;
      }, { snapshotLabel: "before restore (merge)" }); } catch { return; }
      renderSettings();
      toast("Merged " + result.vault.items.length + " item(s) from the encrypted backup: " +
        merged.added + " added, " + merged.updated + " updated to the newer version, " +
        merged.alreadyPresent + " already present" +
        (merged.skipped ? ", " + merged.skipped + " skipped (vault item limit or invalid)" : "") +
        "." + undoNote(snapshotOk), !snapshotOk);
    } catch (e) { if (!e || e.message !== "storage") toast(e.message, true); }
  }
  async function importPlain() {
    const startSession = session;
    try {
      const file = await pickFile(".json,.csv,application/json,text/csv");
      if (!file) return;
      const text = await readFileText(file, Core.LIMITS.importBytes);
      const report = Core.parsePlainImportReport(text);
      const items = report.items;
      if (session !== startSession) { toast("Vault locked during import; nothing was changed.", true); return; }
      const sum = Core.summarizeItems(items);
      const room = Core.LIMITS.items - session.vault.items.length;
      if (!(await confirmModal({ title: "Import preview", okLabel: "Import items",
        body: "File: " + file.name + "\nItems found: " + sum.total + " (" + sum.logins +
          " logins, " + sum.totp + " with two-factor codes, " + sum.notes + " secure notes).\n" +
          "Current vault: " + session.vault.items.length + " item(s); room for " + room + " more." +
          (report.skippedInvalid ? "\n" + report.skippedInvalid + " invalid row(s) in the file will be skipped and reported." : "") +
          (report.droppedTotpSecrets ? "\n" + report.droppedTotpSecrets + " item(s) have an unreadable two-factor secret: the item will be imported without its code. Re-add the secret from the service afterwards." : "") +
          "\nExact duplicates of items already in your vault (or repeated in the file) are skipped, not copied again." +
          (items.length > room ? "\nOnly the first " + room + " item(s) will fit; the rest will be skipped and reported." : "") +
          "\nImported items are validated, then encrypted into your vault. An encrypted auto-backup is downloaded first and undo is kept in Security. Delete the plain import file securely afterwards." }))) return;
      if (session !== startSession) { toast("Vault locked during import; nothing was changed.", true); return; }
      const backupText = await enqueueVaultOp(async () => JSON.stringify(envelope, null, 2));
      if (!(await download("secureforge-auto-backup-before-import-" + stamp() + ".secureforge.json",
        backupText))) return;
      if (session !== startSession) { toast("Vault locked during import; nothing was changed.", true); return; }
      let snapshotOk = false;
      let added = 0, skipped = 0, duplicates = 0;
      try { snapshotOk = await saveVault(c => {
        const seen = new Set(c.items.map(i => i.id));
        const fingerprints = new Set(c.items.map(i => Core.itemFingerprint(i)));
        for (const item of items) {
          const copy = Core.normalizeItem({ ...item, id: undefined }, seen);
          if (!copy) { skipped++; continue; }
          const fp = Core.itemFingerprint(copy);
          if (fingerprints.has(fp)) { duplicates++; continue; }
          if (c.items.length < Core.LIMITS.items) { c.items.push(copy); fingerprints.add(fp); added++; }
          else skipped++;
        }
        return c;
      }, { snapshotLabel: "before plain import" }); } catch { return; }
      showView("vault");
      toast("Imported " + added + " item(s)" +
        (duplicates ? "; " + duplicates + " exact duplicate(s) skipped" : "") +
        (report.skippedInvalid ? "; " + report.skippedInvalid + " invalid row(s) skipped" : "") +
        (report.droppedTotpSecrets ? "; " + report.droppedTotpSecrets + " unreadable two-factor secret(s) dropped (item imported without its code)" : "") +
        (skipped ? "; " + skipped + " skipped (vault item limit)" : "") + "." + undoNote(snapshotOk), !snapshotOk);
    } catch (e) { if (!e || e.message !== "storage") toast(e.message, true); }
  }
  async function plainExport(kind) {
    const ok = await confirmModal({ title: "Export readable secrets?", danger: true, typed: "EXPORT",
      okLabel: "Export plain " + kind.toUpperCase(),
      body: "This file will contain every password and TOTP secret in readable form. Store it encrypted, use it only to migrate, and delete it afterwards." });
    if (!ok) return;
    if (!session) { toast("Vault locked; nothing was exported.", true); return; }
    const exported = kind === "json"
      ? await download("secureforge-plain-export-" + stamp() + ".json",
          JSON.stringify({ format: "secureforge-plain-export", version: 1, exportedAt: new Date().toISOString(),
            items: session.vault.items }, null, 2))
      : await download("secureforge-plain-export-" + stamp() + ".csv", Core.toCsv(session.vault.items), "text/csv");
    if (exported) toast("Plain export created. Protect and then delete that file.", true);
  }


  // ---------- Pro & Support ----------
  function renderPro() {
    const panel = $("#panel-pro"); panel.replaceChildren();
    const license = Core.normalizeLicenseState(session.vault.settings.license);
    const ent = Core.entitlementsFor(license);

    const planBox = h("div", { class: "box" }, [
      h("h3", { text: ent.isPro ? "Your plan: Pro (activated on this device)" : "Your plan: Free" }),
      h("p", { class: "muted", text: ent.isPro
        ? "License key ending in " + license.keyLast4 +
          (license.activatedAt ? ", activated " + new Date(license.activatedAt).toLocaleDateString("en-US") : "") +
          ". The full key is not stored; only its last group and a fingerprint are kept inside your encrypted vault."
        : "Free is the complete vault: up to 5,000 logins, two-factor codes, and secure notes, the generator, encrypted backup and restore, import, and plain export. Nothing you already use is locked behind Pro." }),
      h("div", { class: "warn", text: "Pro is not on sale in this build, no Pro checkout is configured, and no payment is taken inside SecureForge." })
    ]);

    const featureRows = Core.PRO_FEATURES.map(f => h("div", { class: "switch-row" }, [
      h("span", {}, [h("b", { text: f.label }), h("br", {}),
        h("span", { class: "muted", text: f.detail })]),
      h("span", { class: "tag " + (ent.features[f.id] ? "gold" : ""),
        text: ent.features[f.id] ? "Entitlement on" : "Planned" })
    ]));
    const featuresBox = h("div", { class: "box" }, [
      h("h3", { text: "What Pro will add" }),
      h("p", { class: "muted", text: "Planned Pro extras. They are not available yet, so there is nothing to buy today; an activated license switches these entitlements on locally for when they ship." }),
      ...featureRows
    ]);

    // License-key activation: local format/checksum validation only.
    const keyInput = h("input", { type: "text", autocomplete: "off", autocapitalize: "characters",
      spellcheck: "false", placeholder: "SFPRO-XXXX-XXXX-XXXX-XXXX",
      "aria-label": "SecureForge Pro license key", class: "mono-input" });
    const keyErr = h("div", {});
    const activateBtn = h("button", { class: "btn primary", text: ent.isPro ? "Replace license key" : "Activate license key" });
    activateBtn.addEventListener("click", async () => {
      keyErr.replaceChildren();
      const result = Core.validateLicenseKey(keyInput.value);
      if (!result.ok) {
        keyErr.appendChild(h("div", { class: "error", role: "alert", text: result.reason }));
        keyInput.focus(); return;
      }
      const licenseState = { plan: "pro", status: "active-local",
        keyLast4: result.last4, keyFingerprint: result.fingerprint, activatedAt: Date.now() };
      try { await saveVault(c => { c.settings.license = licenseState; return c; }); } catch { return; }
      keyInput.value = "";
      renderPro();
      toast("Pro license activated on this device.");
    });
    keyInput.addEventListener("keydown", e => { if (e.key === "Enter") activateBtn.click(); });
    const licenseChildren = [
      h("h3", { text: "License key" }),
      h("p", { class: "muted", text: "Already issued a SecureForge Pro key by A.R.J? Enter it here. SecureForge works offline, so the key is checked on this device for format and checksum only; the app cannot verify a purchase and does not contact a server. Keep your key and receipt safe." }),
      h("label", { text: "License key" }), keyInput, keyErr,
      h("div", { class: "row-actions" }, [activateBtn])
    ];
    if (ent.isPro) {
      const removeBtn = h("button", { class: "btn danger", text: "Remove Pro from this device" });
      removeBtn.addEventListener("click", async () => {
        if (!(await confirmModal({ title: "Remove Pro from this device?",
          body: "This device returns to the Free plan. Your vault and all items stay exactly as they are. You can activate your key again at any time." }))) return;
        try { await saveVault(c => {
          c.settings.license = Core.emptyLicenseState(); return c;
        }); } catch { return; }
        renderPro(); toast("Pro removed from this device. Free plan is active.");
      });
      licenseChildren.push(h("div", { class: "row-actions" }, [removeBtn]));
    }
    const licenseBox = h("div", { class: "box" }, licenseChildren);

    const supportBox = h("div", { class: "box" }, [
      h("h3", { text: "Support & sponsor" }),
      h("p", { class: "muted", text: "Questions or a bug to report? Use the project issues page; never post passwords, TOTP secrets, or vault backups there." }),
      h("p", {}, [externalLink("https://github.com/ARJ-CODEX/secureforge/issues",
        "Project issues page")]),
      h("p", { class: "muted", text: "To support A.R.J, use the coffee (donate) icon below in this Pro panel — it opens the official donate page. Only trust donation details on that official page; do not send money or crypto to any address or link claiming to be SecureForge from anywhere else." }),
      arjLinks()
    ]);

    panel.appendChild(h("div", { class: "two-col" }, [planBox, featuresBox, licenseBox, supportBox]));
  }

  // ---------- Guide ----------
  function renderGuide() {
    const panel = $("#panel-guide"); panel.replaceChildren();
    const box = h("div", { class: "box guide" });
    box.appendChild(h("h3", { text: "SecureForge User Guide" }));
    box.appendChild(h("p", { class: "muted",
      text: "Installable encrypted vault for Android and Windows · FORGE · by A.R.J" }));
    for (const section of window.SecureForgeGuide || []) {
      box.appendChild(h("h3", { text: section.h }));
      for (const p of section.p || []) box.appendChild(h("p", { text: p }));
      if (section.list) {
        const ul = h("ul", {});
        section.list.forEach(li => ul.appendChild(h("li", { text: li })));
        box.appendChild(ul);
      }
    }
    panel.appendChild(box);
  }

  // ---------- PWA / install ----------
  if (!isNative() && "serviceWorker" in navigator && location.protocol.startsWith("http")) {
    window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
  }
  // If a binary icon is absent (for example in a text-only snapshot),
  // fall back to the SVG mark instead of showing a broken image.
  document.addEventListener("error", e => {
    const t = e.target;
    if (t && t.tagName === "IMG" && !t.dataset.fallback) {
      t.dataset.fallback = "1"; t.src = "icon.svg";
    } else if (t && t.tagName === "IMG") t.style.visibility = "hidden";
  }, true);
  // Remove any export CACHE copy stranded by an app kill during the
  // post-share grace period; it may hold readable plain-export secrets.
  (async () => {
    try {
      const plugins = window.Capacitor && window.Capacitor.Plugins;
      if (!isNative() || !plugins || !plugins.Filesystem || !plugins.Filesystem.readdir) return;
      const listing = await plugins.Filesystem.readdir({ path: "", directory: "CACHE" });
      for (const f of (listing && listing.files) || []) {
        const fname = typeof f === "string" ? f : f && f.name;
        if (fname && /^secureforge-.*\.(json|csv|txt)$/.test(fname))
          try { await plugins.Filesystem.deleteFile({ path: fname, directory: "CACHE" }); } catch {}
      }
    } catch { /* best effort; CACHE is app-private and OS-cleared */ }
  })();
  // The lock-screen project link is static HTML; wire it like the
  // dynamic external links so it is not dead in the Android WebView.
  $$("a[data-external-link]").forEach(a =>
    a.addEventListener("click", externalClick(a.href)));
  renderLock();

/* ---- Back law (2026-12-17) by A.R.J ----
   Internal Back is immediate unless a form has unsaved changes. Back on
   the root screen (Android) and closing the desktop window ask Stay/Exit
   first, with a stronger warning when unsaved changes or a running
   operation (vault queue, file picker, share sheet) would be lost. The
   Android shell calls __arjBack(); the desktop shell calls
   __arjRequestExit() and closes only if it resolves true. */
(function () {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  var NAME = "SecureForge", RED_DOMINANT = false;
  var open = false, settle = null, backdropEl = null, lastFocus = null;

  function warning() { try {
    if (sheetState && sheetState.dirty) return "This item has unsaved changes that will be lost if you exit.";
    if (vaultOpsInFlight > 0 || pickingFile || sharingFile)
      return "An operation is still running. Exiting now may interrupt it before it finishes.";
    return null;
  } catch (e) { return null; } }
  function flush() { try {  } catch (e) { /* best effort before exit */ } }
  function closeDialog(result) {
    if (!open) return;
    open = false;
    if (backdropEl) { backdropEl.remove(); backdropEl = null; }
    if (lastFocus && lastFocus.focus && document.contains(lastFocus)) lastFocus.focus({ preventScroll: true });
    var s = settle; settle = null;
    if (s) s(result);
  }
  function exitNow() {
    flush();
    closeDialog(true);
    try {
      if (window.ArjNative && window.ArjNative.exitApp) { window.ArjNative.exitApp(); return; }
      var cap = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App;
      if (cap && cap.exitApp) { cap.exitApp(); return; }
    } catch (e) { /* desktop shell closes via the resolved promise */ }
  }
  function showDialog(title, body, stayLabel, exitLabel, onExit) {
    if (open) return Promise.resolve(false);
    open = true;
    lastFocus = document.activeElement;
    return new Promise(function (resolve) {
      settle = resolve;
      backdropEl = document.createElement("div");
      backdropEl.setAttribute("role", "alertdialog");
      backdropEl.setAttribute("aria-modal", "true");
      backdropEl.setAttribute("aria-label", title);
      backdropEl.className = "arj-exit-backdrop";
      var panel = document.createElement("div");
      panel.className = "arj-exit-panel" + (RED_DOMINANT ? " arj-exit-red" : "");
      var h = document.createElement("h2");
      h.textContent = title;
      h.className = "arj-exit-title";
      var p = document.createElement("p");
      p.textContent = body;
      p.className = "arj-exit-body";
      var row = document.createElement("div");
      row.className = "arj-exit-row";
      function button(label, primary) {
        var b = document.createElement("button");
        b.type = "button"; b.textContent = label;
        b.className = "arj-exit-btn " + (primary ? "arj-exit-primary" : "arj-exit-stay");
        return b;
      }
      var stay = button(stayLabel, false), exit = button(exitLabel, true);
      stay.addEventListener("click", function () { closeDialog(false); });
      exit.addEventListener("click", function () { onExit(); });
      backdropEl.addEventListener("mousedown", function (e) { if (e.target === backdropEl) closeDialog(false); });
      backdropEl.addEventListener("keydown", function (e) {
        if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeDialog(false); }
        if (e.key === "Tab") {
          e.preventDefault();
          (document.activeElement === stay ? exit : stay).focus();
        }
      });
      row.appendChild(stay); row.appendChild(exit);
      panel.appendChild(h); panel.appendChild(p); panel.appendChild(row);
      backdropEl.appendChild(panel);
      document.body.appendChild(backdropEl);
      stay.focus();
    });
  }
  function showExit() {
    var w = warning();
    return showDialog("Exit " + NAME + "?",
      w ? w + " Exit anyway, or stay?" : "You are on the main screen. Exit " + NAME + ", or stay?",
      "Stay", "Exit", exitNow);
  }
  function showDiscard(onDiscard) {
    return showDialog("Discard unsaved changes?",
      "These settings have not been saved. Discard them, or keep editing?",
      "Keep editing", "Discard changes", function () { closeDialog(true); onDiscard(); });
  }
  window.__arjRequestExit = function () { return showExit(); };
  window.__arjBack = function () {
    if (open) { closeDialog(false); return true; }
    if (document.querySelector(".arj-guide-backdrop")) { try { history.back(); } catch (e) {} return true; }
    if (modalResolve) { closeModal(false); return true; }
    if (sheetState) { requestCloseSheet(); return true; }
    if (session && view !== "vault") { showView("vault"); return true; }
    showExit();
    return true;
  };
  // Wire the Android hardware Back button through Capacitor when present;
  // defining __arjBack alone does nothing in the native shell.
  try {
    var capApp = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App;
    if (capApp && capApp.addListener)
      capApp.addListener("backButton", function () { window.__arjBack(); });
  } catch (e) { /* web/desktop shells use their own Back/close paths */ }
})();

})();
