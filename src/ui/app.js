const $ = (id) => document.getElementById(id);
const show = (el, on) => (el.hidden = !on);

const state = { info: null, start: 0, end: 0, height: 1080, cut: "exact", format: "h264", busy: false, outputDir: "", qualities: [] };
let player = null;
let previewTimer = null;

/* ---------- time helpers ---------- */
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
const qualityLabel = (h) => (h === 2160 ? "4K" : h === 1440 ? "2K" : `${h}p`);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/* ---------- startup ---------- */
async function refreshState() {
  const s = await window.api.state();
  state.outputDir = s.outputDir;
  state.qualities = s.qualities;
  $("folder").textContent = s.outputDir;
  $("s-folder").textContent = s.outputDir;
  $("s-engine").textContent = s.engineVersion ? `yt-dlp ${s.engineVersion}` : "not installed";
  $("s-app").textContent = s.appVersion;
  show($("engine-problem"), !s.engineVersion);
  if (!s.engineVersion)
    $("engine-problem").textContent = `The download engine couldn't be set up (${s.engineError || "unknown error"}). Check the internet connection, then open Settings and choose Update engine.`;
}

/* ---------- loading a video ---------- */
$("url-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const url = $("url").value.trim();
  if (!url || state.busy) return;
  $("load").disabled = true;
  $("load").textContent = "Loading…";
  show($("load-error"), false);
  try {
    const info = await window.api.info(url);
    state.info = info;
    state.start = 0;
    state.end = Math.min(info.duration, 30);
    state.height = state.qualities.find((q) => q <= info.maxHeight) || 480;
    for (const id of ["r-start", "r-end"]) {
      $(id).max = info.duration;
      $(id).step = info.duration > 1200 ? 1 : 0.1;
    }
    $("title").textContent = info.title;
    $("meta").textContent = [info.channel, formatTime(info.duration)].filter(Boolean).join(" · ");
    show($("editor"), true);
    show($("clip-error"), false);
    render();
    mountPlayer(info.id);
  } catch (err) {
    show($("editor"), false);
    $("load-error").textContent = err.message;
    show($("load-error"), true);
  } finally {
    $("load").disabled = false;
    $("load").textContent = "Load video";
  }
});

/* ---------- preview player ---------- */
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
function mountPlayer(id) {
  clearInterval(previewTimer);
  if (player) player.destroy();
  player = null;
  $("player").querySelectorAll(".mount, iframe").forEach((n) => n.remove());
  const mount = document.createElement("div");
  mount.className = "mount";
  $("player").appendChild(mount);
  loadYouTubeApi().then(() => {
    if (!state.info || state.info.id !== id) return;
    const p = new window.YT.Player(mount, {
      videoId: id, width: "100%", height: "100%", playerVars: { playsinline: 1, rel: 0 },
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

/* ---------- trim controls ---------- */
function setStart(v, seek = true) {
  state.start = clamp(v, 0, Math.max(0, state.end - 0.5));
  if (seek && player) player.seekTo(state.start, true);
  render();
}
function setEnd(v, seek = true) {
  state.end = clamp(v, state.start + 0.5, state.info.duration);
  if (seek && player) player.seekTo(state.end, true);
  render();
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

for (const [group, key] of [["cut", "cut"], ["format", "format"]]) {
  $(group).addEventListener("click", (e) => {
    const v = e.target.dataset && e.target.dataset.v;
    if (!v || state.busy) return;
    state[key] = v;
    render();
  });
}

const HELP = {
  exact: "Exact: starts and ends on the frame you picked. Re-encodes, so 4K takes a while.",
  fast: "Fast: no re-encoding of the cut, but it snaps to the nearest keyframe and can be off by a few seconds.",
  h264: "MP4 (H.264) opens in every editor. 4K sources are converted, which adds time.",
  original: "Original keeps YouTube's own video (VP9 or AV1 at 4K) in an MKV file. Fastest, but not every editor reads it.",
};

function render() {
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

  const box = $("qualities");
  box.textContent = "";
  for (const q of state.qualities.filter((x) => x <= Math.max(info.maxHeight, 480))) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "chip" + (q === state.height ? " is-on" : "");
    b.textContent = qualityLabel(q);
    b.disabled = state.busy;
    b.setAttribute("aria-pressed", q === state.height);
    b.addEventListener("click", () => {
      state.height = q;
      render();
    });
    box.appendChild(b);
  }
  for (const [group, key] of [["cut", "cut"], ["format", "format"]])
    $(group).querySelectorAll("button").forEach((b) => b.classList.toggle("is-on", b.dataset.v === state[key]));
  $("option-help").textContent = `${HELP[state.cut]} ${HELP[state.format]}`;

  $("go").textContent = `Trim & save · ${qualityLabel(state.height)}`;
  show($("action-idle"), !state.busy);
  show($("action-busy"), state.busy);
  for (const id of ["r-start", "r-end", "t-start", "t-end", "ph-start", "ph-end", "load"]) $(id).disabled = state.busy;
}

/* ---------- making a clip ---------- */
window.api.onProgress((p) => {
  $("stage").textContent = `${p.stage}… ${Math.round(p.fraction * 100)}%`;
  $("bar").style.width = Math.max(3, p.fraction * 100) + "%";
});

$("go").addEventListener("click", async () => {
  if (state.busy || !state.info) return;
  state.busy = true;
  show($("clip-error"), false);
  $("stage").textContent = "Starting…";
  $("bar").style.width = "3%";
  if (player) player.pauseVideo();
  render();
  try {
    const file = await window.api.clip({
      url: `https://youtu.be/${state.info.id}`, title: state.info.title, start: state.start, end: state.end,
      height: state.height, exact: state.cut === "exact", format: state.format,
    });
    addDone(file);
  } catch (err) {
    if (err.message !== "Cancelled.") {
      $("clip-error").textContent = err.message;
      show($("clip-error"), true);
    }
  } finally {
    state.busy = false;
    render();
  }
});
$("cancel").addEventListener("click", () => window.api.cancel());

function addDone(file) {
  const li = document.createElement("li");
  li.className = "card";
  const name = document.createElement("span");
  name.textContent = file.split(/[\\/]/).pop();
  const btn = document.createElement("button");
  btn.className = "btn btn-ghost btn-sm";
  btn.textContent = "Show in folder";
  btn.addEventListener("click", () => window.api.reveal(file));
  li.append(name, btn);
  $("done").prepend(li);
  show($("done-section"), true);
}

/* ---------- settings ---------- */
async function changeFolder() {
  await window.api.chooseFolder();
  await refreshState();
}
$("folder").addEventListener("click", changeFolder);
$("s-change").addEventListener("click", changeFolder);
$("s-open").addEventListener("click", () => window.api.openFolder());
$("open-settings").addEventListener("click", () => $("settings").showModal());
$("s-close").addEventListener("click", () => $("settings").close());
$("s-update").addEventListener("click", async (e) => {
  e.target.disabled = true;
  $("s-engine").textContent = "Updating…";
  try {
    await window.api.updateEngine();
  } catch (err) {
    $("s-engine").textContent = err.message;
  }
  e.target.disabled = false;
  await refreshState();
});

refreshState();
