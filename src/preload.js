const { contextBridge, ipcRenderer } = require("electron");

// Errors thrown in the main process arrive wrapped; this strips the wrapper so the UI shows the plain message.
const call = (channel, ...args) =>
  ipcRenderer.invoke(channel, ...args).catch((e) => {
    throw new Error(String(e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ""));
  });

contextBridge.exposeInMainWorld("api", {
  state: () => call("state"),
  updateEngine: () => call("update-engine"),
  chooseFolder: () => call("choose-folder"),
  info: (url) => call("info", url),
  clip: (req) => call("clip", req),
  cancel: () => call("cancel"),
  reveal: (file) => call("reveal", file),
  openFolder: () => call("open-folder"),
  onProgress: (fn) => ipcRenderer.on("progress", (_e, p) => fn(p)),
});
