// Checks the parts that don't need the internet: link recognition, file naming, the queue,
// and the convert-to-H.264 step, using a fake yt-dlp that writes local test files.
const assert = require("node:assert");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const core = require("../src/core");
const { createQueue } = require("../src/queue");
const ffmpeg = require("ffmpeg-static");

(async () => {
  // Links
  assert.equal(core.parseVideoId("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10"), "dQw4w9WgXcQ");
  assert.deepEqual(core.parseLink("youtu.be/dQw4w9WgXcQ?si=abc"), { site: "youtube", label: "YouTube", url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ", id: "dQw4w9WgXcQ" });
  assert.equal(core.parseLink("https://www.instagram.com/reel/Cabc123/?igsh=x").site, "instagram");
  assert.equal(core.parseLink("https://vm.tiktok.com/ZMabc/").site, "tiktok");
  assert.equal(core.parseLink("https://x.com/user/status/123").site, "x");
  assert.equal(core.parseLink("https://twitter.com/user/status/123").site, "x");
  assert.equal(core.parseLink("https://in.pinterest.com/pin/123/").site, "pinterest");
  assert.equal(core.parseLink("https://pin.it/abc").site, "pinterest");
  assert.equal(core.parseLink("https://example.com/watch?v=dQw4w9WgXcQ"), null);
  assert.equal(core.parseLink("https://notinstagram.com/reel/1"), null);
  assert.equal(core.parseLink("https://www.youtube.com/playlist?list=PL1"), null);
  assert.equal(core.parseLink("--exec=calc"), null);
  assert.equal(core.parseLink("file:///etc/passwd"), null);
  assert.equal(core.safeName('A: "b" / c? <d>.'), "A b c d");

  // Arguments: the link always comes last, after "--", so it can never be read as an option.
  const a = core.ytdlpArgs({ url: "https://x.com/a/status/1", start: 62.5, end: 70, height: 2160, exact: true, ffmpeg: "ff", out: "o.mkv", extra: ["--cookies-from-browser", "firefox"] });
  assert.ok(a.includes("--force-keyframes-at-cuts") && a.includes("*62.5-70") && a.includes("firefox"));
  assert.deepEqual(a.slice(-2), ["--", "https://x.com/a/status/1"]);
  const whole = core.ytdlpArgs({ url: "u", height: 720, exact: true, ffmpeg: "ff", out: "o" });
  assert.ok(!whole.includes("--download-sections") && !whole.includes("--force-keyframes-at-cuts"));

  // Test media
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "srv-"));
  const vp9 = path.join(dir, "vp9.mkv");
  const h264 = path.join(dir, "h264.mkv");
  const gen = ["-v", "error", "-f", "lavfi", "-i", "testsrc2=size=640x360:rate=30", "-f", "lavfi", "-i", "sine", "-t", "3"];
  execFileSync(ffmpeg, [...gen, "-c:v", "libvpx-vp9", "-b:v", "300k", "-c:a", "libopus", vp9]);
  execFileSync(ffmpeg, [...gen, "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", h264]);
  assert.deepEqual(await core.probe(ffmpeg, vp9).then((p) => [p.video, p.audio, Math.round(p.duration)]), ["vp9", "opus", 3]);

  // Stand-in for yt-dlp: copies a sample to wherever "-o" points. FAKE_SRC picks which one.
  fs.writeFileSync(path.join(dir, "fake.js"),
    `const a=process.argv; const src=process.env.FAKE_SRC; if(src==="FAIL"){console.error("ERROR: [Instagram] abc: login required");process.exit(1)}
     setTimeout(()=>{require("fs").copyFileSync(src, a[a.indexOf("-o")+1]); console.log("[download] 100%")}, Number(process.env.FAKE_DELAY||0));`);
  const fake = path.join(dir, "fake.sh");
  fs.writeFileSync(fake, `#!/bin/sh\nexec node "$(dirname "$0")/fake.js" "$@"\n`, { mode: 0o755 });

  const base = { ytdlp: fake, ffmpeg, url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ", title: "Test: clip?", height: 1080, exact: true, dir: path.join(dir, "out") };
  process.env.FAKE_SRC = vp9;
  const stages = [];
  const cut = await core.makeClip({ ...base, start: 5, end: 8, format: "h264" }, (p) => stages.push(p.stage));
  assert.equal(path.basename(cut), "Test clip [00.00.05-00.00.08] 1080p.mp4");
  assert.deepEqual(await core.probe(ffmpeg, cut).then((p) => [p.video, p.audio]), ["h264", "aac"]);
  assert.ok(stages.includes("Converting to H.264"));

  // Whole video that is already H.264/AAC (typical for Instagram, TikTok, X): copied, not re-encoded.
  process.env.FAKE_SRC = h264;
  const stages2 = [];
  const full = await core.makeClip({ ...base, format: "h264" }, (p) => stages2.push(p.stage));
  assert.equal(path.basename(full), "Test clip.mp4");
  assert.ok(!stages2.includes("Converting to H.264") && stages2.includes("Saving"));
  const again = await core.makeClip({ ...base, format: "h264" }, () => {});
  assert.equal(path.basename(again), "Test clip (2).mp4", "a second download must not overwrite the first");
  const mkv = await core.makeClip({ ...base, format: "original" }, () => {});
  assert.equal(path.extname(mkv), ".mkv");
  assert.deepEqual(fs.readdirSync(base.dir).filter((f) => f.includes(".download")), [], "temporary files are cleaned up");

  process.env.FAKE_SRC = "FAIL";
  await assert.rejects(core.makeClip({ ...base, format: "h264" }, () => {}), /wants a login/);
  await assert.rejects(core.makeClip({ ...base, ytdlp: path.join(dir, "missing"), format: "h264" }, () => {}), /engine is missing/);

  // Queue: runs up to the limit at once, the rest wait; failures and cancels are reported; history survives a restart.
  const historyFile = path.join(dir, "history.json");
  let peak = 0, live = 0;
  const finished = [];
  const makeQueue = () => createQueue({
    historyFile, getLimit: () => 2, onChange: () => {}, onDone: (j) => finished.push(j.title),
    runJob: (job, onProgress, handle) => new Promise((resolve, reject) => {
      live++; peak = Math.max(peak, live);
      onProgress({ stage: "Downloading", fraction: 0.5 });
      handle.timer = setTimeout(() => { live--; job.title === "bad" ? reject(new Error("nope")) : resolve("/tmp/" + job.title + ".mp4"); }, 60);
      handle.stop = () => { clearTimeout(handle.timer); live--; reject(Object.assign(new Error("Cancelled."), { cancelled: true })); };
    }),
  });
  const q = makeQueue();
  for (const t of ["a", "b", "bad", "c", "d"]) q.add({ title: t, url: "u" });
  assert.equal(q.list().filter((j) => j.status === "running").length, 2);
  const stop = (h) => { h.cancelled = true; h.stop(); };
  q.cancel(q.list().find((j) => j.title === "d").id, stop);          // still waiting
  q.cancel(q.list().find((j) => j.title === "a").id, stop);          // already running
  await new Promise((r) => setTimeout(r, 400));
  const by = Object.fromEntries(q.list().map((j) => [j.title, j.status]));
  assert.deepEqual(by, { a: "cancelled", b: "done", bad: "failed", c: "done", d: "cancelled" });
  assert.equal(peak, 2, "never more than the limit at once");
  assert.deepEqual(finished.sort(), ["b", "c"]);
  assert.equal(q.list().find((j) => j.title === "bad").error, "nope");
  q.retry(q.list().find((j) => j.title === "d").id);
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(q.list().find((j) => j.title === "d").status, "done");
  assert.deepEqual(makeQueue().list().map((j) => j.title).sort(), ["b", "c", "d"], "finished downloads are remembered");
  q.clearFinished();
  assert.equal(makeQueue().list().length, 0);

  fs.rmSync(dir, { recursive: true, force: true });
  console.log("all tests passed");
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
