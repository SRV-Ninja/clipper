const $ = (id) => document.getElementById(id);
const show = (el, on) => (el.hidden = !on);
const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
};

const state = {
  tab: "new", jobs: [], height: 2160, format: "h264", cut: "exact", qualities: [], sites: [],
  info: null, start: 0, end: 0, seen: null, toastFile: null, files: [], target: null,
};
let player = null;
let previewTimer = null;
let toastTimer = null;

/* ---------- helpers ---------- */
function formatTime(total) {
  const t = Math.max(0, Math.round(total * 10) / 10);
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = t % 60;
  const whole = Math.floor(s);
  const frac = Math.round((s - whole) * 10);
  const ss = String(whole).padStart(2, "0") + (frac ? "." + frac : "");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}
function parseTime(text) {
  const parts = text.trim().split(":");
  if (!parts.length || parts.length > 3) return null;
  let total = 0;
  for (const p of parts) {
    if (!/^\d+(\.\d+)?$/.test(p)) return null;
    total = total * 60 + parseFloat(p);
  }
  return total;
}
const qualityLabel = (h) => (h === 2160 ? "Best · 4K" : h === 1440 ? "2K" : `${h}p`);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const links = () => $("links").value.split(/\s+/).map((s) => s.trim()).filter(Boolean);
const fileName = (file) => String(file || "").split(/[\\/]/).pop();
const SKIN_NAMES = { noir: "Noir", paper: "Paper", graphite: "Graphite", signal: "Signal" };
const BROWSER_NAMES = { none: "No browser", firefox: "Firefox", chrome: "Chrome", edge: "Edge", brave: "Brave", safari: "Safari" };

/* ---------- startup and settings ---------- */
function applyState(s) {
  state.qualities = s.qualities;
  state.sites = s.sites;
  document.documentElement.dataset.skin = s.skin;
  $("s-folder").textContent = s.outputDir;
  $("s-engine").textContent = s.engineVersion ? `yt-dlp ${s.engineVersion}` : "not installed";
  $("s-app").textContent = s.appVersion;
  $("links-hint").textContent = `Works with ${s.sites.join(", ")}.`;
  show($("engine-problem"), !s.engineVersion);
  if (!s.engineVersion)
    $("engine-problem").textContent = `The download engine couldn't be set up (${s.engineError || "unknown error"}). Check the internet connection, then open Settings and choose Update engine.`;

  const skins = $("skins");
  skins.textContent = "";
  for (const k of s.skins) {
    const b = el("button", "skin" + (k === s.skin ? " is-on" : ""));
    b.type = "button";
    b.dataset.skin = k;
    b.setAttribute("aria-pressed", k === s.skin);
    b.append(el("span", "swatch"), el("span", null, SKIN_NAMES[k] || k));
    b.addEventListener("click", async () => applyState(await window.api.set({ skin: k })));
    skins.appendChild(b);
  }
  const sim = $("s-sim");
  sim.textContent = "";
  for (let i = 1; i <= 6; i++) sim.appendChild(new Option(String(i), String(i), false, i === s.simultaneous));
  const br = $("s-browser");
  br.textContent = "";
  for (const k of s.browsers) br.appendChild(new Option(BROWSER_NAMES[k] || k, k, false, k === s.browser));

  const q = $("quality");
  q.textContent = "";
  for (const h of s.qualities.filter((x) => x !== 1440)) {
    const b = el("button", null, qualityLabel(h));
    b.type = "button";
    b.dataset.v = h;
    q.appendChild(b);
  }
  renderNew();
  renderImages();
  renderConvert();
  if (s.jobs) setJobs(s.jobs);
}
$("s-sim").addEventListener("change", async (e) => applyState(await window.api.set({ simultaneous: Number(e.target.value) })));
$("s-browser").addEventListener("change", async (e) => applyState(await window.api.set({ browser: e.target.value })));
async function changeFolder() {
  $("s-folder").textContent = await window.api.chooseFolder();
}
$("s-change").addEventListener("click", changeFolder);
$("s-open").addEventListener("click", () => window.api.openFolder());
$("open-folder").addEventListener("click", () => window.api.openFolder());
$("open-settings").addEventListener("click", () => $("settings").showModal());
$("s-close").addEventListener("click", () => $("settings").close());
$("s-update").addEventListener("click", async (e) => {
  e.target.disabled = true;
  $("s-engine").textContent = "Updating…";
  try {
    $("s-engine").textContent = `yt-dlp ${await window.api.updateEngine()}`;
    show($("engine-problem"), false);
  } catch (err) {
    $("s-engine").textContent = err.message;
  }
  e.target.disabled = false;
});

/* ---------- tabs ---------- */
function setTab(tab) {
  state.tab = tab;
  for (const b of document.querySelectorAll(".tabs button")) b.setAttribute("aria-selected", b.dataset.tab === tab);
  for (const t of ["new", "images", "convert", "active", "done"]) show($("tab-" + t), t === tab);
}
document.querySelector(".tabs").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-tab]");
  if (b) setTab(b.dataset.tab);
});

/* ---------- new downloads ---------- */
function renderNew() {
  const n = links().length;
  const mp3 = state.format === "mp3";
  $("download").textContent = n > 1 ? `Download ${n} ${mp3 ? "MP3s" : "videos"}` : mp3 ? "Download MP3" : "Download";
  $("add-trim").textContent = mp3 ? "Download this section as MP3" : "Download this section";
  // Quality only applies to picture; an MP3 always takes the best sound available.
  $("quality").classList.toggle("is-disabled", mp3);
  $("format-help").textContent = mp3
    ? "MP3 saves the sound only, at the best quality the site offers."
    : state.format === "original"
      ? "Original keeps the site's own video format in an MKV file. Fastest, but not every editor reads it."
      : "MP4 opens in every editor. Videos in other formats are converted, which adds time.";
  $("download").disabled = n === 0;
  $("trim").disabled = n !== 1;
  $("trim").title = n === 1 ? "" : "Trimming works on one link at a time";
  for (const [group, key] of [["quality", "height"], ["format", "format"], ["cut", "cut"]])
    $(group).querySelectorAll("button").forEach((b) => b.classList.toggle("is-on", String(b.dataset.v) === String(state[key])));
  $("cut-help").textContent = state.cut === "exact"
    ? "Starts and ends on the frame you picked. Re-encodes, so 4K takes a while."
    : "No re-encoding, but snaps to the nearest keyframe and can be a few seconds off.";
}
$("links").addEventListener("input", renderNew);
for (const [group, key, num] of [["quality", "height", true], ["format", "format"], ["cut", "cut"]]) {
  $(group).addEventListener("click", (e) => {
    const v = e.target.dataset && e.target.dataset.v;
    if (!v) return;
    state[key] = num ? Number(v) : v;
    renderNew();
  });
}

function newError(text) {
  $("new-error").textContent = text || "";
  show($("new-error"), !!text);
}

async function submit(items) {
  newError("");
  const { added, skipped } = await window.api.add(items);
  if (skipped.length)
    newError(`${skipped.length === 1 ? "1 link was" : skipped.length + " links were"} skipped because ${skipped.length === 1 ? "it isn't" : "they aren't"} from a supported site: ${skipped.join(", ")}`);
  if (added) {
    $("links").value = "";
    closeEditor();
    renderNew();
    setTab("active");
  }
}
$("download").addEventListener("click", () =>
  submit(links().map((url) => ({ url, height: state.height, format: state.format, exact: false })))
);

/* ---------- trim editor ---------- */
$("trim").addEventListener("click", async () => {
  const [url] = links();
  if (!url) return;
  newError("");
  $("trim").disabled = true;
  $("trim").textContent = "Loading…";
  try {
    const info = await window.api.info(url);
    if (!info.duration) throw new Error("This video's length is unknown, so it can't be trimmed. Download it whole instead.");
    state.info = info;
    state.start = 0;
    state.end = Math.min(info.duration, 30);
    for (const id of ["r-start", "r-end"]) {
      $(id).max = info.duration;
      $(id).step = info.duration > 1200 ? 1 : 0.1;
    }
    $("title").textContent = info.title;
    $("meta").textContent = [info.label, info.channel, formatTime(info.duration)].filter(Boolean).join(" · ");
    show($("editor"), true);
    renderTrim();
    mountPlayer(info);
  } catch (err) {
    closeEditor();
    newError(err.message);
  }
  $("trim").textContent = "Trim a section";
  renderNew();
});

function closeEditor() {
  clearInterval(previewTimer);
  if (player) player.destroy();
  player = null;
  state.info = null;
  show($("editor"), false);
}
$("close-editor").addEventListener("click", closeEditor);

function loadYouTubeApi() {
  return new Promise((resolve) => {
    if (window.YT && window.YT.Player) return resolve();
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      if (prev) prev();
      resolve();
    };
    if (!$("yt-api")) {
      const s = document.createElement("script");
      s.id = "yt-api";
      s.src = "https://www.youtube.com/iframe_api";
      document.head.appendChild(s);
    }
  });
}
function mountPlayer(info) {
  clearInterval(previewTimer);
  if (player) player.destroy();
  player = null;
  $("player").querySelectorAll(".mount, iframe").forEach((n) => n.remove());
  const live = info.site === "youtube" && info.id;
  $("player-fallback").textContent = live ? "Loading preview…" : `No preview for ${info.label}. Type the start and end times.`;
  for (const id of ["ph-start", "ph-end", "preview"]) show($(id), live);
  if (!live) return;
  const mount = el("div", "mount");
  $("player").appendChild(mount);
  loadYouTubeApi().then(() => {
    if (!state.info || state.info.id !== info.id) return;
    const p = new window.YT.Player(mount, {
      videoId: info.id, width: "100%", height: "100%", playerVars: { playsinline: 1, rel: 0 },
      events: { onReady: () => (player = p) },
    });
  });
}
$("preview").addEventListener("click", () => {
  if (!player) return;
  clearInterval(previewTimer);
  player.seekTo(state.start, true);
  player.playVideo();
  previewTimer = setInterval(() => {
    if (player && player.getCurrentTime() >= state.end) {
      player.pauseVideo();
      clearInterval(previewTimer);
    }
  }, 200);
});

function setStart(v, seek = true) {
  state.start = clamp(v, 0, Math.max(0, state.end - 0.5));
  if (seek && player) player.seekTo(state.start, true);
  renderTrim();
}
function setEnd(v, seek = true) {
  state.end = clamp(v, state.start + 0.5, state.info.duration);
  if (seek && player) player.seekTo(state.end, true);
  renderTrim();
}
$("r-start").addEventListener("input", (e) => setStart(Number(e.target.value)));
$("r-end").addEventListener("input", (e) => setEnd(Number(e.target.value)));
for (const [id, set, key] of [["t-start", setStart, "start"], ["t-end", setEnd, "end"]]) {
  $(id).addEventListener("blur", (e) => {
    const v = parseTime(e.target.value);
    if (v === null) e.target.value = formatTime(state[key]);
    else set(v);
  });
  $(id).addEventListener("keydown", (e) => e.key === "Enter" && e.target.blur());
}
$("ph-start").addEventListener("click", () => player && setStart(player.getCurrentTime(), false));
$("ph-end").addEventListener("click", () => player && setEnd(player.getCurrentTime(), false));

function renderTrim() {
  const { info, start, end } = state;
  if (!info) return;
  const pct = (v) => (info.duration ? (v / info.duration) * 100 : 0);
  $("r-start").value = start;
  $("r-end").value = end;
  $("fill").style.left = pct(start) + "%";
  $("fill").style.width = pct(end - start) + "%";
  if (document.activeElement !== $("t-start")) $("t-start").value = formatTime(start);
  if (document.activeElement !== $("t-end")) $("t-end").value = formatTime(end);
  $("length").textContent = formatTime(end - start);
}
$("add-trim").addEventListener("click", () => {
  if (!state.info) return;
  if (player) player.pauseVideo();
  submit([{
    url: state.info.url, title: state.info.title, start: state.start, end: state.end,
    height: state.height, format: state.format, exact: state.cut === "exact",
  }]);
});

/* ---------- images ---------- */
const imageLinks = () => $("image-links").value.split(/\s+/).map((s) => s.trim()).filter(Boolean);
function renderImages() {
  const n = imageLinks().length;
  $("get-images").textContent = n > 1 ? `Save ${n} pictures` : "Save picture";
  $("get-images").disabled = n === 0;
}
$("image-links").addEventListener("input", renderImages);
$("get-images").addEventListener("click", async () => {
  const { added, skipped } = await window.api.addImages(imageLinks());
  $("images-error").textContent = skipped.map((x) => `${x.url}: ${x.reason}`).join("\n");
  show($("images-error"), skipped.length > 0);
  if (added) {
    $("image-links").value = skipped.map((x) => x.url).join("\n");
    renderImages();
    setTab("active");
  }
});

/* ---------- convert ---------- */
function addFiles(files) {
  const have = new Set(state.files.map((f) => f.path));
  state.files.push(...files.filter((f) => !have.has(f.path)));
  renderConvert();
}
function renderConvert() {
  const list = $("convert-files");
  list.textContent = "";
  for (const f of state.files) {
    const li = el("li", "item" + (f.unsupported ? " is-off" : ""));
    const text = el("div", "item-text");
    text.append(el("strong", null, f.name), el("span", f.unsupported ? "hint is-error" : "hint", f.unsupported || `${f.ext} · ${f.group}`));
    li.append(text, button("text-btn", "Remove", () => {
      state.files = state.files.filter((x) => x.path !== f.path);
      renderConvert();
    }));
    list.appendChild(li);
  }
  // Offer only the formats every selected file can become.
  const usable = state.files.filter((f) => !f.unsupported);
  const common = usable.length ? usable[0].targets.filter((t) => usable.every((f) => f.targets.some((x) => x.id === t.id))) : [];
  if (!common.some((t) => t.id === state.target)) state.target = common[0] ? common[0].id : null;
  const seg = $("target");
  seg.textContent = "";
  for (const t of common) {
    const b = el("button", t.id === state.target ? "is-on" : null, t.label);
    b.type = "button";
    b.addEventListener("click", () => {
      state.target = t.id;
      renderConvert();
    });
    seg.appendChild(b);
  }
  show($("convert-options"), state.files.length > 0);
  $("convert-go").disabled = !state.target;
  $("convert-go").textContent = usable.length > 1 ? `Convert ${usable.length} files` : "Convert";
  $("target-help").textContent = !usable.length ? ""
    : !common.length ? "These files have no format in common. Convert pictures, sound and video separately."
    : (TARGET_HELP[state.target] || "") + " The new file is saved next to the original.";
}
const TARGET_HELP = {
  mp4: "H.264 video that plays and edits everywhere.",
  mov: "H.264 video in a QuickTime file.",
  prores: "ProRes 422 for editing. Very large files.",
  mkv: "Repackages the file without changing its video or sound.",
  webm: "Small files for the web. Slow to make.",
  gif: "A silent 480-pixel animation.",
  mp3: "Sound only.", wav: "Uncompressed sound.", m4a: "Sound only, AAC.",
  jpg: "Small files, no transparency.", png: "Keeps transparency.", webp: "Small files for the web.",
};
$("choose-files").addEventListener("click", async () => addFiles(await window.api.chooseFiles()));
$("convert-clear").addEventListener("click", () => {
  state.files = [];
  renderConvert();
});
const drop = $("drop");
for (const type of ["dragenter", "dragover"])
  drop.addEventListener(type, (e) => {
    e.preventDefault();
    drop.classList.add("is-over");
  });
for (const type of ["dragleave", "drop"]) drop.addEventListener(type, () => drop.classList.remove("is-over"));
drop.addEventListener("drop", async (e) => {
  e.preventDefault();
  if (e.dataTransfer.files.length) addFiles(await window.api.describeDropped(e.dataTransfer.files));
});
// Dropping a file anywhere else must not make the window navigate to it.
for (const type of ["dragover", "drop"]) window.addEventListener(type, (e) => e.preventDefault());
$("convert-go").addEventListener("click", async () => {
  show($("convert-error"), false);
  try {
    const { added } = await window.api.addConvert(state.files.filter((f) => !f.unsupported).map((f) => f.path), state.target);
    if (added) {
      state.files = [];
      renderConvert();
      setTab("active");
    }
  } catch (err) {
    $("convert-error").textContent = err.message;
    show($("convert-error"), true);
  }
});

/* ---------- lists ---------- */
function describe(job) {
  if (job.kind === "image" || job.kind === "convert") return job.label;
  if (job.format === "mp3") return [job.label, job.start != null ? `${formatTime(job.start)} – ${formatTime(job.end)}` : null, "MP3"].filter(Boolean).join(" · ");
  const bits = [job.label];
  if (job.start != null) bits.push(`${formatTime(job.start)} – ${formatTime(job.end)}`);
  bits.push(job.start != null || job.height !== 2160 ? qualityLabel(job.height).replace("Best · ", "") : "Best quality");
  return bits.join(" · ");
}
function button(cls, text, fn) {
  const b = el("button", cls, text);
  b.type = "button";
  b.addEventListener("click", fn);
  return b;
}

function renderLists() {
  const active = state.jobs.filter((j) => j.status === "queued" || j.status === "running");
  const done = state.jobs.filter((j) => j.status === "done" || j.status === "failed" || j.status === "cancelled");
  $("n-active").textContent = active.length || "";
  $("n-done").textContent = done.filter((j) => j.status === "done").length || "";

  const a = $("list-active");
  a.textContent = "";
  for (const j of active) {
    const li = el("li", "item");
    const text = el("div", "item-text");
    text.append(el("strong", null, j.title || j.url), el("span", "hint", describe(j)));
    const status = el("span", "item-status", j.status === "queued" ? "Waiting" : `${j.stage} ${Math.round(j.fraction * 100)}%`);
    const bar = el("div", "bar");
    const fill = el("div");
    fill.style.width = (j.status === "queued" ? 0 : Math.max(2, j.fraction * 100)) + "%";
    bar.appendChild(fill);
    li.append(text, status, button("text-btn", "Cancel", () => window.api.cancel(j.id)), bar);
    a.appendChild(li);
  }
  show($("empty-active"), !active.length);

  const d = $("list-done");
  d.textContent = "";
  for (const j of done) {
    const li = el("li", "item" + (j.status === "done" ? "" : " is-off"));
    const text = el("div", "item-text");
    if (j.status === "done") {
      text.append(el("strong", null, fileName(j.file) || j.title), el("span", "hint", describe(j)));
      li.append(text,
        button("btn btn-primary btn-sm", "Show in folder", () => window.api.reveal(j.file)),
        button("text-btn", "Open", () => window.api.openFile(j.file)),
        button("text-btn", "Remove", () => window.api.remove(j.id)));
    } else {
      text.append(el("strong", null, j.title || j.url),
        el("span", j.status === "failed" ? "hint is-error" : "hint", j.status === "failed" ? j.error : "Cancelled"));
      li.append(text, button("btn btn-ghost btn-sm", "Try again", () => window.api.retry(j.id)),
        button("text-btn", "Remove", () => window.api.remove(j.id)));
    }
    d.appendChild(li);
  }
  show($("empty-done"), !done.length);
  show($("done-head"), !!done.length);
}

function setJobs(jobs) {
  // Announce downloads that finished since the last update, but not the history loaded at startup.
  const finished = new Set(jobs.filter((j) => j.status === "done").map((j) => j.id));
  if (state.seen) {
    const fresh = jobs.find((j) => j.status === "done" && !state.seen.has(j.id));
    if (fresh) toast(fresh);
  }
  state.seen = finished;
  state.jobs = jobs;
  renderLists();
}
window.api.onJobs(setJobs);
$("clear-done").addEventListener("click", () => window.api.clearFinished());

/* ---------- "download done" notice ---------- */
function toast(job) {
  state.toastFile = job.file;
  $("toast-title").textContent = job.kind === "convert" ? "Conversion done" : "Download done";
  $("toast-name").textContent = fileName(job.file) || job.title;
  show($("toast"), true);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => show($("toast"), false), 12000);
}
$("toast-show").addEventListener("click", () => {
  window.api.reveal(state.toastFile);
  show($("toast"), false);
});
$("toast-close").addEventListener("click", () => show($("toast"), false));

window.api.state().then(applyState);
