/* SecureForge Windows shell (Electron). Copyright (c) A.R.J. All rights reserved.
   Hardened: sandbox, context isolation, no Node in renderer, strict navigation. */
const { app, BrowserWindow, dialog, ipcMain, shell, session } = require("electron");
const fs = require("node:fs/promises");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

app.enableSandbox();
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();

let mainWindow = null;
const appIndexPath = path.join(__dirname, "..", "index.html");
const appIndexUrl = pathToFileURL(appIndexPath);
// Only our own index.html (optionally with a #fragment, e.g. the skip
// link) may ever load in this window. Any other file:// URL — notably a
// hostile HTML file drag-dropped onto the window — is refused, so it
// can never execute inside the vault shell.
function isAppUrl(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "file:" &&
      parsed.pathname === appIndexUrl.pathname && !parsed.search;
  } catch { return false; }
}
function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1180, height: 820, minWidth: 380, minHeight: 560,
    backgroundColor: "#0b0b0f",
    icon: path.join(__dirname, "..", "build", "icon.ico"),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      devTools: !app.isPackaged
    }
  });
  mainWindow.loadFile(appIndexPath);
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//i.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (isAppUrl(url)) return;
    event.preventDefault();
    if (/^https:\/\//i.test(url)) shell.openExternal(url);
  });
  mainWindow.webContents.on("will-redirect", (event, url) => {
    if (!isAppUrl(url)) event.preventDefault();
  });
  mainWindow.on("closed", () => { mainWindow = null; });

  /* Back law (2026-12-17): closing the window asks Stay/Exit in-app first,
     with a warning when unsaved work or a running operation would be lost. */
  {
    const w = mainWindow;
    let allowClose = false, exitPromptOpen = false;
    w.on("close", (event) => {
      if (allowClose) return;
      event.preventDefault();
      if (exitPromptOpen) return;
      exitPromptOpen = true;
      w.webContents.executeJavaScript(
        "window.__arjRequestExit ? window.__arjRequestExit() : true")
        .then((ok) => {
          exitPromptOpen = false;
          if (ok) { allowClose = true; if (!w.isDestroyed()) w.close(); }
        })
        .catch(() => {
          exitPromptOpen = false; allowClose = true;
          if (!w.isDestroyed()) w.close();
        });
    });
    w.webContents.on("will-prevent-unload", (event) => {
      if (allowClose) event.preventDefault();
    });
  }

}
app.on("second-instance", () => {
  if (mainWindow) { if (mainWindow.isMinimized()) mainWindow.restore(); mainWindow.focus(); }
});
app.whenReady().then(() => {
  // Deny every permission except clipboard access for our own file://
  // window: copying a secret and clearing it again after the timeout
  // (read-verify, then write "") must work on Windows, or the copied
  // secret stays on the clipboard forever despite the setting.
  const clipboardAllowed = (wc, permission, url) =>
    (permission === "clipboard-read" || permission === "clipboard-sanitized-write") &&
    !!mainWindow && wc === mainWindow.webContents &&
    typeof url === "string" && isAppUrl(url);
  session.defaultSession.setPermissionRequestHandler((wc, permission, callback, details) =>
    callback(clipboardAllowed(wc, permission, details && details.requestingUrl)));
  session.defaultSession.setPermissionCheckHandler((wc, permission, requestingOrigin, details) =>
    clipboardAllowed(wc, permission,
      (details && details.requestingUrl) || requestingOrigin));
  ipcMain.handle("secureforge:open-external", (_event, url) => {
    if (typeof url !== "string" || url.length > 2048) return false;
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
      if (parsed.username || parsed.password) return false;
      shell.openExternal(parsed.href);
      return true;
    } catch { return false; }
  });
  ipcMain.handle("secureforge:version", () => app.getVersion());
  ipcMain.handle("secureforge:save-file", async (event, name, text) => {
    // Only our own window/page may ask for a save, the suggested name
    // is reduced to a plain file name, and the payload is capped.
    if (!mainWindow || event.sender !== mainWindow.webContents ||
        !isAppUrl(event.sender.getURL())) return { ok: false };
    if (typeof text !== "string" || text.length > 64 * 1024 * 1024) return { ok: false };
    const safeName = path.basename(String(name || "")).replace(/[\\/:*?"<>|]/g, "_") ||
      "secureforge-export.json";
    const picked = await dialog.showSaveDialog(mainWindow, { defaultPath: safeName });
    if (picked.canceled || !picked.filePath) return { ok: false, canceled: true };
    try {
      await fs.writeFile(picked.filePath, text, "utf8");
      return { ok: true };
    } catch { return { ok: false }; }
  });
  createWindow();
  app.on("activate", () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
