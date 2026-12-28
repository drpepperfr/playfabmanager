// The snip window can only get the picture and send back where the box was drawn.
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("snip", {
  picture: fn => ipcRenderer.on("snip:picture", (_, url) => fn(url)),
  ready: () => ipcRenderer.send("snip:ready"),
  done: box => ipcRenderer.send("snip:done", box)
});
