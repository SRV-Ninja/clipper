// Turns one long recording (a podcast episode, an interview) into several captioned vertical clips.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { probe, runTracked, safeName, ytdlpArgs, friendlyError } = require("./core");
const captions = require("./captions");
const { ensureFont } = require("./fonts");
const reframe = require("./reframe");

const W = 1080;
const H = 1920;
const LENGTHS = { short: { min: 15, max: 35, label: "15–35 seconds" }, medium: { min: 25, max: 60, label: "25–60 seconds" }, long: { min: 45, max: 90, label: "45–90 seconds" } };

/* ---------- transcript ---------- */

/** Speech-to-text with per-word timings, from Deepgram. Returns [{ w, s, e }]. */
async function transcribe(audioPath, key, signal) {
  if (!key) throw new Error("Add your transcription key in Settings first.");
  let res;
  try {
    res = await fetch("https://api.deepgram.com/v1/listen?model=nova-3&smart_format=true", {
      method: "POST",
      headers: { Authorization: `Token ${key}`, "Content-Type": "audio/mpeg" },
      body: await fs.promises.readFile(audioPath),
      signal,
    });
  } catch (e) {
    if (e.name === "AbortError") throw e;
    throw new Error("Couldn't reach the transcription service. Check the internet connection.");
  }
  if (res.status === 401 || res.status === 403) throw new Error("The transcription key was refused. Check it in Settings.");
  if (res.status === 402) throw new Error("The transcription account is out of credit.");
  if (!res.ok) throw new Error(`Transcription failed (${res.status}).`);
  const words = (await res.json())?.results?.channels?.[0]?.alternatives?.[0]?.words;
  if (!Array.isArray(words) || !words.length) throw new Error("No speech was found in that recording.");
  return words.map((x) => ({ w: x.punctuated_word || x.word, s: x.start, e: x.end }));
}

/** Groups words into sentence-like lines that can be pointed at by number. */
function toLines(words) {
  const lines = [];
  let cur = [];
  const flush = () => {
    if (!cur.length) return;
    lines.push({ start: cur[0].s, end: cur[cur.length - 1].e, text: cur.map((x) => x.w).join(" ") });
    cur = [];
  };
  words.forEach((w, i) => {
    cur.push(w);
    const next = words[i + 1];
    if (/[.?!]["')]?$/.test(w.w) || cur.length >= 40 || (next && next.s - w.e > 1.2)) flush();
  });
  flush();
  return lines;
}

const clock = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;

/* ---------- choosing the clips ---------- */

/** No model available: take passages spread evenly through the recording. */
function spacedPicks(lines, want, len) {
  const picks = [];
  const total = lines[lines.length - 1].end;
  const aim = (len.min + len.max) / 2;
  for (let k = 0; k < want; k++) {
    const anchor = (total * (k + 0.5)) / want;
    let i = lines.findIndex((l) => l.start >= anchor);
    if (i < 0) break;
    const start = lines[i].start;
    while (i < lines.length - 1 && lines[i].end - start < aim) i++;
    while (i > 0 && lines[i].end - start > len.max && lines[i - 1].end > start) i--;
    const end = Math.min(lines[i].end, start + len.max);
    if (end - start < Math.min(len.min, 10) || picks.some((p) => start < p.end && end > p.start)) continue;
    picks.push({ start, end, title: `Clip ${picks.length + 1}`, caption: "" });
  }
  return picks;
}

/**
 * Asks Claude for the passages that will work best as short videos.
 * Falls back to evenly spaced passages when there is no key or the request fails.
 * Returns { picks, usedModel }.
 */
async function pickClips(words, duration, { count, length, key, model }) {
  const lines = toLines(words);
  const len = LENGTHS[length] || LENGTHS.medium;
  const want = count || Math.min(10, Math.max(3, Math.round(duration / 300)));
  if (!lines.length) return { picks: [], usedModel: false };
  if (!key) return { picks: spacedPicks(lines, want, len), usedModel: false };

  try {
    const Anthropic = require("@anthropic-ai/sdk");
    const { zodOutputFormat } = require("@anthropic-ai/sdk/helpers/zod");
    const { z } = require("zod");
    const Picks = z.object({
      clips: z.array(z.object({ start_line: z.number().int(), end_line: z.number().int(), title: z.string(), caption: z.string() })),
    });
    const client = new Anthropic({ apiKey: key });
    const response = await client.messages.parse({
      model: model || "claude-opus-5-5",
      max_tokens: 16000,
      system: `You choose the passages of a long recording, usually a podcast or interview, that will work best as short vertical videos for Instagram Reels, YouTube Shorts and TikTok.

A good clip is one complete thought that makes sense to someone who has not heard the rest: a surprising claim and its reason, a short story with a payoff, a strong opinion, a practical tip, or a funny exchange. It opens on a sentence that needs no earlier context and ends on a resolved thought, not mid-argument. Skip introductions, sponsor reads, housekeeping, and passages that lean on something said earlier.

The transcript is given one sentence per line as "<line number> [<time>] <text>". Choose up to ${want} passages, best first. Each passage is a run of consecutive lines lasting between ${len.min} and ${len.max} seconds; give its first and last line numbers. Passages must not overlap. Fewer strong passages are better than padding the list with weak ones.

For each passage write a title of at most 8 words to show on screen at the start of the video, in the speaker's own register rather than clickbait, and a caption of one to three sentences for the social post, in plain text with no hashtags. Write both in the language of the recording.`,
      messages: [{ role: "user", content: lines.map((l, i) => `${i} [${clock(l.start)}] ${l.text}`).join("\n") }],
      output_config: { format: zodOutputFormat(Picks) },
    });
    const parsed = response.parsed_output;
    if (response.stop_reason === "refusal" || !parsed) throw new Error(`no usable answer (${response.stop_reason})`);

    const picks = [];
    for (const c of parsed.clips) {
      const a = lines[c.start_line];
      let endIdx = Math.min(c.end_line, lines.length - 1);
      if (!a || endIdx < c.start_line) continue;
      while (endIdx > c.start_line && lines[endIdx].end - a.start > len.max + 10) endIdx--;
      const end = lines[endIdx].end;
      if (end - a.start < 8 || picks.some((p) => a.start < p.end && end > p.start)) continue;
      picks.push({ start: a.start, end, title: c.title.trim(), caption: c.caption.trim() });
    }
    if (!picks.length) throw new Error("the model returned no valid passages");
    return { picks, usedModel: true };
  } catch (e) {
    return { picks: spacedPicks(lines, want, len), usedModel: false, modelError: e.status === 401 ? "The clip-picking key was refused." : String(e.message || e).slice(0, 200) };
  }
}

/* ---------- fonts ---------- */

/** A bold font that is already on this computer, used when the chosen caption font can't be downloaded. */
function captionFont() {
  const win = process.env.WINDIR || "C:\\Windows";
  const candidates = {
    win32: [[path.join(win, "Fonts", "arialbd.ttf"), "Arial"]],
    darwin: [["/System/Library/Fonts/Supplemental/Arial Bold.ttf", "Arial"], ["/Library/Fonts/Arial Bold.ttf", "Arial"]],
    linux: [["/usr/share/fonts/opentype/inter/Inter-Bold.otf", "Inter"], ["/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", "DejaVu Sans"]],
  }[process.platform] || [];
  const found = candidates.find(([file]) => fs.existsSync(file));
  return found ? { file: found[0], family: found[1] } : { file: null, family: "Arial" };
}

/* ---------- rendering ---------- */

const FORMATS = {
  fit: "Fit",
  fill: "Fill",
  speaker: "Follow speaker",
  split: "Split screen",
  gameplay: "Gameplay",
};

/**
 * The ffmpeg picture pipeline for one clip. `frame` is { kind, plan }: the format actually used
 * (after any fallback) and, for the face-based formats, the crops worked out by reframe.js.
 */
function videoFilter(frame, hasVideo, assName) {
  const text = `ass=${assName}:fontsdir=_fonts`;
  const full = `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H}`;
  if (!hasVideo)
    return ["-filter_complex", `[1:a]showwaves=s=${W}x420:mode=cline:colors=white:r=30,format=yuva420p[w];[0:v][w]overlay=0:750[b];[b]${text}[v]`, "-map", "[v]", "-map", "1:a"];
  if (frame.kind === "speaker") return ["-vf", `${frame.plan.filter},scale=${W}:${H},fps=30,${text}`];
  if (frame.kind === "split" || frame.kind === "gameplay") {
    const topH = frame.kind === "split" ? 960 : 640;
    return ["-filter_complex",
      `[0:v]fps=30,split[a][b];[a]${frame.plan.top},scale=${W}:${topH}[t];[b]${frame.plan.bottom},scale=${W}:${H - topH}[u];[t][u]vstack[c];[c]${text}[v]`,
      "-map", "[v]", "-map", "0:a?"];
  }
  if (frame.kind === "fit")
    return ["-filter_complex",
      `[0:v]fps=30,split[a][b];[a]${full},boxblur=24:4,eq=brightness=-0.18[bg];` +
      `[b]scale=${W}:-2[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2[c];[c]${text}[v]`, "-map", "[v]", "-map", "0:a?"];
  return ["-vf", `${full},fps=30,${text}`];
}

/** Works out the framing for one clip, falling back to a simpler format when no face can be found. */
async function planFrame({ layout, ffmpeg, src, info, start, end, modelFile }, handle) {
  if (!info.video || !["speaker", "split", "gameplay"].includes(layout)) return { kind: layout };
  const samples = await reframe.sampleFaces(
    { ffmpeg, src, start, end, width: info.width, height: info.height, modelFile, mode: layout === "gameplay" ? "camera" : "speaker" }, handle);
  if (layout === "split") {
    const plan = reframe.planSplit(samples, info.width, info.height);
    if (plan) return { kind: "split", plan };
  }
  if (layout === "gameplay") {
    const plan = reframe.planGameplay(samples, info.width, info.height);
    return plan ? { kind: "gameplay", plan } : { kind: "fit", fellBack: true };
  }
  // Split screen with only one person in view becomes a single-speaker clip.
  const follow = reframe.planFollow(samples, info.width, info.height);
  return follow ? { kind: "speaker", plan: follow, fellBack: layout !== "speaker" } : { kind: "fill", fellBack: true };
}

async function renderClip({ ffmpeg, dir, src, hasVideo, frame, assName, start, end, outName }, onProgress, handle) {
  const length = end - start;
  const input = ["-ss", String(start), "-t", String(length), "-i", src];
  const args = [
    "-y",
    ...(hasVideo ? input : ["-f", "lavfi", "-i", `color=c=0x0a0a0a:s=${W}x${H}:r=30`, ...input]),
    ...videoFilter(frame, hasVideo, assName),
    "-t", String(length),
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p",
    "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart",
    outName,
  ];
  await runTracked(ffmpeg, args, length, onProgress, handle, dir);
}

/** A folder in `parent` that doesn't already exist. */
function freeDir(parent, name) {
  let dir = path.join(parent, name);
  for (let n = 2; fs.existsSync(dir); n++) dir = path.join(parent, `${name} (${n})`);
  return dir;
}

/**
 * The whole job. `opts.url` (downloaded with yt-dlp) or `opts.file` (already on disk) is the recording.
 * Returns the folder holding the clips, a captions.txt with titles and post text, and the transcript.
 * `deps` lets tests replace the two online steps.
 */
async function makeShorts(opts, onProgress, handle = {}, deps = {}) {
  const { ytdlp, ffmpeg, url, file, title, dir, dataDir, extra, count, length, style, keys = {} } = opts;
  const layout = FORMATS[opts.layout] ? opts.layout : "fit";
  const doTranscribe = deps.transcribe || transcribe;
  const doPick = deps.pickClips || pickClips;
  const controller = new AbortController();
  handle.abort = () => controller.abort();
  const stopIfCancelled = () => {
    if (handle.cancelled) throw Object.assign(new Error("Cancelled."), { cancelled: true });
  };

  const out = freeDir(dir, `${safeName(title)} shorts`);
  const fontsDir = path.join(out, "_fonts");
  fs.mkdirSync(fontsDir, { recursive: true });
  const temp = [fontsDir];
  let finished = false;
  try {
    let src = file;
    if (url) {
      src = path.join(out, "_source.mkv");
      temp.push(src);
      onProgress({ stage: "Downloading the episode", fraction: 0 });
      try {
        await runTracked(ytdlp, ytdlpArgs({ url, height: 1080, ffmpeg, out: src, extra }), 0, (f) => onProgress({ stage: "Downloading the episode", fraction: f * 0.3 }), handle);
      } catch (e) {
        if (e.cancelled) throw e;
        throw new Error(friendlyError(e.tail || e.message));
      }
    }
    if (!src || !fs.existsSync(src)) throw new Error("The recording couldn't be found.");
    const info = await probe(ffmpeg, src);
    if (!info.audio) throw new Error("That recording has no sound, so there is nothing to transcribe.");
    if (info.duration < 60) throw new Error("That recording is under a minute long. Use Videos → Trim a section instead.");

    const audio = path.join(out, "_audio.mp3");
    temp.push(audio);
    onProgress({ stage: "Preparing the sound", fraction: 0.3 });
    await runTracked(ffmpeg, ["-y", "-i", src, "-vn", "-ac", "1", "-ar", "16000", "-c:a", "libmp3lame", "-b:a", "48k", audio], info.duration,
      (f) => onProgress({ stage: "Preparing the sound", fraction: 0.3 + f * 0.05 }), handle);

    onProgress({ stage: "Transcribing", fraction: 0.36 });
    const words = await doTranscribe(audio, keys.deepgram, controller.signal);
    stopIfCancelled();

    onProgress({ stage: "Choosing the best moments", fraction: 0.45 });
    const { picks, usedModel, modelError } = await doPick(words, info.duration, { count, length, key: keys.anthropic });
    stopIfCancelled();
    if (!picks.length) throw new Error("No clip-worthy passages were found in that recording.");

    // Caption font: the chosen family, or a font already on this computer if it can't be fetched.
    const st = style ? captions.normalize(style) : null;
    const system = captionFont();
    let font = { file: system.file, name: system.family, italic: !!(st && st.italic) };
    let fontNote = "";
    if (st && dataDir) {
      try {
        font = await ensureFont(path.join(dataDir, "fonts"), st.font, st.weight, st.italic, controller.signal);
      } catch (e) {
        if (e.name === "AbortError") throw e;
        fontNote = `The font ${st.font} couldn't be downloaded, so ${system.family} was used instead.`;
      }
    }
    if (font.file) fs.copyFileSync(font.file, path.join(fontsDir, path.basename(font.file)));

    const needsFaces = !!info.video && ["speaker", "split", "gameplay"].includes(layout);
    const modelFile = needsFaces ? await reframe.ensureModel() : null;
    const notes = [];
    let fellBack = 0;
    for (let i = 0; i < picks.length; i++) {
      const p = picks[i];
      const stage = `Rendering clip ${i + 1} of ${picks.length}`;
      const at = (f) => 0.5 + (0.5 * (i + f)) / picks.length;
      if (needsFaces) onProgress({ stage: `Framing clip ${i + 1} of ${picks.length}`, fraction: at(0) });
      const frame = await planFrame({ layout, ffmpeg, src, info, start: p.start, end: p.end, modelFile }, handle);
      stopIfCancelled();
      if (frame.fellBack) fellBack++;
      onProgress({ stage, fraction: at(0.1) });
      const assName = `_clip${i}.ass`;
      temp.push(path.join(out, assName));
      fs.writeFileSync(path.join(out, assName), captions.buildAss({
        words, start: p.start, end: p.end, title: usedModel ? p.title : "", style: st, fontName: font.name, italic: font.italic, layout: frame.kind,
      }));
      const outName = `${String(i + 1).padStart(2, "0")} ${safeName(p.title).slice(0, 60)}.mp4`;
      await renderClip({ ffmpeg, dir: out, src, hasVideo: !!info.video, frame, assName, start: p.start, end: p.end, outName },
        (f) => onProgress({ stage, fraction: at(0.1 + f * 0.9) }), handle);
      notes.push(`${outName}\n${clock(p.start)} – ${clock(p.end)} of the recording${p.caption ? `\n\n${p.caption}` : ""}`);
    }

    const remarks = [
      url && !info.video ? "Only the sound of this recording could be downloaded, not the picture, so the clips show a waveform. Update the engine in Settings and run it again to get the picture." : "",
      usedModel ? "" : `The clips were taken at even intervals${modelError ? ` because clip picking failed (${modelError})` : " because no clip-picking key is set in Settings"}.`,
      fellBack ? `${fellBack === picks.length ? "No" : "In some clips no"} face could be found for the ${FORMATS[layout]} format, so a simpler framing was used${fellBack === picks.length ? "" : " for those"}.` : "",
      fontNote,
    ].filter(Boolean);
    const header = remarks.length ? `Note: ${remarks.join(" ")}\n\n` : "";
    fs.writeFileSync(path.join(out, "captions.txt"), header + notes.join("\n\n----------\n\n") + os.EOL);
    fs.writeFileSync(path.join(out, "transcript.txt"), toLines(words).map((l) => `[${clock(l.start)}] ${l.text}`).join(os.EOL) + os.EOL);
    finished = true;
    return out;
  } catch (e) {
    if (e.name === "AbortError" || handle.cancelled) throw Object.assign(new Error("Cancelled."), { cancelled: true });
    if (e.cancelled) throw e;
    throw new Error(e.tail ? friendlyError(e.tail) : e.message);
  } finally {
    for (const t of temp) fs.rmSync(t, { recursive: true, force: true });
    // A failed or cancelled run leaves nothing behind.
    if (!finished) fs.rmSync(out, { recursive: true, force: true });
  }
}

module.exports = { LENGTHS, FORMATS, transcribe, toLines, pickClips, spacedPicks, makeShorts, captionFont, videoFilter, planFrame };
