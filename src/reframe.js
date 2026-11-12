// Auto-reframe: finds faces in a clip and works out how to crop it for each vertical format.
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const pico = require("picojs");

const MODEL_URL = "https://raw.githubusercontent.com/nenadmarkus/pico/master/rnt/cascades/facefinder";
// Speakers fill a good part of the frame, so a small picture sampled often is enough. A streamer's
// camera is a small box that doesn't move, so it needs a larger picture but far fewer samples.
const SAMPLING = { speaker: { width: 320, fps: 4, minFace: 0.07 }, camera: { width: 720, fps: 1, minFace: 0.035 } };
let classifier = null;

/** Downloads the small face-detection model on first use and keeps it in the app's data folder. */
async function ensureModel(dataDir, signal) {
  const file = path.join(dataDir, "models", "facefinder");
  if (!fs.existsSync(file)) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const res = await fetch(MODEL_URL, { signal });
    if (!res.ok) throw new Error(`The face-finding model couldn't be downloaded (${res.status}).`);
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length < 100_000) throw new Error("The face-finding model couldn't be downloaded.");
    fs.writeFileSync(file + ".part", bytes);
    fs.renameSync(file + ".part", file);
  }
  return file;
}

function loadModel(file) {
  classifier = classifier || pico.unpack_cascade(new Int8Array(fs.readFileSync(file)));
  return classifier;
}

/** Faces in one greyscale frame, as fractions of the frame: { x, y, size (of height), score }. */
function detect(pixels, w, h, classify, minFace = 0.07) {
  const dets = pico.run_cascade({ pixels, nrows: h, ncols: w, ldim: w }, classify, { shiftfactor: 0.1, minsize: Math.max(14, Math.round(h * minFace)), maxsize: h, scalefactor: 1.1 });
  return pico.cluster_detections(dets, 0.2)
    .filter((d) => d[3] > 8)
    .map((d) => ({ y: d[0] / h, x: d[1] / w, size: d[2] / h, score: d[3] }));
}

/**
 * Looks at a few frames per second of [start, end] and returns, for each, the faces found.
 * `handle.child` is set so the job can be cancelled.
 */
function sampleFaces({ ffmpeg, src, start, end, width, height, modelFile, mode = "speaker" }, handle = {}) {
  const classify = loadModel(modelFile);
  const { width: w, fps: FPS, minFace } = SAMPLING[mode];
  const h = Math.max(2, Math.round((w * height) / width / 2) * 2);
  const frameBytes = w * h;
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpeg, ["-v", "error", "-ss", String(start), "-t", String(end - start), "-i", src, "-vf", `fps=${FPS},scale=${w}:${h},format=gray`, "-f", "rawvideo", "-"], { windowsHide: true });
    handle.child = child;
    const samples = [];
    let pending = Buffer.alloc(0);
    child.stdout.on("data", (buf) => {
      pending = pending.length ? Buffer.concat([pending, buf]) : buf;
      while (pending.length >= frameBytes) {
        samples.push({ t: samples.length / FPS, faces: detect(pending.subarray(0, frameBytes), w, h, classify, minFace) });
        pending = pending.subarray(frameBytes);
      }
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (handle.cancelled) return reject(Object.assign(new Error("Cancelled."), { cancelled: true }));
      code === 0 ? resolve(samples) : reject(new Error("The video couldn't be read for reframing."));
    });
  });
}

const median = (a) => {
  const s = [...a].sort((x, y) => x - y);
  return s.length ? s[Math.floor(s.length / 2)] : 0;
};
const even = (n) => Math.max(2, Math.round(n / 2) * 2);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const best = (faces) => faces.reduce((a, b) => (b.score * b.size > a.score * a.size ? b : a));

/**
 * "Follow the speaker": a 9:16 window that holds still while the main face stays put and glides
 * to a new position when it moves. Returns the crop filter, or null when no face was ever found.
 */
function planFollow(samples, width, height) {
  const cw = even(Math.min(width, (height * 9) / 16));
  const maxX = width - cw;
  const toX = (fx) => clamp(Math.round(fx * width - cw / 2), 0, maxX);
  const seen = samples.filter((s) => s.faces.length);
  if (seen.length < Math.max(2, samples.length * 0.1)) return null;

  // Start on the first face seen, so the opening frames are already framed.
  let current = toX(best(seen[0].faces).x);
  const moves = [];
  const deadZone = cw * 0.22;
  let streak = 0;
  let candidate = current;
  for (const s of samples) {
    if (!s.faces.length) continue;
    const x = toX(best(s.faces).x);
    if (Math.abs(x - current) <= deadZone) {
      streak = 0;
      continue;
    }
    // Move only once the face has settled somewhere new for half a second, not on every twitch.
    if (Math.abs(x - candidate) > deadZone) streak = 0;
    candidate = streak ? Math.round((candidate * streak + x) / (streak + 1)) : x;
    if (++streak >= 2) {
      moves.push({ t: Math.max(0, s.t - 0.25), dx: candidate - current });
      current = candidate;
      streak = 0;
    }
  }
  const start = current - moves.reduce((n, m) => n + m.dx, 0);
  // x(t) = start + each move eased in over 0.35 s. Additive, so the expression never nests deeply.
  const expr = [String(start), ...moves.map((m) => `${m.dx}*clip((t-${m.t.toFixed(2)})/0.35\\,0\\,1)`)].join("+");
  return { filter: `crop=${cw}:${height}:x='${expr}':y=0`, moves: moves.length, startX: start, cropWidth: cw };
}

/** Typical position of the faces on one side of the frame, or null if that side is usually empty. */
function sideFace(samples, pick) {
  const hits = samples.map((s) => s.faces.filter(pick)).filter((f) => f.length).map(best);
  if (hits.length < Math.max(2, samples.length * 0.2)) return null;
  return { x: median(hits.map((f) => f.x)), y: median(hits.map((f) => f.y)), size: median(hits.map((f) => f.size)) };
}

/** A crop of the given shape centred on a face, kept inside the frame. */
function boxAround(face, aspect, width, height, scale) {
  let h = clamp(face.size * height * scale, height * 0.45, height);
  let w = h * aspect;
  if (w > width) {
    w = width;
    h = w / aspect;
  }
  w = even(w);
  h = even(h);
  // Faces sit a little above the middle of a head-and-shoulders frame.
  const x = clamp(Math.round(face.x * width - w / 2), 0, width - w);
  const y = clamp(Math.round(face.y * height - h * 0.42), 0, height - h);
  return `crop=${w}:${h}:${x}:${y}`;
}

/** "Split screen": the left and right speakers stacked, one above the other. Null unless both sides have a face. */
function planSplit(samples, width, height) {
  const left = sideFace(samples, (f) => f.x < 0.5);
  const right = sideFace(samples, (f) => f.x >= 0.5);
  if (!left || !right) return null;
  const aspect = 1080 / 960;
  return { top: boxAround(left, aspect, width, height, 3.2), bottom: boxAround(right, aspect, width, height, 3.2) };
}

/** The streamer's camera box: tighter than a speaker crop, because the camera is small to begin with. */
function camBox(face, width, height) {
  const aspect = 1080 / 640;
  const h = even(clamp(face.size * height * 2.4, height * 0.16, height));
  const w = even(Math.min(width, h * aspect));
  const x = clamp(Math.round(face.x * width - w / 2), 0, width - w);
  const y = clamp(Math.round(face.y * height - h * 0.45), 0, height - h);
  return `crop=${w}:${h}:${x}:${y}`;
}

/** "Gameplay": the streamer's camera on top, the game underneath. Null when no camera face is found. */
function planGameplay(samples, width, height) {
  const cam = sideFace(samples, () => true);
  if (!cam) return null;
  const gw = even(Math.min(width, (height * 1080) / 1280));
  return {
    top: camBox(cam, width, height),
    // The game itself is cropped around the centre of the screen, where most games keep the player.
    bottom: `crop=${gw}:${height}:${Math.round((width - gw) / 2)}:0`,
  };
}

module.exports = { ensureModel, sampleFaces, planFollow, planSplit, planGameplay, detect };
