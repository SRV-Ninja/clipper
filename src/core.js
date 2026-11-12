// Everything that talks to yt-dlp and ffmpeg. No Electron in here, so it can be tested with plain Node.
const { spawn, execFile } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const QUALITIES = [2160, 1440, 1080, 720, 480];

/** Accepts the usual YouTube URL shapes and returns the 11-character video id. */
function parseVideoId(input) {
  let url;
  try {
    const raw = String(input || "").trim();
    url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^(www\.|m\.|music\.)/, "");
  let id = null;
  if (host === "youtu.be") id = url.pathname.slice(1).split("/")[0];
  else if (host === "youtube.com" || host === "youtube-nocookie.com") {
    if (url.pathname === "/watch") id = url.searchParams.get("v");
    else {
      const m = url.pathname.match(/^\/(shorts|embed|live|v)\/([^/?]+)/);
      if (m) id = m[2];
    }
  }
  return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
}

const watchUrl = (id) => `https://www.youtube.com/watch?v=${id}`;

function friendlyError(raw) {
  const s = String(raw).toLowerCase();
  if (s.includes("private video")) return "That video is private.";
  if (s.includes("confirm your age") || s.includes("age-restricted")) return "That video is age-restricted and can't be fetched.";
  if (s.includes("video unavailable") || s.includes("is not available")) return "That video is unavailable.";
  if (s.includes("sign in to confirm") || s.includes("http error 429")) return "YouTube is rate-limiting this connection. Wait a few minutes and try again.";
  if (s.includes("requested format is not available")) return "That quality isn't available for this video.";
  if (s.includes("enoent")) return "The download engine is missing. Use Settings → Update engine.";
  if (s.includes("unable to download") || s.includes("getaddrinfo") || s.includes("timed out")) return "Couldn't reach YouTube. Check the internet connection.";
  const last = String(raw).trim().split("\n").filter((l) => /error/i.test(l)).pop();
  return last ? last.replace(/^ERROR:\s*/i, "").slice(0, 200) : "Something went wrong. Try updating the engine in Settings.";
}

/** Title, length and best available quality for a video. */
function getInfo(ytdlp, id) {
  return new Promise((resolve, reject) => {
    execFile(ytdlp, ["-J", "--no-playlist", "--no-warnings", watchUrl(id)], { timeout: 60_000, maxBuffer: 128 * 1024 * 1024, windowsHide: true },
      (err, stdout, stderr) => {
        if (err) return reject(new Error(friendlyError(stderr || err.message)));
        try {
          const j = JSON.parse(stdout);
          if (j.is_live) return reject(new Error("Live streams can't be trimmed until they finish."));
          const heights = (j.formats || []).filter((f) => f.vcodec && f.vcodec !== "none" && f.height).map((f) => f.height);
          resolve({
            id,
            title: String(j.title || "Untitled"),
            channel: String(j.uploader || j.channel || ""),
            duration: Number(j.duration) || 0,
            maxHeight: heights.length ? Math.max(...heights) : 1080,
          });
        } catch {
          reject(new Error("Couldn't read that video's details."));
        }
      });
  });
}

/** "My: video / title?" -> "My video title" */
function safeName(title) {
  return String(title).replace(/[<>:"/\\|?*\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().replace(/[. ]+$/, "").slice(0, 80) || "clip";
}

const stamp = (t) => {
  const s = Math.floor(t);
  const p = (n) => String(n).padStart(2, "0");
  return `${p(Math.floor(s / 3600))}.${p(Math.floor(s / 60) % 60)}.${p(s % 60)}`;
};

/** A path in `dir` that doesn't overwrite anything already there. */
function freePath(dir, base, ext) {
  let file = path.join(dir, `${base}.${ext}`);
  for (let n = 2; fs.existsSync(file); n++) file = path.join(dir, `${base} (${n}).${ext}`);
  return file;
}

function ytdlpArgs({ id, start, end, height, exact, ffmpeg, out }) {
  return [
    "-f", `bv*[height<=${height}]+ba/b[height<=${height}]/b`,
    "--download-sections", `*${start}-${end}`,
    ...(exact ? ["--force-keyframes-at-cuts"] : []),
    "--merge-output-format", "mkv",
    "--ffmpeg-location", ffmpeg,
    "--no-playlist", "--no-warnings", "--newline", "--no-part", "--no-mtime",
    "-o", out,
    watchUrl(id),
  ];
}

/** Runs a process, reporting ffmpeg/yt-dlp progress as a 0..1 fraction of `length` seconds. */
function runTracked(cmd, args, length, onProgress, handle) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { windowsHide: true });
    if (handle) handle.child = child;
    let tail = "";
    const onData = (buf) => {
      const text = buf.toString();
      tail = (tail + text).slice(-6000);
      const t = [...text.matchAll(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/g)].pop();
      if (t) return onProgress(Math.min(0.99, (t[1] * 3600 + t[2] * 60 + Number(t[3])) / Math.max(length, 0.1)));
      const p = [...text.matchAll(/\[download\]\s+(\d+(?:\.\d+)?)%/g)].pop();
      if (p) onProgress(Math.min(0.99, Number(p[1]) / 100));
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    child.on("error", (e) => reject(Object.assign(new Error(e.message), { tail: e.message })));
    child.on("close", (code) => {
      if (handle?.cancelled) return reject(Object.assign(new Error("Cancelled."), { cancelled: true }));
      code === 0 ? resolve(tail) : reject(Object.assign(new Error(`exit ${code}`), { tail }));
    });
  });
}

/** Video codec of a file, read from ffmpeg's own description of it (there is no ffprobe bundled). */
function videoCodec(ffmpeg, file) {
  return new Promise((resolve) => {
    execFile(ffmpeg, ["-hide_banner", "-i", file], { windowsHide: true }, (_err, _out, stderr) => {
      const m = /Stream #\d+:\d+.*?: Video: (\w+)/.exec(String(stderr));
      resolve(m ? m[1] : null);
    });
  });
}

/**
 * Downloads one section and leaves a single file in `dir`.
 * format "h264": MP4 with H.264 + AAC, which every editor opens (re-encodes unless already H.264).
 * format "original": whatever YouTube serves (VP9/AV1 at 4K), in an MKV, untouched.
 */
async function makeClip(opts, onProgress, handle = {}) {
  const { ytdlp, ffmpeg, id, title, start, end, height, exact, format, dir } = opts;
  const length = end - start;
  fs.mkdirSync(dir, { recursive: true });
  const base = `${safeName(title)} [${stamp(start)}-${stamp(end)}] ${height}p`;
  const raw = freePath(dir, `${base}.download`, "mkv");
  const cleanup = () => fs.rmSync(raw, { force: true });

  try {
    onProgress({ stage: exact ? "Downloading and cutting" : "Downloading", fraction: 0 });
    await runTracked(ytdlp, ytdlpArgs({ id, start, end, height, exact, ffmpeg, out: raw }), length,
      (f) => onProgress({ stage: exact ? "Downloading and cutting" : "Downloading", fraction: f }), handle);
    if (!fs.existsSync(raw)) throw Object.assign(new Error("no file"), { tail: "The download finished without producing a file." });

    if (format === "original") {
      const out = freePath(dir, base, "mkv");
      fs.renameSync(raw, out);
      return out;
    }

    const out = freePath(dir, base, "mp4");
    const codec = await videoCodec(ffmpeg, raw);
    const video = codec === "h264"
      ? ["-c:v", "copy"]
      : ["-c:v", "libx264", "-preset", "medium", "-crf", "17", "-pix_fmt", "yuv420p"];
    onProgress({ stage: codec === "h264" ? "Saving" : "Converting to H.264", fraction: 0 });
    try {
      await runTracked(ffmpeg, ["-y", "-i", raw, ...video, "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", out], length,
        (f) => onProgress({ stage: "Converting to H.264", fraction: f }), handle);
    } catch (e) {
      fs.rmSync(out, { force: true });
      throw e;
    }
    cleanup();
    return out;
  } catch (e) {
    cleanup();
    if (e.cancelled) throw e;
    throw new Error(friendlyError(e.tail || e.message));
  }
}

function cancel(handle) {
  handle.cancelled = true;
  handle.child?.kill();
}

module.exports = { QUALITIES, parseVideoId, getInfo, makeClip, cancel, safeName, freePath, ytdlpArgs, videoCodec, friendlyError };
