// Everything that talks to yt-dlp and ffmpeg. No Electron in here, so it can be tested with plain Node.
const { spawn, execFile } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const QUALITIES = [2160, 1440, 1080, 720, 480];

const SITES = [
  { site: "youtube", label: "YouTube", test: (h) => h === "youtu.be" || /(^|\.)youtube(-nocookie)?\.com$/.test(h) },
  { site: "instagram", label: "Instagram", test: (h) => /(^|\.)instagram\.com$/.test(h) },
  { site: "tiktok", label: "TikTok", test: (h) => /(^|\.)tiktok\.com$/.test(h) },
  { site: "x", label: "X", test: (h) => /(^|\.)(twitter|x)\.com$/.test(h) },
  { site: "facebook", label: "Facebook", test: (h) => h === "fb.watch" || /(^|\.)(facebook|fb)\.com$/.test(h) },
  { site: "pinterest", label: "Pinterest", test: (h) => h === "pin.it" || /(^|\.)pinterest\.[a-z.]{2,6}$/.test(h) },
];

function toUrl(input) {
  try {
    const raw = String(input || "").trim();
    const url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    return url.protocol === "http:" || url.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

/** Accepts the usual YouTube URL shapes and returns the 11-character video id. */
function parseVideoId(input) {
  const url = toUrl(input);
  if (!url) return null;
  const host = url.hostname.toLowerCase().replace(/^(www\.|m\.|music\.)/, "");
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

/** Recognises a link to a supported site. Returns { site, label, url, id? } or null. */
function parseLink(input) {
  const url = toUrl(input);
  if (!url) return null;
  const host = url.hostname.toLowerCase();
  const match = SITES.find((s) => s.test(host));
  if (!match) return null;
  if (match.site === "youtube") {
    const id = parseVideoId(url.href);
    return id ? { site: "youtube", label: "YouTube", url: watchUrl(id), id } : null;
  }
  return { site: match.site, label: match.label, url: url.href };
}

function friendlyError(raw) {
  const s = String(raw).toLowerCase();
  if (s.includes("private video") || s.includes("this account is private")) return "That video is private.";
  if (s.includes("confirm your age") || s.includes("age-restricted")) return "That video is age-restricted and can't be fetched.";
  if (s.includes("login required") || s.includes("log in") || s.includes("rate-limit reached") || s.includes("cookies"))
    return "This site wants a login. In Settings, choose the browser you're signed in with, then try again.";
  if (s.includes("video unavailable") || s.includes("is not available") || s.includes("has been removed")) return "That video is unavailable.";
  if (s.includes("sign in to confirm") || s.includes("http error 429")) return "The site is rate-limiting this connection. Wait a few minutes and try again.";
  if (s.includes("requested format is not available")) return "That quality isn't available for this video.";
  if (s.includes("no sound")) return "That video has no sound to save as MP3.";
  if (s.includes("no video") || s.includes("unsupported url")) return "No video was found at that link.";
  if (s.includes("enoent")) return "The download engine is missing. Use Settings → Update engine.";
  if (s.includes("unable to download") || s.includes("getaddrinfo") || s.includes("timed out")) return "Couldn't reach the site. Check the internet connection.";
  const last = String(raw).trim().split("\n").filter((l) => /error/i.test(l)).pop();
  return last ? last.replace(/^ERROR:\s*/i, "").slice(0, 200) : "Something went wrong. Try updating the engine in Settings.";
}

/** Title, length and best available quality for a video. `extra` carries login options. */
function getInfo(ytdlp, url, extra = []) {
  return new Promise((resolve, reject) => {
    execFile(ytdlp, ["-J", "--no-playlist", "--playlist-items", "1", "--no-warnings", ...extra, "--", url],
      { timeout: 90_000, maxBuffer: 128 * 1024 * 1024, windowsHide: true },
      (err, stdout, stderr) => {
        if (err) return reject(new Error(friendlyError(stderr || err.message)));
        try {
          let j = JSON.parse(stdout);
          if (Array.isArray(j.entries)) j = j.entries[0] || j; // posts with several videos: take the first
          if (j.is_live) return reject(new Error("Live streams can't be downloaded until they finish."));
          const heights = (j.formats || []).filter((f) => f.vcodec && f.vcodec !== "none" && f.height).map((f) => f.height);
          resolve({
            title: String(j.title || j.id || "Untitled"),
            channel: String(j.uploader || j.channel || ""),
            duration: Number(j.duration) || 0,
            maxHeight: heights.length ? Math.max(...heights) : 1080,
            thumbnail: typeof j.thumbnail === "string" ? j.thumbnail : "",
          });
        } catch {
          reject(new Error("Couldn't read that video's details."));
        }
      });
  });
}

/** "My: video / title?" -> "My video title" */
function safeName(title) {
  return String(title).replace(/[<>:"/\\|?*\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().replace(/[. ]+$/, "").slice(0, 80).trim() || "video";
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

/** `start`/`end` are optional: without them the whole video is downloaded. `audioOnly` fetches just the best sound. */
function ytdlpArgs({ url, start, end, height, exact, ffmpeg, out, extra = [], audioOnly = false }) {
  const section = start != null && end != null;
  return [
    "-f", audioOnly ? "ba/b" : `bv*[height<=${height}]+ba/b[height<=${height}]/b`,
    ...(section ? ["--download-sections", `*${start}-${end}`] : []),
    ...(section && exact ? ["--force-keyframes-at-cuts"] : []),
    "--merge-output-format", "mkv",
    "--ffmpeg-location", ffmpeg,
    "--no-playlist", "--playlist-items", "1", "--no-warnings", "--newline", "--no-part", "--no-mtime",
    ...extra,
    "-o", out,
    "--", url,
  ];
}

const SOUND_ONLY = "Only the sound could be downloaded, not the picture. Update the engine in Settings and try again.";

/** Runs a process, reporting ffmpeg/yt-dlp progress as a 0..1 fraction (of `length` seconds when known). */
function runTracked(cmd, args, length, onProgress, handle, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { windowsHide: true, cwd });
    if (handle) handle.child = child;
    let tail = "";
    const onData = (buf) => {
      const text = buf.toString();
      tail = (tail + text).slice(-6000);
      const t = length ? [...text.matchAll(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/g)].pop() : null;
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

/** Codecs and length of a file, read from ffmpeg's own description of it (there is no ffprobe bundled). */
function probe(ffmpeg, file) {
  return new Promise((resolve) => {
    execFile(ffmpeg, ["-hide_banner", "-i", file], { windowsHide: true }, (_err, _out, stderr) => {
      const text = String(stderr);
      const d = /Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/.exec(text);
      const size = /Stream #\d+:\d+.*?: Video: .*?\b(\d{2,5})x(\d{2,5})\b/.exec(text);
      resolve({
        width: size ? Number(size[1]) : 0,
        height: size ? Number(size[2]) : 0,
        video: (/Stream #\d+:\d+.*?: Video: (\w+)/.exec(text) || [])[1] || null,
        audio: (/Stream #\d+:\d+.*?: Audio: (\w+)/.exec(text) || [])[1] || null,
        duration: d ? d[1] * 3600 + d[2] * 60 + Number(d[3]) : 0,
      });
    });
  });
}
const videoCodec = (ffmpeg, file) => probe(ffmpeg, file).then((p) => p.video);

/**
 * Downloads one video (or one section of it) and leaves a single file in `dir`.
 * format "h264": MP4 with H.264 + AAC, which every editor opens (re-encodes only what isn't already that).
 * format "original": whatever the site serves, in an MKV, untouched.
 * format "mp3": sound only, at the best quality the site offers.
 */
async function makeClip(opts, onProgress, handle = {}) {
  const { ytdlp, ffmpeg, url, title, start, end, height, exact, format, dir, extra, vertical } = opts;
  const section = start != null && end != null;
  fs.mkdirSync(dir, { recursive: true });
  const mp3 = format === "mp3";
  const range = section ? ` [${stamp(start)}-${stamp(end)}]` : "";
  const base = safeName(title) + range + (section && !mp3 ? ` ${height}p` : "");
  const raw = freePath(dir, `${base}.download`, "mkv");
  const cleanup = () => fs.rmSync(raw, { force: true });
  const stage = section && exact ? "Downloading and cutting" : "Downloading";

  try {
    onProgress({ stage, fraction: 0 });
    await runTracked(ytdlp, ytdlpArgs({ url, start, end, height, exact, ffmpeg, out: raw, extra, audioOnly: mp3 }), section ? end - start : 0,
      (f) => onProgress({ stage, fraction: f }), handle);
    if (!fs.existsSync(raw)) throw Object.assign(new Error("no file"), { tail: "No video was found at that link." });
    // An engine that has fallen behind a site's changes can be handed the sound without the picture.
    // Saving that as a "video" would be wrong, so it is reported instead.
    if (!mp3 && !(await probe(ffmpeg, raw)).video) throw Object.assign(new Error(SOUND_ONLY), { soundOnly: true });

    if (mp3) {
      const out = freePath(dir, base, "mp3");
      const { audio, duration } = await probe(ffmpeg, raw);
      if (!audio) throw Object.assign(new Error("no audio"), { tail: "That video has no sound to save as MP3." });
      onProgress({ stage: "Making the MP3", fraction: 0 });
      try {
        // -q:a 0 is the highest-quality variable bitrate the MP3 encoder offers.
        await runTracked(ffmpeg, ["-y", "-i", raw, "-vn", "-c:a", "libmp3lame", "-q:a", "0", out], duration,
          (f) => onProgress({ stage: "Making the MP3", fraction: f }), handle);
      } catch (e) {
        fs.rmSync(out, { force: true });
        throw e;
      }
      cleanup();
      return out;
    }

    if (vertical && !mp3) {
      // A vertical version, framed on the people in the clip. Always an MP4, whatever the File setting.
      const out = freePath(dir, `${base} vertical`, "mp4");
      const r = await require("./vertical").reframeFile({ ffmpeg, src: raw, out, mode: vertical }, onProgress, handle);
      if (r.note) onProgress({ stage: "Saving", fraction: 0.99, note: r.note });
      cleanup();
      return out;
    }

    if (format === "original") {
      const out = freePath(dir, base, "mkv");
      fs.renameSync(raw, out);
      return out;
    }

    const out = freePath(dir, base, "mp4");
    const info = await probe(ffmpeg, raw);
    const video = info.video === "h264" ? ["-c:v", "copy"] : ["-c:v", "libx264", "-preset", "medium", "-crf", "17", "-pix_fmt", "yuv420p"];
    const audio = info.audio === "aac" ? ["-c:a", "copy"] : ["-c:a", "aac", "-b:a", "192k"];
    const converting = info.video !== "h264";
    onProgress({ stage: converting ? "Converting to H.264" : "Saving", fraction: converting ? 0 : 0.99 });
    try {
      await runTracked(ffmpeg, ["-y", "-i", raw, ...video, ...audio, "-movflags", "+faststart", out], info.duration,
        (f) => converting && onProgress({ stage: "Converting to H.264", fraction: f }), handle);
    } catch (e) {
      fs.rmSync(out, { force: true });
      throw e;
    }
    cleanup();
    return out;
  } catch (e) {
    cleanup();
    if (e.cancelled || e.soundOnly) throw e;
    throw new Error(friendlyError(e.tail || e.message));
  }
}

function cancel(handle) {
  handle.cancelled = true;
  handle.child?.kill();
}

module.exports = { QUALITIES, SITES, toUrl, runTracked, parseVideoId, parseLink, getInfo, makeClip, cancel, safeName, freePath, ytdlpArgs, probe, videoCodec, friendlyError };
