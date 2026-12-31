// The only things the site can ask the Windows app to do. Nothing here can read files, and the secret key never comes through.
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("pfmDesktop", {
  version: (process.argv.find(a => a.startsWith("--pfm-version=")) || "").slice(14),
  hidden: process.argv.includes("--pfm-hidden"), // opened by Windows at startup, straight to the tray
  get: () => ipcRenderer.invoke("pfm:get"),
  set: change => ipcRenderer.invoke("pfm:set", change),
  panicKey: key => ipcRenderer.invoke("pfm:panic-key", key),
  status: s => ipcRenderer.send("pfm:status", s),
  bar: color => ipcRenderer.send("pfm:bar", color),
  show: () => ipcRenderer.send("pfm:show"),
  on: fn => ipcRenderer.on("pfm:do", (_, what) => fn(what)),
  snip: () => ipcRenderer.send("pfm:snip"),
  onSnip: fn => ipcRenderer.on("pfm:snip", (_, pics) => fn(pics)),
  presence: p => ipcRenderer.send("pfm:presence", p),
  progress: p => ipcRenderer.send("pfm:progress", p),
  appIcon: name => ipcRenderer.send("pfm:icon", name),
  shortcut: (pid, name) => ipcRenderer.invoke("pfm:shortcut", pid, name),
  updateCheck: () => ipcRenderer.invoke("pfm:update-check"),
  update: () => ipcRenderer.invoke("pfm:update")
});
