// Keeps a private copy of yt-dlp in the app's data folder and updates it on request.
// YouTube changes often, so an out-of-date yt-dlp is the usual reason downloads stop working.
const { execFile } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const ASSET = { win32: "yt-dlp.exe", darwin: "yt-dlp_macos", linux: "yt-dlp_linux" };
const RELEASE = "https://github.com/yt-dlp/yt-dlp/releases/latest/download/";

function enginePath(dataDir) {
  return path.join(dataDir, "bin", process.platform === "win32" ? "yt-dlp.exe" : "yt-dlp");
}

/** Path to the bundled ffmpeg. Inside a packaged app it lives outside the asar archive. */
function ffmpegPath() {
  return require("ffmpeg-static").replace("app.asar", "app.asar.unpacked");
}

async function download(dataDir) {
  const asset = ASSET[process.platform];
  if (!asset) throw new Error(`Unsupported system: ${process.platform}`);
  const target = enginePath(dataDir);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const res = await fetch(RELEASE + asset, { redirect: "follow", signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new Error(`Couldn't download the engine (HTTP ${res.status}).`);
  const tmp = target + ".new";
  fs.writeFileSync(tmp, Buffer.from(await res.arrayBuffer()));
  fs.chmodSync(tmp, 0o755);
  fs.rmSync(target, { force: true });
  fs.renameSync(tmp, target);
  return target;
}

function version(dataDir) {
  return new Promise((resolve) => {
    execFile(enginePath(dataDir), ["--version"], { timeout: 30_000, windowsHide: true }, (err, out) => resolve(err ? null : String(out).trim()));
  });
}

/** Makes sure the engine exists, downloading it on first run. Returns its version. */
async function ensure(dataDir) {
  if (!fs.existsSync(enginePath(dataDir))) await download(dataDir);
  return version(dataDir);
}

/**
 * Video sites change often and an engine a few weeks old starts failing in odd ways (sound without
 * picture, for example), so a copy older than `days` is replaced. Problems here are not reported:
 * the existing engine keeps working until the next try.
 */
async function refreshIfStale(dataDir, days = 3) {
  try {
    const age = Date.now() - fs.statSync(enginePath(dataDir)).mtimeMs;
    if (age > days * 86400_000) await download(dataDir);
  } catch {}
}

async function update(dataDir) {
  await download(dataDir);
  return version(dataDir);
}

module.exports = { enginePath, ffmpegPath, ensure, update, version, refreshIfStale };
