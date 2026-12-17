/* SecureForge Windows shell (Electron). Copyright (c) A.R.J. All rights reserved.
   Hardened: sandbox, context isolation, no Node in renderer, strict navigation. */
const { app, BrowserWindow, ipcMain, shell, session } = require("electron");
const path = require("node:path");

app.enableSandbox();
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();

let mainWindow = null;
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
  mainWindow.loadFile(path.join(__dirname, "..", "index.html"));
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//i.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (!url.startsWith("file://")) { event.preventDefault(); if (/^https:\/\//i.test(url)) shell.openExternal(url); }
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
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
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
  createWindow();
  app.on("activate", () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
