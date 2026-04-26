const crypto = require("node:crypto");

const jobs = new Map();
const listeners = new Map();

function createJob(details) {
  const job = {
    id: crypto.randomUUID(),
    status: "queued",
    createdAt: new Date().toISOString(),
    percent: 0,
    speed: "",
    eta: 0,
    message: "Queued",
    errorMessage: "",
    ...details,
  };

  jobs.set(job.id, job);
  return job;
}

function getJob(jobId) {
  return jobs.get(jobId);
}

function updateJob(jobId, partial) {
  const current = jobs.get(jobId);
  if (!current) {
    return null;
  }

  const next = { ...current, ...partial };
  jobs.set(jobId, next);
  emit(jobId, next);
  return next;
}

function subscribe(jobId, listener) {
  const bucket = listeners.get(jobId) ?? new Set();
  bucket.add(listener);
  listeners.set(jobId, bucket);
  return () => {
    const current = listeners.get(jobId);
    current?.delete(listener);
  };
}

function emit(jobId, job) {
  for (const listener of listeners.get(jobId) ?? []) {
    listener(job);
  }
}

module.exports = {
  createJob,
  getJob,
  subscribe,
  updateJob,
};
