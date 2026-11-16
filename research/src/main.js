const { app, BrowserWindow, dialog, ipcMain, session, shell, Notification } = require("electron");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { parseListing } = require("./sites");
const { collectListing, appendSummary } = require("./collect");

const READER = fs.readFileSync(path.join(__dirname, "page-extract.js"), "utf8");
const DEFAULTS = { outDir: "", maxReviews: 50, savePage: false };
const REVIEW_CHOICES = [0, 25, 50, 100, 250];
const HOME = { etsy: "https://www.etsy.com/", amazon: "https://www.amazon.com/" };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let win = null;
let browser = null; // the window that opens listings, hidden unless a site needs the person
let jobs = [];
let running = false;
let stopping = false;
let waiting = null; // { reason, resolve } while the person is being asked to do something in the browser
let quitting = false;

const settingsFile = () => path.join(app.getPath("userData"), "settings.json");
function settings() {
  let s = {};
  try {
    s = JSON.parse(fs.readFileSync(settingsFile(), "utf8"));
  } catch {}
  return { ...DEFAULTS, ...s, outDir: s.outDir || path.join(app.getPath("documents"), "SRV Studio Research") };
}
function saveSettings(patch) {
  const next = { ...settings(), ...patch };
  fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
  fs.writeFileSync(settingsFile(), JSON.stringify(next, null, 2));
  return next;
}

function snapshot() {
  return { jobs, running, stopping, waiting: waiting ? waiting.reason : null, settings: settings(), reviewChoices: REVIEW_CHOICES, appVersion: app.getVersion() };
}
let pushTimer = null;
function push() {
  if (pushTimer) return;
  pushTimer = setTimeout(() => {
    pushTimer = null;
    win?.webContents.send("state", snapshot());
  }, 120);
}

/* ---------- the browser window ---------- */

function getBrowser() {
  if (browser && !browser.isDestroyed()) return browser;
  const ses = session.fromPartition("persist:research");
  // Sites see an ordinary browser name rather than this app's own.
  ses.setUserAgent(ses.getUserAgent().replace(/ (Electron|srv-studio-research|SRVStudioResearch)\/\S+/gi, ""));
  browser = new BrowserWindow({
    width: 1180, height: 860, show: false, title: "SRV Studio Research: browser",
    webPreferences: { session: ses, contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  browser.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  // Closing the window only hides it: the batch may still be using it.
  browser.on("close", (e) => {
    if (quitting) return;
    e.preventDefault();
    browser.hide();
    if (waiting) waiting.resolve(false);
  });
  return browser;
}

/** The five calls collect.js needs, carried out by the browser window. */
const page = {
  async load(url) {
    const b = getBrowser();
    try {
      await b.loadURL(url);
    } catch (e) {
      // A redirect during loading reports as "aborted" although the page arrives.
      if (!/ERR_ABORTED/.test(String(e))) throw new Error("The page couldn't be opened. Check the internet connection.");
    }
    await sleep(900);
  },
  async run(name, ...args) {
    const wc = getBrowser().webContents;
    if (!(await wc.executeJavaScript("!!window.__srv").catch(() => false))) await wc.executeJavaScript(READER).catch(() => {});
    return wc.executeJavaScript(`window.__srv[${JSON.stringify(name)}](...${JSON.stringify(args)})`);
  },
  html: () => getBrowser().webContents.executeJavaScript("document.documentElement.outerHTML"),
  async fetch(url) {
    if (!/^https?:\/\//i.test(url)) return null;
    const res = await getBrowser().webContents.session.fetch(url);
    if (!res.ok) return null;
    return { bytes: Buffer.from(await res.arrayBuffer()), type: res.headers.get("content-type") };
  },
  /** Shows the browser and waits until the listing appears, the person gives up, or five minutes pass. */
  async attention(reason) {
    const b = getBrowser();
    b.show();
    b.focus();
    let gaveUp = false;
    const answered = new Promise((resolve) => {
      waiting = { reason, resolve: (ok) => { gaveUp = !ok; resolve(); } };
    });
    push();
    let ok = false;
    for (let i = 0; i < 300 && !gaveUp && !stopping; i++) {
      await Promise.race([answered, sleep(1000)]);
      if (gaveUp) break;
      const state = await page.run("state").catch(() => "loading");
      if (state === "listing") {
        ok = true;
        break;
      }
    }
    waiting = null;
    if (!b.isDestroyed()) b.hide();
    push();
    return ok;
  },
};

/* ---------- the batch ---------- */

async function work() {
  const s = settings();
  fs.mkdirSync(s.outDir, { recursive: true });
  for (;;) {
    if (stopping) break;
    const job = jobs.find((j) => j.status === "waiting");
    if (!job) break;
    Object.assign(job, { status: "working", stage: "Starting", error: null });
    push();
    try {
      const r = await collectListing(page, job.link, s.outDir, { maxReviews: s.maxReviews, savePage: s.savePage }, (stage) => {
        job.stage = stage;
        push();
      });
      appendSummary(s.outDir, job.link, r);
      Object.assign(job, { status: "done", stage: "", title: r.title, dir: r.dir, result: { price: r.price, rating: r.rating, images: r.images, videos: r.videos, reviews: r.reviews, notes: r.notes } });
    } catch (e) {
      Object.assign(job, { status: stopping ? "waiting" : "failed", stage: "", error: stopping ? null : String(e.message || e).slice(0, 300) });
    }
    push();
    // A pause between listings, like a person moving from one page to the next.
    if (!stopping && jobs.some((j) => j.status === "waiting")) await sleep(2500 + Math.random() * 3500);
  }
}

async function start() {
  if (running) return;
  for (const j of jobs) if (j.status === "failed") Object.assign(j, { status: "waiting", error: null });
  if (!jobs.some((j) => j.status === "waiting")) throw new Error("Add at least one listing link first.");
  running = true;
  stopping = false;
  push();
  work().finally(() => {
    running = false;
    stopping = false;
    const done = jobs.filter((j) => j.status === "done").length;
    const failed = jobs.filter((j) => j.status === "failed").length;
    if (Notification.isSupported() && done + failed) new Notification({ title: "Listings saved", body: `${done} saved${failed ? `, ${failed} failed` : ""}.` }).show();
    push();
  });
}

function createWindow() {
  win = new BrowserWindow({
    width: 1040, height: 800, minWidth: 720, minHeight: 560, backgroundColor: "#050505", title: "SRV Studio Research",
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, nodeIntegration: false },
  });
  win.loadFile(path.join(__dirname, "ui", "index.html"));
}

ipcMain.handle("state", () => snapshot());
ipcMain.handle("add", (_e, lines) => {
  const have = new Set(jobs.map((j) => j.link.url));
  const skipped = [];
  let added = 0;
  for (const raw of (Array.isArray(lines) ? lines : []).slice(0, 300)) {
    const link = parseListing(raw);
    if (!link) {
      skipped.push(String(raw).slice(0, 120));
      continue;
    }
    if (have.has(link.url)) continue;
    have.add(link.url);
    jobs.push({ id: crypto.randomBytes(6).toString("hex"), link, status: "waiting", stage: "", title: "", dir: null, result: null, error: null });
    added++;
  }
  push();
  return { added, skipped };
});
ipcMain.handle("start", () => start());
ipcMain.handle("stop", () => {
  if (!running) return;
  stopping = true;
  if (waiting) waiting.resolve(false);
  push();
});
ipcMain.handle("skip-wait", () => waiting && waiting.resolve(false));
ipcMain.handle("remove", (_e, id) => {
  jobs = jobs.filter((j) => j.id !== id || j.status === "working");
  push();
});
ipcMain.handle("clear", () => {
  jobs = jobs.filter((j) => j.status === "working");
  push();
});
ipcMain.handle("set", (_e, patch) => {
  const clean = {};
  if (REVIEW_CHOICES.includes(patch.maxReviews)) clean.maxReviews = patch.maxReviews;
  if (typeof patch.savePage === "boolean") clean.savePage = patch.savePage;
  saveSettings(clean);
  return snapshot();
});
ipcMain.handle("choose-folder", async () => {
  const r = await dialog.showOpenDialog(win, { properties: ["openDirectory", "createDirectory"], title: "Choose where listings are saved", defaultPath: settings().outDir });
  if (!r.canceled && r.filePaths[0]) saveSettings({ outDir: r.filePaths[0] });
  return snapshot();
});
/** Opens the browser window on a site's home page, for signing in or looking at what the site shows. */
ipcMain.handle("open-browser", async (_e, site) => {
  const b = getBrowser();
  b.show();
  b.focus();
  if (!running && HOME[site]) await b.loadURL(HOME[site]).catch(() => {});
});
ipcMain.handle("reveal", (_e, dir) => typeof dir === "string" && fs.existsSync(dir) && shell.openPath(dir));
ipcMain.handle("open-folder", () => {
  fs.mkdirSync(settings().outDir, { recursive: true });
  return shell.openPath(settings().outDir);
});

app.whenReady().then(createWindow);
app.on("before-quit", () => {
  quitting = true;
  stopping = true;
});
app.on("window-all-closed", () => app.quit());
