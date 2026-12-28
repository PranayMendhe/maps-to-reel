import { describe, it, expect, afterEach } from "vitest";
import { mkdtemp, rm, mkdir, stat, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { expireOldEntries } from "../src/server/lib/cleanup/expireOldEntries.js";
import { JobStore } from "../src/server/lib/jobs/jobStore.js";

const HOUR = 60 * 60 * 1000;

async function makeDirAgedBy(dir: string, ageMs: number): Promise<void> {
  await mkdir(dir, { recursive: true });
  const old = new Date(Date.now() - ageMs);
  await utimes(dir, old, old);
}

describe("expireOldEntries", () => {
  let sessionsDir: string;
  let jobsDir: string;

  afterEach(async () => {
    if (sessionsDir) await rm(path.dirname(sessionsDir), { recursive: true, force: true });
  });

  it("removes idle sessions/jobs older than maxAgeMs", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "expire-test-"));
    sessionsDir = path.join(root, "sessions");
    jobsDir = path.join(root, "jobs");

    const oldSession = path.join(sessionsDir, "old-session");
    const oldJob = path.join(jobsDir, "old-job");
    await makeDirAgedBy(oldSession, 10 * HOUR);
    await makeDirAgedBy(oldJob, 10 * HOUR);

    const jobStore = new JobStore();
    const result = await expireOldEntries({ sessionsDir, jobsDir, jobStore, maxAgeMs: 6 * HOUR });

    expect(result.removedSessionIds).toEqual(["old-session"]);
    expect(result.removedJobIds).toEqual(["old-job"]);
    await expect(stat(oldSession)).rejects.toThrow();
    await expect(stat(oldJob)).rejects.toThrow();
  });

  it("keeps sessions/jobs younger than maxAgeMs", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "expire-test-"));
    sessionsDir = path.join(root, "sessions");
    jobsDir = path.join(root, "jobs");

    const freshSession = path.join(sessionsDir, "fresh-session");
    const freshJob = path.join(jobsDir, "fresh-job");
    await makeDirAgedBy(freshSession, 1 * HOUR);
    await makeDirAgedBy(freshJob, 1 * HOUR);

    const jobStore = new JobStore();
    const result = await expireOldEntries({ sessionsDir, jobsDir, jobStore, maxAgeMs: 6 * HOUR });

    expect(result.removedSessionIds).toEqual([]);
    expect(result.removedJobIds).toEqual([]);
    await expect(stat(freshSession)).resolves.toBeTruthy();
    await expect(stat(freshJob)).resolves.toBeTruthy();
  });

  it("never removes a job or session referenced by an in-progress (non-terminal) job, however old", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "expire-test-"));
    sessionsDir = path.join(root, "sessions");
    jobsDir = path.join(root, "jobs");

    const jobStore = new JobStore();
    const activeJobId = jobStore.createJob("active-session");
    jobStore.update(activeJobId, { stage: "rendering", progress: 0.4 });

    const activeJobDir = path.join(jobsDir, activeJobId);
    const activeSessionDir = path.join(sessionsDir, "active-session");
    await makeDirAgedBy(activeJobDir, 100 * HOUR);
    await makeDirAgedBy(activeSessionDir, 100 * HOUR);

    const result = await expireOldEntries({ sessionsDir, jobsDir, jobStore, maxAgeMs: 6 * HOUR });

    expect(result.removedJobIds).not.toContain(activeJobId);
    expect(result.removedSessionIds).not.toContain("active-session");
    await expect(stat(activeJobDir)).resolves.toBeTruthy();
    await expect(stat(activeSessionDir)).resolves.toBeTruthy();
  });

  it("DOES remove an old job/session once its job reaches a terminal stage", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "expire-test-"));
    sessionsDir = path.join(root, "sessions");
    jobsDir = path.join(root, "jobs");

    const jobStore = new JobStore();
    const jobId = jobStore.createJob("done-session");
    jobStore.update(jobId, { stage: "done", progress: 1 });

    const jobDir = path.join(jobsDir, jobId);
    const sessionDir = path.join(sessionsDir, "done-session");
    await makeDirAgedBy(jobDir, 100 * HOUR);
    await makeDirAgedBy(sessionDir, 100 * HOUR);

    const result = await expireOldEntries({ sessionsDir, jobsDir, jobStore, maxAgeMs: 6 * HOUR });

    expect(result.removedJobIds).toContain(jobId);
    expect(result.removedSessionIds).toContain("done-session");
  });

  it("is a no-op (not a crash) when the sessions/jobs directories don't exist yet", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "expire-test-"));
    sessionsDir = path.join(root, "sessions");
    jobsDir = path.join(root, "jobs");
    const jobStore = new JobStore();

    const result = await expireOldEntries({ sessionsDir, jobsDir, jobStore, maxAgeMs: 6 * HOUR });
    expect(result).toEqual({ removedSessionIds: [], removedJobIds: [] });
  });
});
