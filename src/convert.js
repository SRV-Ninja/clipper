// Converts files already on the computer from one format to another with the bundled ffmpeg.
const fs = require("node:fs");
const path = require("node:path");
const { probe, runTracked, freePath, friendlyError } = require("./core");

const IMAGE_EXT = ["jpg", "jpeg", "png", "webp", "bmp", "tif", "tiff", "avif"];
const AUDIO_EXT = ["mp3", "wav", "m4a", "aac", "flac", "ogg", "opus", "wma", "aiff"];
const UNSUPPORTED = { heic: "HEIC photos", heif: "HEIF photos" };

const x264 = ["-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p"];
// Copies streams that are already in the target codec, so a MOV→MP4 of H.264 footage is near-instant.
const h264Args = (info) => [
  ...(info.video === "h264" ? ["-c:v", "copy"] : x264),
  ...(info.audio === "aac" ? ["-c:a", "copy"] : ["-c:a", "aac", "-b:a", "192k"]),
];

const TARGETS = {
  mp4: { label: "MP4", ext: "mp4", group: "video", args: (i) => [...h264Args(i), "-movflags", "+faststart"] },
  mov: { label: "MOV", ext: "mov", group: "video", args: h264Args },
  prores: { label: "MOV ProRes", ext: "mov", group: "video", args: () => ["-c:v", "prores_ks", "-profile:v", "2", "-pix_fmt", "yuv422p10le", "-c:a", "pcm_s16le"] },
  mkv: { label: "MKV", ext: "mkv", group: "video", args: () => ["-c", "copy"] },
  webm: { label: "WebM", ext: "webm", group: "video", args: () => ["-c:v", "libvpx-vp9", "-crf", "32", "-b:v", "0", "-row-mt", "1", "-c:a", "libopus", "-b:a", "128k"] },
  gif: { label: "GIF", ext: "gif", group: "video", args: () => ["-vf", "fps=12,scale=480:-1:flags=lanczos", "-an", "-loop", "0"] },
  mp3: { label: "MP3", ext: "mp3", group: "audio", args: () => ["-vn", "-c:a", "libmp3lame", "-q:a", "0"] },
  wav: { label: "WAV", ext: "wav", group: "audio", args: () => ["-vn", "-c:a", "pcm_s16le"] },
  m4a: { label: "M4A", ext: "m4a", group: "audio", args: () => ["-vn", "-c:a", "aac", "-b:a", "256k"] },
  jpg: { label: "JPG", ext: "jpg", group: "image", args: () => ["-frames:v", "1", "-q:v", "2"] },
  png: { label: "PNG", ext: "png", group: "image", args: () => ["-frames:v", "1"] },
  webp: { label: "WebP", ext: "webp", group: "image", args: () => ["-frames:v", "1", "-c:v", "libwebp", "-quality", "92"] },
};

const extOf = (file) => path.extname(file).slice(1).toLowerCase();

/** What a file is, and which formats it can become. */
function describe(file) {
  const ext = extOf(file);
  const group = IMAGE_EXT.includes(ext) ? "image" : AUDIO_EXT.includes(ext) ? "audio" : "video";
  const ids = group === "image" ? ["jpg", "png", "webp"]
    : group === "audio" ? ["mp3", "wav", "m4a"]
    : ["mp4", "mov", "prores", "mkv", "webm", "gif", "mp3", "wav", "m4a"];
  return {
    path: file, name: path.basename(file), ext: ext.toUpperCase() || "?", group,
    unsupported: UNSUPPORTED[ext] ? `${UNSUPPORTED[ext]} can't be converted yet.` : null,
    // Converting a file to the format it already has is offered only where it changes something (MOV → MOV ProRes).
    targets: ids.filter((id) => TARGETS[id].ext !== ext || id === "prores").map((id) => ({ id, label: TARGETS[id].label })),
  };
}

/** Converts `src` and saves the result next to it. Returns the new file's path. */
async function convert({ ffmpeg, src, target }, onProgress, handle = {}) {
  const t = TARGETS[target];
  const d = describe(src);
  if (!t) throw new Error("Unknown format.");
  if (d.unsupported) throw new Error(d.unsupported);
  if (!fs.existsSync(src)) throw new Error("That file is no longer there.");
  if (!d.targets.some((x) => x.id === target)) throw new Error(`A ${d.ext} file can't be turned into ${t.label}.`);

  const info = await probe(ffmpeg, src);
  if (!info.video && !info.audio) throw new Error("That file isn't a video, sound or picture this app can read.");
  if (t.group === "audio" && !info.audio) throw new Error("That file has no sound.");
  if (t.group !== "audio" && !info.video) throw new Error("That file has no picture, so it can only become a sound file.");

  const out = freePath(path.dirname(src), path.basename(src, path.extname(src)), t.ext);
  onProgress({ stage: "Converting", fraction: 0 });
  try {
    await runTracked(ffmpeg, ["-y", "-i", src, ...t.args(info), out], info.duration, (f) => onProgress({ stage: "Converting", fraction: f }), handle);
  } catch (e) {
    fs.rmSync(out, { force: true });
    if (e.cancelled) throw e;
    const tail = String(e.tail || e.message);
    throw new Error(/invalid data|could not find codec|moov atom/i.test(tail) ? "That file is damaged or in a format this app can't read." : friendlyError(tail));
  }
  return out;
}

module.exports = { TARGETS, describe, convert };
