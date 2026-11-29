const { contextBridge, ipcRenderer } = require("electron");

// Minimal, explicit surface - just what the in-app title bar and the file
// buttons need. Nothing else is exposed to the renderer.
contextBridge.exposeInMainWorld("electronWindow", {
  minimize: () => ipcRenderer.send("window-minimize"),
  maximize: () => ipcRenderer.send("window-maximize"),
  close: () => ipcRenderer.send("window-close"),
});

contextBridge.exposeInMainWorld("electronFile", {
  open: () => ipcRenderer.invoke("file-open"),
  save: (args) => ipcRenderer.invoke("file-save", args),
});
