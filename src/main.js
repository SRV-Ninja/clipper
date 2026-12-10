const { app, BrowserWindow, Notification, dialog, ipcMain, shell } = require("electron");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const core = require("./core");
const engine = require("./engine");
const { createQueue } = require("./queue");
const images = require("./images");
const converter = require("./convert");
const vertical = require("./vertical");
const shorts = require("./shorts");
const captions = require("./captions");
const { FONTS } = require("./fonts");

const UI_DIR = path.join(__dirname, "ui");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png" };
const SKINS = ["noir", "paper", "graphite", "signal"];
const BROWSERS = ["none", "firefox", "chrome", "edge", "brave", "safari"];
const DEFAULTS = { skin: "signal", simultaneous: 3, browser: "none", deepgramKey: "", anthropicKey: "" };
let win = null;
let queue = null;
let refreshed = false;

const dataDir = () => app.getPath("userData");
const settingsFile = () => path.join(dataDir(), "settings.json");
function settings() {
  try {
    return { ...DEFAULTS, ...JSON.parse(fs.readFileSync(settingsFile(), "utf8")) };
  } catch {
    return { ...DEFAULTS };
  }
}
function saveSettings(patch) {
  const next = { ...settings(), ...patch };
  fs.mkdirSync(dataDir(), { recursive: true });
  fs.writeFileSync(settingsFile(), JSON.stringify(next, null, 2));
  return next;
}
const outputDir = () => settings().outputDir || path.join(app.getPath("downloads"), "SRV Studio");
/** Lets yt-dlp use the logins of a browser on this computer, for sites that need one. */
const loginArgs = () => (settings().browser !== "none" ? ["--cookies-from-browser", settings().browser] : []);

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

async function runJob(job, onProgress, handle) {
  if (job.kind === "image") {
    onProgress({ stage: "Fetching the picture", fraction: 0.3 });
    return images.saveImage(job.url, outputDir(), handle);
  }
  if (job.kind === "convert") return converter.convert({ ffmpeg: engine.ffmpegPath(), src: job.src, target: job.target }, onProgress, handle);
  const ytdlp = engine.enginePath(dataDir());
  if (job.kind === "shorts") {
    if (!job.title) {
      onProgress({ stage: "Looking up the episode", fraction: 0 });
      job.title = (await core.getInfo(ytdlp, job.url, loginArgs())).title;
    }
    const s = settings();
    return shorts.makeShorts(
      {
        ytdlp, ffmpeg: engine.ffmpegPath(), url: job.url || null, file: job.src || null, title: job.title, dir: outputDir(), extra: loginArgs(),
        dataDir: dataDir(), count: job.count, length: job.length, layout: job.layout, style: job.style,
        keys: { deepgram: s.deepgramKey, anthropic: s.anthropicKey },
      },
      onProgress,
      handle
    );
  }
  // Used without the browser's logins if those can't be read: see core.withLoginFallback.
  const noLogins = () => onProgress({ stage: "Continuing without browser logins", fraction: 0, note: `The logins saved in ${settings().browser} couldn't be read, so this was done without them.` });
  if (!job.title) {
    onProgress({ stage: "Looking up the video", fraction: 0 });
    job.title = (await core.withLoginFallback(loginArgs(), (extra) => core.getInfo(ytdlp, job.url, extra), noLogins)).title;
  }
  if (handle.cancelled) throw Object.assign(new Error("Cancelled."), { cancelled: true });
  const attempt = () => core.withLoginFallback(loginArgs(), (extra) => core.makeClip(
    {
      ytdlp, ffmpeg: engine.ffmpegPath(), url: job.url, title: job.title, start: job.start, end: job.end,
      height: job.height, exact: job.exact, format: job.format, dir: outputDir(), extra, vertical: job.vertical,
    },
    onProgress,
    handle
  ), noLogins);
  try {
    return await attempt();
  } catch (e) {
    if (!e.soundOnly || handle.cancelled) throw e;
    // Sound without picture nearly always means the engine is out of date: update it and try once more.
    onProgress({ stage: "Updating the download engine", fraction: 0 });
    await engine.update(dataDir()).catch(() => {});
    try {
      return await attempt();
    } catch (again) {
      if (!again.soundOnly) throw again;
      throw new Error("Only this video's sound could be downloaded, not its picture, even after updating the download engine. The site may be limiting this connection for now: try again in a few hours, or try a lower quality.");
    }
  }
}

let pushTimer = null;
function pushJobs() {
  if (pushTimer) return;
  pushTimer = setTimeout(() => {
    pushTimer = null;
    win?.webContents.send("jobs", queue.list());
  }, 150);
}

function notifyDone(job) {
  if (!Notification.isSupported()) return;
  const title = job.kind === "convert" ? "Conversion done" : job.kind === "shorts" ? "Shorts ready" : "Download done";
  const n = new Notification({ title, body: job.title || "Your file is ready." });
  n.on("click", () => job.file && shell.showItemInFolder(job.file));
  n.show();
}

async function createWindow() {
  fs.mkdirSync(dataDir(), { recursive: true });
  queue = createQueue({
    runJob, onChange: pushJobs, onDone: notifyDone,
    getLimit: () => settings().simultaneous,
    historyFile: path.join(dataDir(), "history.json"),
  });
  const port = await serveUi();
  win = new BrowserWindow({
    width: 1120, height: 780, minWidth: 720, minHeight: 560, backgroundColor: "#050505", title: "SRV Studio",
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

function publicState(version, error) {
  const s = settings();
  return {
    engineVersion: version, engineError: error, outputDir: outputDir(), appVersion: app.getVersion(),
    qualities: core.QUALITIES, sites: core.SITES.map((x) => x.label), skins: SKINS, browsers: BROWSERS,
    skin: SKINS.includes(s.skin) ? s.skin : DEFAULTS.skin, simultaneous: s.simultaneous, browser: s.browser,
    // The keys themselves never leave this process; the interface only learns whether each is set.
    hasTranscriptionKey: !!s.deepgramKey, hasPickingKey: !!s.anthropicKey,
    // Everything the caption editor offers, so the interface never has to hard-code a list.
    caption: {
      presets: captions.PRESETS, fonts: FONTS, animations: captions.ANIMATIONS, modes: captions.MODES,
      shadows: captions.SHADOWS, positions: captions.POSITIONS, style: s.captionStyle ? captions.normalize(s.captionStyle) : captions.PRESETS[0], on: s.captionsOn !== false,
    },
    formats: shorts.FORMATS,
    jobs: queue.list(),
  };
}

ipcMain.handle("state", async () => {
  let version = null;
  let error = null;
  try {
    version = await engine.ensure(dataDir());
    // Keep the engine current, but never hold the window up for long if the connection is slow.
    if (!refreshed) {
      refreshed = true;
      await Promise.race([engine.refreshIfStale(dataDir()), new Promise((r) => setTimeout(r, 15_000))]);
      version = (await engine.version(dataDir())) || version;
    }
  } catch (e) {
    error = e.message;
  }
  return publicState(version, error);
});

ipcMain.handle("set", async (_e, patch) => {
  const clean = {};
  if (SKINS.includes(patch.skin)) clean.skin = patch.skin;
  if (BROWSERS.includes(patch.browser)) clean.browser = patch.browser;
  if (Number.isInteger(patch.simultaneous)) clean.simultaneous = Math.min(6, Math.max(1, patch.simultaneous));
  for (const k of ["deepgramKey", "anthropicKey"]) if (typeof patch[k] === "string") clean[k] = patch[k].trim().slice(0, 300);
  if (patch.captionStyle && typeof patch.captionStyle === "object") clean.captionStyle = captions.normalize(patch.captionStyle);
  if (typeof patch.captionsOn === "boolean") clean.captionsOn = patch.captionsOn;
  saveSettings(clean);
  queue.pump();
  return publicState(await engine.version(dataDir()), null);
});

ipcMain.handle("update-engine", async () => engine.update(dataDir()));

ipcMain.handle("choose-folder", async () => {
  const r = await dialog.showOpenDialog(win, { properties: ["openDirectory", "createDirectory"], defaultPath: outputDir() });
  if (r.canceled || !r.filePaths[0]) return outputDir();
  return saveSettings({ outputDir: r.filePaths[0] }).outputDir;
});

ipcMain.handle("info", async (_e, url) => {
  const link = core.parseLink(url);
  if (!link) throw new Error("That isn't a link to a supported site.");
  const info = await core.withLoginFallback(loginArgs(), (extra) => core.getInfo(engine.enginePath(dataDir()), link.url, extra));
  return { ...info, site: link.site, label: link.label, url: link.url, id: link.id || null };
});

/** Adds one job per link. Returns how many were added and which links were skipped. */
ipcMain.handle("add", async (_e, items) => {
  const skipped = [];
  let added = 0;
  for (const item of Array.isArray(items) ? items.slice(0, 200) : []) {
    const link = core.parseLink(item.url);
    const height = Number(item.height);
    const trim = item.start != null && item.end != null;
    const start = trim ? Math.round(Number(item.start) * 10) / 10 : null;
    const end = trim ? Math.round(Number(item.end) * 10) / 10 : null;
    if (!link || !core.QUALITIES.includes(height) || (trim && !(end - start >= 0.5 && start >= 0))) {
      skipped.push(String(item.url).slice(0, 120));
      continue;
    }
    queue.add({
      url: link.url, site: link.site, label: link.label, title: item.title ? String(item.title).slice(0, 300) : "",
      kind: "video", start, end, height, exact: !!item.exact, format: ["original", "mp3"].includes(item.format) ? item.format : "h264",
      // Vertical reframing is offered for trimmed sections only.
      vertical: trim && vertical.FRAMING[item.vertical] ? item.vertical : null,
    });
    added++;
  }
  return { added, skipped };
});

/** One picture per link: thumbnails, profile pictures, or the main picture of a page. */
ipcMain.handle("add-images", async (_e, urls) => {
  const skipped = [];
  let added = 0;
  for (const raw of Array.isArray(urls) ? urls.slice(0, 200) : []) {
    let plan = null;
    let reason = "";
    try {
      plan = images.plan(raw);
    } catch (e) {
      reason = e.message;
    }
    if (!plan) {
      skipped.push({ url: String(raw).slice(0, 120), reason: reason || "That isn't a web link." });
      continue;
    }
    queue.add({ kind: "image", url: core.toUrl(raw).href, label: plan.kind, title: plan.name || String(raw).slice(0, 120) });
    added++;
  }
  return { added, skipped };
});

/** One long recording in, several captioned vertical clips out. */
ipcMain.handle("add-shorts", (_e, req) => {
  if (!settings().deepgramKey) throw new Error("Add your transcription key in Settings first.");
  const link = req.url ? core.parseLink(req.url) : null;
  const file = typeof req.file === "string" && fs.existsSync(req.file) ? req.file : null;
  if (!link && !file) throw new Error(req.url ? "That isn't a link to a supported site." : "Paste a link or choose a file.");
  queue.add({
    kind: "shorts", url: link ? link.url : null, src: link ? null : file,
    label: `Shorts from ${link ? link.label : "a file"}`, title: link ? "" : path.basename(file, path.extname(file)),
    count: [3, 5, 8, 10].includes(req.count) ? req.count : 0, length: shorts.LENGTHS[req.length] ? req.length : "medium",
    layout: shorts.FORMATS[req.layout] ? req.layout : "fit", style: req.style ? captions.normalize(req.style) : null,
  });
  return { added: 1 };
});
ipcMain.handle("choose-media", async () => {
  const r = await dialog.showOpenDialog(win, { properties: ["openFile"], title: "Choose a recording" });
  return r.canceled || !r.filePaths[0] ? null : { path: r.filePaths[0], name: path.basename(r.filePaths[0]) };
});

const describeFiles = (paths) =>
  (Array.isArray(paths) ? paths : []).filter((p) => typeof p === "string" && fs.existsSync(p) && fs.statSync(p).isFile()).slice(0, 200).map(converter.describe);

ipcMain.handle("choose-files", async () => {
  const r = await dialog.showOpenDialog(win, { properties: ["openFile", "multiSelections"], title: "Choose files to convert" });
  return r.canceled ? [] : describeFiles(r.filePaths);
});
ipcMain.handle("describe-files", (_e, paths) => describeFiles(paths));

ipcMain.handle("add-convert", (_e, paths, target) => {
  if (!converter.TARGETS[target]) throw new Error("Unknown format.");
  let added = 0;
  for (const f of describeFiles(paths)) {
    if (f.unsupported || !f.targets.some((t) => t.id === target)) continue;
    queue.add({ kind: "convert", src: f.path, target, label: `${f.ext} to ${converter.TARGETS[target].label}`, title: f.name });
    added++;
  }
  return { added };
});

// A job can be stopped two ways: by killing its ffmpeg/yt-dlp process, or by aborting its web request.
const stop = (handle) => {
  core.cancel(handle);
  handle.abort?.();
};
ipcMain.handle("cancel", (_e, id) => queue.cancel(id, stop));
ipcMain.handle("retry", (_e, id) => queue.retry(id));
ipcMain.handle("remove", (_e, id) => queue.remove(id));
ipcMain.handle("clear-finished", () => queue.clearFinished());
ipcMain.handle("reveal", (_e, file) => {
  if (typeof file === "string" && fs.existsSync(file)) shell.showItemInFolder(file);
  else shell.openPath(outputDir());
});
ipcMain.handle("open-file", (_e, file) => (typeof file === "string" && fs.existsSync(file) ? shell.openPath(file) : "missing"));
ipcMain.handle("open-folder", () => {
  fs.mkdirSync(outputDir(), { recursive: true });
  return shell.openPath(outputDir());
});

app.whenReady().then(createWindow);
app.on("window-all-closed", () => {
  queue?.cancelAll((h) => { core.cancel(h); h.abort?.(); });
  app.quit();
});
