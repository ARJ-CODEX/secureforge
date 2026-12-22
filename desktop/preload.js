/* SecureForge preload bridge: one narrow, validated capability.
   Copyright (c) A.R.J. All rights reserved. */
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("SecureForgeDesktop", {
  openExternal: url => ipcRenderer.invoke("secureforge:open-external", String(url || "")),
  version: () => ipcRenderer.invoke("secureforge:version"),
  // Real save dialog + write in the main process: resolves
  // { ok: true } only after the file is on disk, { ok: false,
  // canceled: true } when the user cancels, { ok: false } on error.
  // A blob download click cannot report any of that, and a restore
  // Replace must never proceed on an auto-backup that was cancelled.
  saveFile: (name, text) => ipcRenderer.invoke("secureforge:save-file",
    String(name || ""), String(text == null ? "" : text))
});
