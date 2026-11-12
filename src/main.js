const { app, BrowserWindow, dialog, ipcMain, shell } = require("electron");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const core = require("./core");
const engine = require("./engine");

const UI_DIR = path.join(__dirname, "ui");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml" };
let win = null;
let job = null;

const dataDir = () => app.getPath("userData");
const settingsFile = () => path.join(dataDir(), "settings.json");
function settings() {
  try {
    return JSON.parse(fs.readFileSync(settingsFile(), "utf8"));
  } catch {
    return {};
  }
}
function saveSettings(patch) {
  const next = { ...settings(), ...patch };
  fs.mkdirSync(dataDir(), { recursive: true });
  fs.writeFileSync(settingsFile(), JSON.stringify(next, null, 2));
  return next;
}
const outputDir = () => settings().outputDir || path.join(app.getPath("downloads"), "Clipper");

/**
 * The interface is served from a local web address rather than opened as a file,
 * because YouTube's embedded player refuses to play inside file:// pages.
 */
function serveUi() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const name = path.normalize(decodeURIComponent(new URL(req.url, "http://x").pathname)).replace(/^[/\\]+/, "") || "index.html";
      const file = path.join(UI_DIR, name);
      if (!file.startsWith(UI_DIR) || !fs.existsSync(file)) return res.writeHead(404).end();
      res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream" });
      fs.createReadStream(file).pipe(res);
    });
    server.listen(0, "127.0.0.1", () => resolve(server.address().port));
  });
}

async function createWindow() {
  const port = await serveUi();
  win = new BrowserWindow({
    width: 1180, height: 800, minWidth: 760, minHeight: 600, backgroundColor: "#0b0c0f", title: "Clipper",
    autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, nodeIntegration: false },
  });
  // Links (for example in the player) open in the normal browser, not inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: "deny" };
  });
  win.loadURL(`http://127.0.0.1:${port}/index.html`);
}

ipcMain.handle("state", async () => {
  let version = null;
  let error = null;
  try {
    version = await engine.ensure(dataDir());
  } catch (e) {
    error = e.message;
  }
  return { engineVersion: version, engineError: error, outputDir: outputDir(), appVersion: app.getVersion(), qualities: core.QUALITIES };
});

ipcMain.handle("update-engine", async () => engine.update(dataDir()));

ipcMain.handle("choose-folder", async () => {
  const r = await dialog.showOpenDialog(win, { properties: ["openDirectory", "createDirectory"], defaultPath: outputDir() });
  if (r.canceled || !r.filePaths[0]) return outputDir();
  return saveSettings({ outputDir: r.filePaths[0] }).outputDir;
});

ipcMain.handle("info", async (_e, url) => {
  const id = core.parseVideoId(url);
  if (!id) throw new Error("That doesn't look like a YouTube link.");
  return core.getInfo(engine.enginePath(dataDir()), id);
});

ipcMain.handle("clip", async (_e, req) => {
  if (job) throw new Error("A clip is already in progress.");
  const id = core.parseVideoId(req.url);
  const start = Number(req.start);
  const end = Number(req.end);
  if (!id) throw new Error("That doesn't look like a YouTube link.");
  if (!(end - start >= 0.5) || start < 0) throw new Error("Pick a section at least half a second long.");
  if (!core.QUALITIES.includes(Number(req.height))) throw new Error("Unknown quality.");
  job = {};
  try {
    return await core.makeClip(
      {
        ytdlp: engine.enginePath(dataDir()), ffmpeg: engine.ffmpegPath(), id, title: String(req.title || id),
        start: Math.round(start * 10) / 10, end: Math.round(end * 10) / 10, height: Number(req.height),
        exact: !!req.exact, format: req.format === "original" ? "original" : "h264", dir: outputDir(),
      },
      (p) => win?.webContents.send("progress", p),
      job
    );
  } finally {
    job = null;
  }
});

ipcMain.handle("cancel", () => job && core.cancel(job));
ipcMain.handle("reveal", (_e, file) => shell.showItemInFolder(file));
ipcMain.handle("open-folder", () => {
  fs.mkdirSync(outputDir(), { recursive: true });
  return shell.openPath(outputDir());
});

app.whenReady().then(createWindow);
app.on("window-all-closed", () => {
  if (job) core.cancel(job);
  app.quit();
});
