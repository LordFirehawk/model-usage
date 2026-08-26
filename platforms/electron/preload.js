const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("modelUsage", {
  get: () => ipcRenderer.invoke("tray:get"),
  refresh: () => ipcRenderer.invoke("tray:refresh"),
  openDashboard: () => ipcRenderer.invoke("tray:open-dashboard"),
  openHistory: () => ipcRenderer.invoke("tray:open-history"),
  onUpdated: callback => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("tray:updated", listener);
    return () => ipcRenderer.removeListener("tray:updated", listener);
  },
  onError: callback => {
    const listener = (_event, message) => callback(message);
    ipcRenderer.on("tray:error", listener);
    return () => ipcRenderer.removeListener("tray:error", listener);
  },
});
