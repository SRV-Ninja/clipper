// Turns a clip into a 1080x1920 vertical video, framed on the people in it.
const fs = require("node:fs");
const reframe = require("./reframe");

const W = 1080;
const H = 1920;
const FRAMING = {
  speaker: "Speaker",
  split: "Split screen",
  fill: "Centre",
};

/**
 * Decides how to frame `src`. Each choice falls back to a simpler one when the people it needs
 * can't be found, and says so in `note`.
 * Returns { used, filter, note } where `filter` is the ffmpeg arguments for the picture.
 */
async function plan({ ffmpeg, src, info, mode }, handle) {
  const full = `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},fps=30`;
  const centre = (note) => ({ used: "fill", filter: ["-vf", full], note });
  // Already upright footage only needs fitting to the frame.
  if (mode === "fill" || info.height >= info.width) return centre("");

  const modelFile = await reframe.ensureModel();
  const sample = (kind) => reframe.sampleFaces({ ffmpeg, src, start: 0, end: info.duration, width: info.width, height: info.height, modelFile, mode: kind }, handle);
  const follow = (samples, note) => {
    const p = reframe.planFollow(samples, info.width, info.height);
    return p ? { used: "follow", filter: ["-vf", `${p.filter},scale=${W}:${H},fps=30`], note } : null;
  };

  if (mode === "split") {
    const samples = await sample("speaker");
    const p = reframe.planSplit(samples, info.width, info.height);
    if (p)
      return {
        used: "split", note: "",
        filter: ["-filter_complex", `[0:v]fps=30,split[a][b];[a]${p.top},scale=${W}:${H / 2}[t];[b]${p.bottom},scale=${W}:${H / 2}[u];[t][u]vstack[v]`, "-map", "[v]", "-map", "0:a?"],
      };
    return follow(samples, "Two people weren't found side by side, so the frame follows the one person in view.")
      || centre("No face was found, so the frame is cropped to the centre.");
  }

  const samples = await sample("talk");
  const p = reframe.planSpeaker(samples, info.width, info.height);
  if (p) return { used: "speaker", filter: ["-vf", `${p.filter},scale=${W}:${H},fps=30`], note: "" };
  return follow(samples, "") || centre("No face was found, so the frame is cropped to the centre.");
}

/** Writes the vertical version of `src` to `out`. Returns { used, note }. */
async function reframeFile({ ffmpeg, src, out, mode }, onProgress, handle = {}) {
  const { probe, runTracked } = require("./core");
  const info = await probe(ffmpeg, src);
  if (!info.video || !info.width) throw new Error("That clip has no picture to reframe.");
  onProgress({ stage: mode === "fill" ? "Reframing" : "Finding the people in the clip", fraction: 0 });
  const p = await plan({ ffmpeg, src, info, mode: FRAMING[mode] ? mode : "speaker" }, handle);
  if (handle.cancelled) throw Object.assign(new Error("Cancelled."), { cancelled: true });
  try {
    await runTracked(ffmpeg, ["-y", "-i", src, ...p.filter, "-c:v", "libx264", "-preset", "fast", "-crf", "18", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", out],
      info.duration, (f) => onProgress({ stage: "Reframing", fraction: f }), handle);
  } catch (e) {
    fs.rmSync(out, { force: true });
    throw e;
  }
  return { used: p.used, note: p.note };
}

module.exports = { FRAMING, reframeFile };
