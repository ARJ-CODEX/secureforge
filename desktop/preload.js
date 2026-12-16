/* SecureForge preload bridge: one narrow, validated capability.
   Copyright (c) A.R.J. All rights reserved. */
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("SecureForgeDesktop", {
  openExternal: url => ipcRenderer.invoke("secureforge:open-external", String(url || "")),
  version: () => ipcRenderer.invoke("secureforge:version")
});
