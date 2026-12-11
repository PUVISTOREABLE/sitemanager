"use strict";

const { contextBridge, ipcRenderer } = require("electron");

function subscribe(channel, callback) {
  const listener = (event, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld("siteManager", {
  bootstrap: () => ipcRenderer.invoke("app:bootstrap"),
  chooseRepo: () => ipcRenderer.invoke("repo:choose"),
  listSites: () => ipcRenderer.invoke("sites:list"),
  addSite: (payload) => ipcRenderer.invoke("sites:add", payload),
  editSite: (payload) => ipcRenderer.invoke("sites:edit", payload),
  removeSite: (payload) => ipcRenderer.invoke("sites:remove", payload),
  syncRepo: () => ipcRenderer.invoke("repo:sync"),
  pushRepo: () => ipcRenderer.invoke("repo:push"),
  getGitIdentity: () => ipcRenderer.invoke("git:identity"),
  setGitIdentity: (payload) => ipcRenderer.invoke("git:setIdentity", payload),
  cancel: () => ipcRenderer.invoke("operation:cancel"),
  previewSite: (label) => ipcRenderer.invoke("site:preview", { label }),
  saveQr: (payload) => ipcRenderer.invoke("qr:save", payload),
  checkForUpdates: () => ipcRenderer.invoke("update:check"),
  installUpdate: () => ipcRenderer.invoke("update:install"),
  getUpdateState: () => ipcRenderer.invoke("update:state"),
  onUpdateState: (callback) => subscribe("update:state", callback),
  onLog: (callback) => subscribe("operation:log", callback),
  onOperationStart: (callback) => subscribe("operation:start", callback),
  onOperationEnd: (callback) => subscribe("operation:end", callback),
});
