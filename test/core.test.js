// Checks the parts that don't need the internet: link recognition, file naming, the queue,
// and the convert-to-H.264 step, using a fake yt-dlp that writes local test files.
const assert = require("node:assert");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const core = require("../src/core");
const { createQueue } = require("../src/queue");
const images = require("../src/images");
const converter = require("../src/convert");
const shorts = require("../src/shorts");
const caps = require("../src/captions");
const fonts = require("../src/fonts");
const reframe = require("../src/reframe");
const vertical = require("../src/vertical");
const http = require("node:http");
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
  assert.equal(core.parseLink("https://www.facebook.com/watch/?v=123").site, "facebook");
  assert.equal(core.parseLink("https://fb.watch/abc/").site, "facebook");
  assert.equal(core.parseLink("https://notfacebook.com/watch"), null);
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
    `const a=process.argv; const sec=process.env.FAKE_SECTION_SRC; const src=(sec && a.includes("--download-sections")) ? sec : process.env.FAKE_SRC; if(src==="FAIL"){console.error("ERROR: [Instagram] abc: login required");process.exit(1)}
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

  // MP3: sound only, named without a quality label; asks yt-dlp for the best audio.
  assert.equal(core.ytdlpArgs({ url: "u", height: 720, ffmpeg: "ff", out: "o", audioOnly: true })[1], "ba/b");
  const mp3 = await core.makeClip({ ...base, format: "mp3" }, () => {});
  assert.equal(path.basename(mp3), "Test clip.mp3");
  assert.deepEqual(await core.probe(ffmpeg, mp3).then((p) => [p.video, p.audio]), [null, "mp3"]);
  const mp3cut = await core.makeClip({ ...base, start: 5, end: 8, format: "mp3" }, () => {});
  assert.equal(path.basename(mp3cut), "Test clip [00.00.05-00.00.08].mp3");

  // A site that hands over the sound without the picture: never saved as a video, but fine as an MP3.
  const soundOnly = path.join(dir, "sound-only.mkv");
  execFileSync(ffmpeg, ["-v", "error", "-f", "lavfi", "-i", "sine", "-t", "3", "-c:a", "libopus", soundOnly]);
  process.env.FAKE_SRC = soundOnly;
  const filesBefore = fs.readdirSync(base.dir).length;
  for (const format of ["h264", "original"])
    await assert.rejects(core.makeClip({ ...base, title: "Sound only", format }, () => {}), (e) => e.soundOnly === true && /Only the sound could be downloaded/.test(e.message));
  assert.equal(fs.readdirSync(base.dir).length, filesBefore, "nothing is saved when only sound arrives");
  assert.equal(path.extname(await core.makeClip({ ...base, title: "Sound only", format: "mp3" }, () => {})), ".mp3");

  // Messages: the robot check is not a login request, and a browser whose logins can't be read is named as such.
  const robot = "ERROR: [youtube] abc: Sign in to confirm you\u2019re not a bot. Use --cookies-from-browser or --cookies for the authentication.";
  assert.match(core.friendlyError(robot), /prove it isn't a robot/);
  assert.equal(core.isLoginReadError(robot), false);
  const unreadable = "Extracting cookies from chrome\nERROR: Could not copy Chrome cookie database. See https://example.invalid for more info";
  assert.equal(core.isLoginReadError(unreadable), true);
  assert.match(core.friendlyError(unreadable), /logins saved in that browser couldn't be read/);
  assert.match(core.friendlyError("ERROR: [Instagram] x: login required"), /only shown to signed-in visitors/);
  const wrapped = core.engineError(unreadable);
  assert.ok(wrapped.loginRead && wrapped.details.includes("Could not copy Chrome cookie database"), "the engine's own words are kept for the Details view");
  // A browser whose logins can't be read must not stop a download that doesn't need them.
  const tried = [];
  let told = 0;
  const viaFallback = await core.withLoginFallback(["--cookies-from-browser", "chrome"], async (extra) => {
    tried.push(extra.length);
    if (extra.length) throw core.engineError(unreadable);
    return "saved";
  }, () => told++);
  assert.deepEqual([viaFallback, tried, told], ["saved", [2, 0], 1]);
  await assert.rejects(core.withLoginFallback(["--cookies-from-browser", "chrome"], async () => { throw core.engineError(robot); }), /robot/, "other failures are not retried without logins");
  await assert.rejects(core.withLoginFallback([], async () => { throw core.engineError(unreadable); }), /couldn't be read/);

  // If ffmpeg words its report in a way this code doesn't know, a good file is still accepted.
  const odd = path.join(dir, "odd-ffmpeg.sh");
  fs.writeFileSync(odd, `#!/bin/sh\n"${ffmpeg}" "$@" 2>&1 >/dev/null | grep -v -e "time=" -e "video:" -e "nothing was encoded" 1>&2\n`, { mode: 0o755 });
  assert.equal(await core.videoSeconds(odd, h264), null, "an unreadable report means don't know");
  assert.equal(await core.hasPicture(odd, h264, 0), true);
  assert.equal(await core.hasPicture(odd, soundOnly, 0), false);

  process.env.FAKE_SRC = "FAIL";
  await assert.rejects(core.makeClip({ ...base, format: "h264" }, () => {}), /only shown to signed-in visitors/);
  await assert.rejects(core.makeClip({ ...base, ytdlp: path.join(dir, "missing"), format: "h264" }, () => {}), /engine is missing/);

  // Images: what gets fetched for each kind of link.
  const yt = images.plan("https://youtu.be/dQw4w9WgXcQ");
  assert.equal(yt.kind, "YouTube thumbnail");
  assert.ok(yt.candidates[0].endsWith("/vi/dQw4w9WgXcQ/maxresdefault.jpg") && yt.candidates.length === 3);
  assert.deepEqual(images.plan("https://www.google.com/imgres?imgurl=https%3A%2F%2Fexample.com%2Fa%2Fsunset.jpg&tbnid=x").candidates, ["https://example.com/a/sunset.jpg"]);
  assert.throws(() => images.plan("https://www.google.com/search?q=cats&udm=2"), /doesn't point at one picture/);
  assert.equal(images.plan("https://www.instagram.com/srvstudio/").kind, "Instagram picture");
  assert.equal(images.plan("https://www.youtube.com/@srvstudio").kind, "YouTube channel picture");
  assert.equal(images.plan("not a link at all"), null);
  assert.equal(images.meta('<meta content="https://a/b.jpg?x=1&amp;y=2" property="og:image">', ["og:image"]), "https://a/b.jpg?x=1&y=2");

  // A small local website: a page with a main picture, a page without one, and the picture itself.
  const png = path.join(dir, "pic.png");
  execFileSync(ffmpeg, ["-v", "error", "-f", "lavfi", "-i", "testsrc2=size=320x200", "-frames:v", "1", png]);
  const site = http.createServer((req, res) => {
    if (req.url === "/pic.png") return res.writeHead(200, { "Content-Type": "image/png" }).end(fs.readFileSync(png));
    if (req.url === "/profile") return res.writeHead(200, { "Content-Type": "text/html" }).end('<html><head><meta property="og:title" content="SRV Studio: profile"><meta property="og:image" content="/pic.png"></head></html>');
    if (req.url === "/empty") return res.writeHead(200, { "Content-Type": "text/html" }).end("<html><head></head></html>");
    res.writeHead(404).end();
  });
  await new Promise((r) => site.listen(0, "127.0.0.1", r));
  const origin = `http://127.0.0.1:${site.address().port}`;
  const imgDir = path.join(dir, "images");
  const fromPage = await images.saveImage(`${origin}/profile`, imgDir);
  assert.equal(path.basename(fromPage), "SRV Studio profile.png");
  assert.ok(fs.statSync(fromPage).size === fs.statSync(png).size);
  assert.equal(path.basename(await images.saveImage(`${origin}/pic.png`, imgDir)), "pic.png");
  await assert.rejects(images.saveImage(`${origin}/empty`, imgDir), /No picture was found/);
  await assert.rejects(images.saveImage(`${origin}/missing`, imgDir), /refused the request \(404\)/);
  site.close();

  // Converter: offered formats depend on the file; results land next to the original.
  assert.deepEqual(converter.describe("/x/clip.MOV").targets.map((t) => t.id), ["mp4", "prores", "mkv", "webm", "gif", "mp3", "wav", "m4a"]);
  assert.deepEqual(converter.describe("/x/photo.png").targets.map((t) => t.id), ["jpg", "webp"]);
  assert.deepEqual(converter.describe("/x/song.wav").targets.map((t) => t.id), ["mp3", "m4a"]);
  assert.match(converter.describe("/x/IMG_1.HEIC").unsupported, /HEIC photos/);
  const srcMov = path.join(dir, "footage.mov");
  const srcHevc = path.join(dir, "phone.mov");
  execFileSync(ffmpeg, [...gen, "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", srcMov]);
  execFileSync(ffmpeg, [...gen, "-c:v", "mpeg4", "-c:a", "pcm_s16le", srcHevc]);
  const run = (src, target) => converter.convert({ ffmpeg, src, target }, () => {});
  const outMp4 = await run(srcMov, "mp4");
  assert.equal(outMp4, path.join(dir, "footage.mp4"));
  assert.deepEqual(await core.probe(ffmpeg, outMp4).then((p) => [p.video, p.audio]), ["h264", "aac"]);
  assert.deepEqual(await core.probe(ffmpeg, await run(srcHevc, "mp4")).then((p) => [p.video, p.audio]), ["h264", "aac"], "other codecs are re-encoded");
  assert.equal((await core.probe(ffmpeg, await run(srcMov, "prores"))).video, "prores");
  assert.equal(path.basename(await run(srcMov, "prores")), "footage (3).mov", "never overwrites the original or an earlier result");
  assert.equal((await core.probe(ffmpeg, await run(srcMov, "mp3"))).audio, "mp3");
  assert.equal((await core.probe(ffmpeg, await run(srcMov, "gif"))).video, "gif");
  assert.equal((await core.probe(ffmpeg, await run(png, "jpg"))).video, "mjpeg");
  await assert.rejects(run(png, "mp4"), /can't be turned into MP4/);
  await assert.rejects(run(path.join(dir, "gone.mov"), "mp4"), /no longer there/);
  fs.writeFileSync(path.join(dir, "broken.avi"), "not a video");
  await assert.rejects(run(path.join(dir, "broken.avi"), "mp4"), /isn't a video, sound or picture|damaged/);

  // Shorts: sentence grouping, evenly spaced fallback, captions, and the whole job with a stand-in transcript.
  const said = [];
  for (let i = 0, t = 0.5; t < 170; i++) {
    for (const w of ["This", "is", "sentence", `number ${i}.`]) { said.push({ w, s: t, e: t + 0.3 }); t += 0.4; }
    t += 0.8;
  }
  const lines = shorts.toLines(said);
  assert.ok(lines.length > 50 && lines[0].text === "This is sentence number 0.");
  const spaced = shorts.spacedPicks(lines, 3, shorts.LENGTHS.short);
  assert.equal(spaced.length, 3);
  assert.ok(spaced.every((p) => p.end - p.start >= 15 && p.end - p.start <= 36), "clips respect the chosen length");
  assert.ok(spaced.every((p, i) => !i || p.start >= spaced[i - 1].end), "clips never overlap");
  const noKey = await shorts.pickClips(said, 170, { count: 3, length: "short", key: "" });
  assert.equal(noKey.usedModel, false);
  // Caption styles: every preset is complete and uses a real font; bad values fall back to safe ones.
  assert.ok(caps.PRESETS.length >= 20 && fonts.FONTS.length >= 20);
  assert.ok(caps.PRESETS.every((p) => fonts.FONTS.some((f) => f.family === p.font) && caps.normalize(p).font === p.font));
  assert.deepEqual([caps.normalize({ font: "Nope", weight: 950, color: "red", lines: 7, animation: "spin", outline: 99 })].map((n) => [n.font, n.weight, n.color, n.lines, n.animation, n.outline])[0], ["Montserrat", 900, "#FFFFFF", 1, "none", 14]);
  assert.equal(fonts.nearestWeight("Anton", 900), 400);
  const text = (id, extra = {}) => caps.buildAss({ words: said, start: 0, end: 20, title: "A {title}", style: { ...caps.PRESETS.find((p) => p.id === id), ...extra }, fontName: "Test Font", italic: false, layout: "fill" });
  const signal = text("signal");
  assert.ok(signal.includes("Title,,0,0,0,,A title") && signal.includes("\\c&H1F5AFF&") && signal.includes("Style: Cap,Test Font,82,"));
  assert.ok(!caps.buildAss({ words: said, start: 0, end: 20, title: "", style: null, fontName: "X", italic: false, layout: "fill" }).includes("Dialogue"), "no style means no captions");
  // One line versus two: the two-line style joins lines with a break and needs fewer chunks.
  const one = caps.chunk(said.slice(0, 40), caps.normalize({ lines: 1 }));
  const two = caps.chunk(said.slice(0, 40), caps.normalize({ lines: 2 }));
  assert.ok(one.every((c) => c.length === 1) && two.some((c) => c.length === 2) && two.length < one.length);
  assert.ok(text("clean", { size: "l" }).includes("\\N"), "a long phrase wraps onto a second line");
  // Gradient: each event is drawn as ten clipped colour bands.
  const plain = text("signal", { mode: "none", animation: "none" }).split("Dialogue: 0").length - 1;
  const banded = text("signal", { mode: "none", animation: "none", gradient: "#0000FF" });
  assert.equal(banded.split("Dialogue: 0").length - 1, plain * 10);
  assert.ok(/\\clip\(0,0,1080,\d+\)/.test(banded) && /\\clip\(0,\d+,1080,1920\)/.test(banded), "outer bands reach the screen edges");
  // Animations and spoken-word modes leave their marks.
  assert.ok(text("signal", { animation: "pop" }).includes("\\t(0,120,\\fscx100\\fscy100)"));
  assert.ok(text("signal", { animation: "slide" }).includes("\\move(540,"));
  assert.ok(text("signal", { animation: "fade" }).includes("\\fad(150,"));
  assert.ok(text("signal", { animation: "bounce" }).includes("\\fscx116"));
  assert.ok(text("signal", { animation: "reveal" }).includes("\\alpha&HFF&"));
  assert.ok(text("karaoke").includes("\\alpha&H88&"));
  assert.ok(text("punch").includes("SENTENCE"), "upper-case presets capitalise the words");
  assert.ok(/Style: Cap,Test Font,\d+,[^\n]*,3,18,0,2,/.test(text("bar")), "bar style draws a solid box");
  assert.ok(text("signal", { position: "top" }).includes("\\an8\\pos(540,330)"));
  assert.ok(caps.buildAss({ words: said, start: 0, end: 20, title: "", style: caps.PRESETS[0], fontName: "X", italic: false, layout: "split" }).includes("\\an5\\pos(540,960)"), "split screen puts captions on the seam");
  // Reads the name stored inside a font file. Uses a font this computer already has, where there is one.
  const interFile = "/usr/share/fonts/opentype/inter/Inter-ExtraBold.otf";
  if (fs.existsSync(interFile)) assert.equal(fonts.readFamilyName(interFile), "Inter ExtraBold");
  const systemFont = shorts.captionFont();
  if (systemFont.file) assert.ok(fonts.readFamilyName(systemFont.file).length > 2);

  // Reframing: plans for a face that moves, two faces, a small corner camera, and no face.
  const face = (x, y = 0.4, size = 0.3) => [{ x, y, size, score: 50 }];
  const moving = Array.from({ length: 40 }, (_, i) => ({ t: i / 4, faces: face(i < 20 ? 0.25 : 0.75) }));
  const follow = reframe.planFollow(moving, 1280, 720);
  assert.equal(follow.moves, 1);
  assert.ok(follow.filter.startsWith("crop=406:720:x='117+640*clip((t-") && follow.startX === 117);
  assert.equal(reframe.planFollow(moving.map((s) => ({ ...s, faces: face(0.5 + (s.t % 1) * 0.02) })), 1280, 720).moves, 0, "small movements don't move the frame");
  assert.equal(reframe.planFollow(moving.map((s) => ({ ...s, faces: [] })), 1280, 720), null);
  const pair = moving.map((s) => ({ t: s.t, faces: [...face(0.22), ...face(0.78)] }));
  const split = reframe.planSplit(pair, 1280, 720);
  assert.ok(/^crop=\d+:\d+:\d+:\d+$/.test(split.top) && Number(split.top.split(":")[2]) < Number(split.bottom.split(":")[2]), "left speaker on top, right speaker below");
  assert.equal(reframe.planSplit(moving.slice(0, 20), 1280, 720), null, "one person is not a split screen");
  // Active speaker: two people, the left one talking first, then the right one.
  const talking = Array.from({ length: 72 }, (_, i) => ({ t: i / 6, faces: [{ x: 0.22, y: 0.4, size: 0.3, score: 50, motion: i < 36 ? 20 : 0 }, { x: 0.78, y: 0.4, size: 0.3, score: 50, motion: i < 36 ? 0 : 20 }] }));
  const speaker = reframe.planSpeaker(talking, 1280, 720);
  assert.deepEqual([speaker.people, speaker.moves, speaker.startX], [2, 1, 79]);
  assert.ok(Math.abs(speaker.cuts[0] - 6) < 1, `the cut lands close to the change of speaker, got ${speaker.cuts[0]}`);
  assert.ok(speaker.filter.includes("/0.1\\,0\\,1)"), "a change of speaker is a quick cut, not a slow pan");
  assert.equal(reframe.planSpeaker(talking.map((s) => ({ ...s, faces: s.faces.map((f) => ({ ...f, motion: 0 })) })), 1280, 720).moves, 0, "nobody talking means the frame stays put");
  assert.equal(reframe.planSpeaker(moving, 1280, 720), null, "one person is handled by following them instead");

  const cam = reframe.planGameplay(moving.map((s) => ({ t: s.t, faces: face(0.1, 0.8, 0.07) })), 1280, 720);
  assert.ok(cam.bottom === "crop=608:720:336:0" && Number(cam.top.split(":")[2]) < 200);
  assert.equal(reframe.planGameplay(moving.map((s) => ({ ...s, faces: [] })), 1280, 720), null);

  const episode = path.join(dir, "episode.mp4");
  execFileSync(ffmpeg, ["-v", "error", "-f", "lavfi", "-i", "testsrc2=size=640x360:rate=30", "-f", "lavfi", "-i", "sine", "-t", "170", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", episode]);
  const shortsDir = path.join(dir, "shorts");
  const job = { ffmpeg, file: episode, title: "Ep 4: pilot", dir: shortsDir, count: 3, length: "short", layout: "fit", style: caps.PRESETS[0], keys: { deepgram: "k" } };
  const folder = await shorts.makeShorts(job, () => {}, {}, { transcribe: async () => said });
  assert.equal(path.basename(folder), "Ep 4 pilot shorts");
  assert.deepEqual(fs.readdirSync(folder).sort(), ["01 Clip 1.mp4", "02 Clip 2.mp4", "03 Clip 3.mp4", "captions.txt", "transcript.txt"], "only the results are left in the folder");
  assert.match(fs.readFileSync(path.join(folder, "captions.txt"), "utf8"), /taken at even intervals because no clip-picking key/);
  // Titles and captions from the picking step are used for file names and captions.txt.
  const picked = await shorts.makeShorts(job, () => {}, {}, {
    transcribe: async () => said,
    pickClips: async () => ({ usedModel: true, picks: [{ start: 10, end: 28, title: "Why cuts matter: part 1", caption: "A short caption." }] }),
  });
  assert.deepEqual(fs.readdirSync(picked).filter((f) => f.endsWith(".mp4")), ["01 Why cuts matter part 1.mp4"]);
  assert.match(fs.readFileSync(path.join(picked, "captions.txt"), "utf8"), /A short caption\./);
  // A face-based format on a recording with no faces still produces clips, and says what it did.
  const noFace = await shorts.makeShorts({ ...job, layout: "speaker", count: 1, dataDir: path.join(dir, "appdata") }, () => {}, {}, { transcribe: async () => said });
  assert.match(fs.readFileSync(path.join(noFace, "captions.txt"), "utf8"), /No face could be found for the Follow speaker format/);
  assert.deepEqual(fs.readdirSync(noFace).filter((f) => f.startsWith("_") || f === "models"), [], "working files are cleaned up");
  assert.equal(await reframe.ensureModel(), reframe.MODEL_FILE, "the face-finding model ships inside the app and matches its fingerprint");
  fs.rmSync(noFace, { recursive: true, force: true });
  await assert.rejects(shorts.makeShorts({ ...job, keys: {} }, () => {}), /transcription key/);
  await assert.rejects(shorts.makeShorts({ ...job, file: h264 }, () => {}, {}, { transcribe: async () => said }), /under a minute/);
  assert.equal(fs.readdirSync(shortsDir).length, 2, "failed runs leave no folder behind");

  // Trimming asks the site for one section, and a site can answer that with an empty picture, with sound
  // only, or with an error, while whole-video downloads still work. The trim must then be cut locally.
  const whole10 = path.join(dir, "whole10.mkv");
  const emptyPicture = path.join(dir, "empty-picture.mkv");
  execFileSync(ffmpeg, ["-v", "error", "-f", "lavfi", "-i", "testsrc2=size=640x360:rate=30", "-f", "lavfi", "-i", "sine", "-t", "10", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", whole10]);
  execFileSync(ffmpeg, ["-v", "error", "-f", "lavfi", "-i", "testsrc2=size=640x360:rate=30", "-f", "lavfi", "-i", "sine", "-t", "3", "-vf", "trim=start=50", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", emptyPicture]);
  assert.deepEqual([(await core.probe(ffmpeg, emptyPicture)).video, await core.videoSeconds(ffmpeg, emptyPicture), await core.hasPicture(ffmpeg, emptyPicture, 3)], ["h264", 0, false], "a picture track with nothing in it is not a picture");
  assert.ok(Math.abs((await core.videoSeconds(ffmpeg, whole10)) - 10) < 0.3 && (await core.hasPicture(ffmpeg, whole10, 0)));
  assert.deepEqual([await core.videoSeconds(ffmpeg, soundOnly), await core.hasPicture(ffmpeg, soundOnly, 0)], [0, false]);
  process.env.FAKE_SRC = whole10;
  const trimDir = path.join(dir, "trims");
  for (const [bad, label] of [[emptyPicture, "empty picture"], [soundOnly, "sound only"], ["FAIL", "an error"]]) {
    process.env.FAKE_SECTION_SRC = bad;
    const seen = [];
    const said = [];
    const t = await core.makeClip({ ...base, dir: trimDir, title: `Trim ${label}`, start: 5, end: 8, format: "h264" }, (p) => { seen.push(p.stage); if (p.note) said.push(p.note); });
    const ti = await core.probe(ffmpeg, t);
    assert.equal(ti.video, "h264", `a section answered with ${label} still gives a real video`);
    assert.ok(Math.abs(ti.duration - 3) < 0.3 && Math.abs((await core.videoSeconds(ffmpeg, t)) - 3) < 0.3, `the cut is 3 seconds of picture, as asked (${label})`);
    assert.ok(seen.includes("Downloading the whole video") && seen.includes("Cutting the section") && /whole video was downloaded/.test(said.join(" ")));
  }
  // Fast cut kept in the site's own format, MP3 and vertical all go through the same rescue.
  process.env.FAKE_SECTION_SRC = emptyPicture;
  const fastCut = await core.makeClip({ ...base, dir: trimDir, title: "Fast", start: 4, end: 8, exact: false, format: "original" }, () => {});
  assert.ok(path.extname(fastCut) === ".mkv" && (await core.hasPicture(ffmpeg, fastCut, 3)));
  const fastInfo = await core.probe(ffmpeg, fastCut);
  assert.ok(fastInfo.duration >= 3.5 && fastInfo.duration <= 9, `a fast cut is about the length asked for, got ${fastInfo.duration}`);
  process.env.FAKE_SECTION_SRC = "FAIL";
  const mp3Cut = await core.makeClip({ ...base, dir: trimDir, title: "Sound", start: 5, end: 8, format: "mp3" }, () => {});
  assert.ok(Math.abs((await core.probe(ffmpeg, mp3Cut)).duration - 3) < 0.3);
  process.env.FAKE_SECTION_SRC = emptyPicture;
  const tallCut = await core.makeClip({ ...base, dir: trimDir, title: "Tall", start: 5, end: 8, format: "h264", vertical: "fill" }, () => {});
  assert.deepEqual([(await core.probe(ffmpeg, tallCut)).width, (await core.probe(ffmpeg, tallCut)).height], [1080, 1920]);
  assert.deepEqual(fs.readdirSync(trimDir).filter((f) => f.includes(".download") || f.includes(".whole")), [], "no working files are left behind");
  // When even the whole video has no picture, nothing is saved and the engine-update retry takes over.
  process.env.FAKE_SRC = soundOnly;
  const kept = fs.readdirSync(trimDir).length;
  await assert.rejects(core.makeClip({ ...base, dir: trimDir, title: "Hopeless", start: 5, end: 8, format: "h264" }, () => {}), (e) => e.soundOnly === true);
  assert.equal(fs.readdirSync(trimDir).length, kept);
  delete process.env.FAKE_SECTION_SRC;

  // Vertical trims: 1080x1920 whatever the source, falling back to a centre crop when no face is found.
  const tall = path.join(dir, "tall.mp4");
  const r1 = await vertical.reframeFile({ ffmpeg, src: h264, out: tall, mode: "speaker" }, () => {});
  assert.deepEqual([r1.used, (await core.probe(ffmpeg, tall)).width, (await core.probe(ffmpeg, tall)).height], ["fill", 1080, 1920]);
  assert.match(r1.note, /No face was found/);
  assert.equal((await vertical.reframeFile({ ffmpeg, src: h264, out: tall, mode: "fill" }, () => {})).note, "");
  await assert.rejects(vertical.reframeFile({ ffmpeg, src: soundOnly, out: tall, mode: "speaker" }, () => {}), /no picture to reframe/);
  // …and through the download path: a trimmed, vertical file with its own name, plus a note about the fallback.
  process.env.FAKE_SRC = h264;
  const notes = [];
  const vfile = await core.makeClip({ ...base, start: 5, end: 8, format: "h264", vertical: "split" }, (p) => p.note && notes.push(p.note));
  assert.equal(path.basename(vfile), "Test clip [00.00.05-00.00.08] 1080p vertical.mp4");
  assert.deepEqual([(await core.probe(ffmpeg, vfile)).width, (await core.probe(ffmpeg, vfile)).height, notes.length], [1080, 1920, 1]);
  assert.equal(path.extname(await core.makeClip({ ...base, start: 5, end: 8, format: "mp3", vertical: "speaker" }, () => {})), ".mp3", "MP3 ignores the shape setting");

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
