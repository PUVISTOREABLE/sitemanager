"use strict";

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("previewApi", {
  setMode: (mode, device) => ipcRenderer.invoke("preview:set-mode", mode, device),
});
