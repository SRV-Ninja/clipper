const { contextBridge, ipcRenderer } = require("electron");

const call = (channel, ...args) =>
  ipcRenderer.invoke(channel, ...args).catch((e) => {
    throw new Error(String(e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ""));
  });

contextBridge.exposeInMainWorld("api", {
  state: () => call("state"),
  add: (lines) => call("add", lines),
  start: () => call("start"),
  stop: () => call("stop"),
  skipWait: () => call("skip-wait"),
  remove: (id) => call("remove", id),
  clear: () => call("clear"),
  set: (patch) => call("set", patch),
  chooseFolder: () => call("choose-folder"),
  openBrowser: (site) => call("open-browser", site),
  reveal: (dir) => call("reveal", dir),
  openFolder: () => call("open-folder"),
  onState: (fn) => ipcRenderer.on("state", (_e, s) => fn(s)),
});
