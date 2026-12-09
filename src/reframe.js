// Auto-reframe: finds faces in a clip and works out how to crop it for each vertical format.
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const pico = require("picojs");

// The face-finding model ships inside the app (src/models/facefinder). It is the "facefinder" cascade
// from the pico project by Nenad Markus, used under that project's MIT licence.
const MODEL_FILE = path.join(__dirname, "models", "facefinder");
const MODEL_SHA256 = "d8014993e7298c7b1865d1f8b855d6dbf4ec5c808bf879e2091ab6837abf90cd";
// Sampling: speakers fill a good part of the frame, so a small picture sampled often is enough. A streamer's
// camera is a small box that doesn't move, so it needs a larger picture but far fewer samples.
// "talk" looks more closely and more often, because it also measures mouth movement to tell who is speaking.
const SAMPLING = { speaker: { width: 320, fps: 4, minFace: 0.07 }, camera: { width: 720, fps: 1, minFace: 0.035 }, talk: { width: 480, fps: 6, minFace: 0.07 } };
let classifier = null;

/** The model file to use. Checked once against its known fingerprint, so a damaged copy is caught early. */
async function ensureModel() {
  if (!fs.existsSync(MODEL_FILE)) throw new Error("The face-finding model is missing from the app. Reinstall SRV Studio.");
  const sum = require("node:crypto").createHash("sha256").update(fs.readFileSync(MODEL_FILE)).digest("hex");
  if (sum !== MODEL_SHA256) throw new Error("The face-finding model in the app is damaged. Reinstall SRV Studio.");
  return MODEL_FILE;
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

/** Average brightness change between two frames inside a box (pixel coordinates, clipped to the frame). */
function change(cur, prev, w, h, x0, y0, x1, y1) {
  x0 = Math.max(0, Math.round(x0)); x1 = Math.min(w, Math.round(x1));
  y0 = Math.max(0, Math.round(y0)); y1 = Math.min(h, Math.round(y1));
  if (x1 <= x0 || y1 <= y0) return 0;
  let sum = 0;
  for (let y = y0; y < y1; y++) for (let x = x0, i = y * w + x0; x < x1; x++, i++) sum += Math.abs(cur[i] - prev[i]);
  return sum / ((x1 - x0) * (y1 - y0));
}

/**
 * How much a face's mouth moved since the previous frame, beyond how much the rest of the face moved.
 * Subtracting the upper face stops a nodding or turning head from counting as talking.
 */
function mouthMotion(cur, prev, w, h, face) {
  const s = face.size * h;
  const cx = face.x * w;
  const cy = face.y * h;
  const mouth = change(cur, prev, w, h, cx - 0.25 * s, cy + 0.12 * s, cx + 0.25 * s, cy + 0.45 * s);
  const upper = change(cur, prev, w, h, cx - 0.25 * s, cy - 0.38 * s, cx + 0.25 * s, cy - 0.05 * s);
  return Math.max(0, mouth - 0.8 * upper);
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
    let prev = null;
    child.stdout.on("data", (buf) => {
      pending = pending.length ? Buffer.concat([pending, buf]) : buf;
      while (pending.length >= frameBytes) {
        const frame = Buffer.from(pending.subarray(0, frameBytes));
        const faces = detect(frame, w, h, classify, minFace);
        if (mode === "talk") for (const f of faces) f.motion = prev ? mouthMotion(frame, prev, w, h, f) : 0;
        samples.push({ t: samples.length / FPS, faces });
        prev = frame;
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

/**
 * "Active speaker": with two or more people in shot, a 9:16 window that sits on whoever is talking and
 * cuts across when the speaker changes. Who is talking is judged from mouth movement.
 * Returns null when fewer than two people are found (use planFollow then).
 */
function planSpeaker(samples, width, height) {
  // Group the faces seen over the clip into people, by where they sit across the frame.
  const people = [];
  for (const s of samples)
    for (const f of s.faces) {
      let p = people.find((q) => Math.abs(q.x - f.x) < 0.12);
      if (!p) people.push((p = { x: f.x, n: 0, xs: [] }));
      p.xs.push(f.x);
      p.x = (p.x * p.n + f.x) / ++p.n;
    }
  const present = people.filter((p) => p.n >= Math.max(3, samples.length * 0.2)).sort((a, b) => a.x - b.x);
  if (present.length < 2) return null;
  // Two people share a shot only if they are seen at the same moment. One person who moves, or a
  // recording that cuts between single-person cameras, is better served by following the face.
  const together = samples.filter((s) => present.filter((p) => s.faces.some((f) => Math.abs(f.x - p.x) < 0.12)).length >= 2).length;
  if (together < samples.length * 0.2) return null;

  const step = samples.length > 1 ? samples[1].t - samples[0].t : 1 / 6;
  const perSecond = Math.max(1, Math.round(1 / step));
  // Mouth movement per person over time, then averaged over about a second: speech comes in bursts.
  const raw = present.map((p) => samples.map((s) => {
    const f = s.faces.filter((x) => Math.abs(x.x - p.x) < 0.12).sort((a, b) => b.score - a.score)[0];
    return f ? f.motion || 0 : 0;
  }));
  const smooth = raw.map((m) => m.map((_, i) => {
    let sum = 0, n = 0;
    for (let k = Math.max(0, i - perSecond); k <= Math.min(m.length - 1, i + perSecond); k++) { sum += m[k]; n++; }
    return sum / n;
  }));
  const loudest = (i) => smooth.reduce((best, m, g) => (m[i] > smooth[best][i] ? g : best), 0);

  const cw = even(Math.min(width, (height * 9) / 16));
  const xOf = (g) => clamp(Math.round(median(present[g].xs) * width - cw / 2), 0, width - cw);
  let current = loudest(Math.min(samples.length - 1, perSecond));
  const startX = xOf(current);
  const cuts = [];
  let streak = 0;
  for (let i = 0; i < samples.length; i++) {
    const best = loudest(i);
    // Change only when someone else has clearly been the one talking for most of a second.
    if (best !== current && smooth[best][i] > smooth[current][i] * 1.3 + 0.05) {
      if (++streak >= Math.ceil(perSecond * 0.7)) {
        // Averaging and confirming take about a second, so the cut is placed back where the change began.
        const t = Math.max(0, samples[i].t - 1.1);
        cuts.push({ t, dx: xOf(best) - xOf(current) });
        current = best;
        streak = 0;
      }
    } else streak = 0;
  }
  // Speaker changes are cuts, not pans: the window jumps across in a tenth of a second.
  const expr = [String(startX), ...cuts.map((c) => `${c.dx}*clip((t-${c.t.toFixed(2)})/0.1\\,0\\,1)`)].join("+");
  return { filter: `crop=${cw}:${height}:x='${expr}':y=0`, moves: cuts.length, cuts: cuts.map((c) => +c.t.toFixed(2)), people: present.length, startX, cropWidth: cw };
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

module.exports = { MODEL_FILE, MODEL_SHA256, ensureModel, sampleFaces, planFollow, planSpeaker, planSplit, planGameplay, detect };
