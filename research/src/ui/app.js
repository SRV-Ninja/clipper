const $ = (id) => document.getElementById(id);
const show = (el, on) => (el.hidden = !on);
const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
};
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
let state = null;
let built = false;

function build(s) {
  for (const n of s.reviewChoices) {
    const b = el("button", null, n === 0 ? "None" : String(n));
    b.type = "button";
    b.dataset.v = n;
    $("reviews").appendChild(b);
  }
  $("reviews").addEventListener("click", async (e) => {
    const v = e.target.dataset && e.target.dataset.v;
    if (v != null && !state.running) render(await window.api.set({ maxReviews: Number(v) }));
  });
  built = true;
}

function render(s) {
  state = s;
  if (!built) build(s);
  $("folder").textContent = s.settings.outDir;
  $("reviews").classList.toggle("is-disabled", s.running);
  $("reviews").querySelectorAll("button").forEach((b) => b.classList.toggle("is-on", Number(b.dataset.v) === s.settings.maxReviews));
  $("save-page").checked = s.settings.savePage;
  $("save-page").disabled = s.running;
  $("choose-folder").disabled = s.running;

  show($("waiting"), !!s.waiting);
  $("waiting-text").textContent = s.waiting === "signin"
    ? "The site is asking you to sign in. Use the browser window that just opened; the app continues by itself afterwards."
    : "The site wants to confirm you're a person. Complete the check in the browser window that just opened; the app continues by itself afterwards.";

  const todo = s.jobs.some((j) => j.status === "waiting" || j.status === "failed");
  const done = s.jobs.filter((j) => j.status === "done").length;
  const failed = s.jobs.filter((j) => j.status === "failed").length;
  show($("start"), !s.running);
  show($("stop"), s.running);
  $("start").disabled = !todo;
  $("start").textContent = done && todo ? "Continue" : "Save listings";
  $("stop").disabled = s.stopping;
  $("stop").textContent = s.stopping ? "Stopping…" : "Stop";
  $("progress").textContent = s.jobs.length ? `${done} of ${s.jobs.length} saved${failed ? ` · ${failed} failed` : ""}` : "";
  show($("clear"), !s.running && s.jobs.length > 0);
  show($("empty"), !s.jobs.length);

  const list = $("list");
  list.textContent = "";
  for (const j of s.jobs) {
    const li = el("li", `item is-${j.status}`);
    const text = el("div", "item-text");
    text.append(el("strong", null, j.title || j.link.url), el("span", "hint", `${j.link.label} · ${j.link.id}`));
    if (j.status === "done") {
      const r = j.result;
      text.append(el("span", "result", [r.price, r.rating != null ? `${r.rating}★` : "", plural(r.images, "picture"), plural(r.videos, "video"), plural(r.reviews, "review")].filter(Boolean).join(" · ")));
      for (const n of r.notes) text.append(el("span", "hint note", n));
    }
    if (j.status === "failed") text.append(el("span", "hint is-error", j.error));
    const status = el("span", "item-status", j.status === "working" ? j.stage || "Working" : j.status === "waiting" ? "Waiting" : j.status === "done" ? "Saved" : "Failed");
    li.append(text, status);
    if (j.status === "done") li.append(button("btn btn-ghost btn-sm", "Open folder", () => window.api.reveal(j.dir)));
    if (j.status !== "working") li.append(button("text-btn", "Remove", () => window.api.remove(j.id)));
    list.appendChild(li);
  }
}
function button(cls, text, fn) {
  const b = el("button", cls, text);
  b.type = "button";
  b.addEventListener("click", fn);
  return b;
}
function message(id, text) {
  $(id).textContent = text || "";
  show($(id), !!text);
}

$("add").addEventListener("click", async () => {
  const lines = $("links").value.split(/\s+/).map((s) => s.trim()).filter(Boolean);
  if (!lines.length) return;
  const { added, skipped } = await window.api.add(lines);
  $("links").value = skipped.join("\n");
  message("add-error", skipped.length ? `${skipped.length === 1 ? "This isn't" : "These aren't"} an Etsy or Amazon listing link, so ${skipped.length === 1 ? "it was" : "they were"} left in the box.` : "");
  if (!added && !skipped.length) message("add-error", "Those listings are already in the list.");
});
$("start").addEventListener("click", async () => {
  message("error", "");
  try {
    await window.api.start();
  } catch (e) {
    message("error", e.message);
  }
});
$("stop").addEventListener("click", () => window.api.stop());
$("skip-wait").addEventListener("click", () => window.api.skipWait());
$("clear").addEventListener("click", () => window.api.clear());
$("choose-folder").addEventListener("click", async () => render(await window.api.chooseFolder()));
$("open-folder").addEventListener("click", () => window.api.openFolder());
$("save-page").addEventListener("change", async (e) => render(await window.api.set({ savePage: e.target.checked })));
document.querySelectorAll("button[data-site]").forEach((b) => b.addEventListener("click", () => window.api.openBrowser(b.dataset.site)));

window.api.onState(render);
window.api.state().then(render);
