const { contextBridge, ipcRenderer, webUtils } = require("electron");

// Errors thrown in the main process arrive wrapped; this strips the wrapper so the UI shows the plain message.
const call = (channel, ...args) =>
  ipcRenderer.invoke(channel, ...args).catch((e) => {
    throw new Error(String(e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ""));
  });

contextBridge.exposeInMainWorld("api", {
  state: () => call("state"),
  set: (patch) => call("set", patch),
  updateEngine: () => call("update-engine"),
  chooseFolder: () => call("choose-folder"),
  info: (url) => call("info", url),
  add: (items) => call("add", items),
  addImages: (urls) => call("add-images", urls),
  addShorts: (req) => call("add-shorts", req),
  chooseMedia: () => call("choose-media"),
  chooseFiles: () => call("choose-files"),
  // Files dragged onto the window: the page can't see their location on disk, so it is looked up here.
  describeDropped: (files) => call("describe-files", Array.from(files).map((f) => webUtils.getPathForFile(f))),
  addConvert: (paths, target) => call("add-convert", paths, target),
  cancel: (id) => call("cancel", id),
  retry: (id) => call("retry", id),
  remove: (id) => call("remove", id),
  clearFinished: () => call("clear-finished"),
  reveal: (file) => call("reveal", file),
  openFile: (file) => call("open-file", file),
  openFolder: () => call("open-folder"),
  onJobs: (fn) => ipcRenderer.on("jobs", (_e, jobs) => fn(jobs)),
});
