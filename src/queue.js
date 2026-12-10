// The download list: runs several jobs at once, remembers finished ones between launches.
const fs = require("node:fs");
const crypto = require("node:crypto");

const KEEP = 200;

/**
 * runJob(job, onProgress, handle) -> Promise<file path>; may fill in job.title.
 * onChange(jobs) is called whenever anything changes; onDone(job) once per finished download.
 */
function createQueue({ runJob, getLimit, onChange, onDone, historyFile }) {
  let jobs = [];
  const handles = new Map();

  try {
    jobs = JSON.parse(fs.readFileSync(historyFile, "utf8")).filter((j) => j && j.status === "done");
  } catch {}

  const publicList = () => jobs.map((j) => ({ ...j }));
  const changed = () => onChange(publicList());
  const saveHistory = () => {
    try {
      fs.writeFileSync(historyFile, JSON.stringify(jobs.filter((j) => j.status === "done").slice(0, KEEP)));
    } catch {}
  };
  const running = () => jobs.filter((j) => j.status === "running").length;

  function pump() {
    while (running() < Math.max(1, getLimit())) {
      // Oldest queued job first; the list itself is newest-first.
      const next = [...jobs].reverse().find((j) => j.status === "queued");
      if (!next) break;
      start(next);
    }
  }

  function start(job) {
    const handle = {};
    handles.set(job.id, handle);
    Object.assign(job, { status: "running", stage: "Starting", fraction: 0, error: null });
    runJob(job, (p) => {
      if (job.status !== "running") return;
      Object.assign(job, { stage: p.stage, fraction: p.fraction });
      if (p.note) job.note = p.note;
      changed();
    }, handle)
      .then((file) => {
        Object.assign(job, { status: "done", file, fraction: 1, stage: "", finishedAt: Date.now() });
        saveHistory();
        onDone(job);
      })
      .catch((e) => {
        if (e.cancelled || handle.cancelled) Object.assign(job, { status: "cancelled", stage: "", error: null });
        else Object.assign(job, { status: "failed", stage: "", error: e.message || "Something went wrong.", details: e.details || "" });
        job.finishedAt = Date.now();
      })
      .finally(() => {
        handles.delete(job.id);
        changed();
        pump();
      });
  }

  return {
    list: publicList,
    add(spec) {
      jobs.unshift({
        id: crypto.randomBytes(8).toString("hex"), status: "queued", stage: "Waiting", fraction: 0, file: null, error: null,
        createdAt: Date.now(), finishedAt: null, ...spec,
      });
      changed();
      pump();
    },
    cancel(id, cancelHandle) {
      const job = jobs.find((j) => j.id === id);
      if (!job) return;
      if (job.status === "queued") Object.assign(job, { status: "cancelled", stage: "", finishedAt: Date.now() });
      else if (job.status === "running" && handles.has(id)) cancelHandle(handles.get(id));
      changed();
    },
    cancelAll(cancelHandle) {
      for (const j of jobs) if (j.status === "queued") j.status = "cancelled";
      for (const h of handles.values()) cancelHandle(h);
    },
    retry(id) {
      const job = jobs.find((j) => j.id === id);
      if (!job || (job.status !== "failed" && job.status !== "cancelled")) return;
      Object.assign(job, { status: "queued", stage: "Waiting", fraction: 0, error: null, finishedAt: null });
      changed();
      pump();
    },
    remove(id) {
      jobs = jobs.filter((j) => j.id !== id || j.status === "running" || j.status === "queued");
      saveHistory();
      changed();
    },
    clearFinished() {
      jobs = jobs.filter((j) => j.status === "running" || j.status === "queued");
      saveHistory();
      changed();
    },
    pump,
  };
}

module.exports = { createQueue };
