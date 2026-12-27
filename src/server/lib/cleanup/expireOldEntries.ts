import { readdir, stat, rm } from "node:fs/promises";
import path from "node:path";
import type { JobStore } from "../jobs/jobStore.js";

export interface ExpireOldEntriesOptions {
  sessionsDir: string;
  jobsDir: string;
  jobStore: JobStore;
  maxAgeMs: number;
  /** Injectable for tests; defaults to the real clock. */
  now?: () => number;
}

export interface ExpireOldEntriesResult {
  removedSessionIds: string[];
  removedJobIds: string[];
}

async function listChildIds(dir: string): Promise<string[]> {
  try {
    return await readdir(dir);
  } catch {
    return [];
  }
}

async function isOlderThan(dir: string, maxAgeMs: number, now: number): Promise<boolean> {
  try {
    const s = await stat(dir);
    return now - s.mtimeMs > maxAgeMs;
  } catch {
    // Already gone, or unreadable — nothing to remove.
    return false;
  }
}

/**
 * Deletes session/job directories that are both (a) not referenced by any
 * currently in-progress render job, and (b) older than maxAgeMs since their
 * last modification. A directory's mtime updates on every write inside it
 * (uploads, downloaded photos, ffmpeg output), so "old" here really means
 * "idle", not just "created a while ago".
 *
 * Safe to call repeatedly (e.g. on an interval) — it only ever deletes,
 * never touches in-progress work, and silently no-ops on missing/raced-away
 * directories.
 */
export async function expireOldEntries(opts: ExpireOldEntriesOptions): Promise<ExpireOldEntriesResult> {
  const now = (opts.now ?? Date.now)();
  const activeJobIds = new Set(opts.jobStore.listActiveJobIds());
  const activeSessionIds = new Set(opts.jobStore.listActiveSessionIds());

  const removedJobIds: string[] = [];
  for (const id of await listChildIds(opts.jobsDir)) {
    if (activeJobIds.has(id)) continue;
    const dir = path.join(opts.jobsDir, id);
    if (await isOlderThan(dir, opts.maxAgeMs, now)) {
      await rm(dir, { recursive: true, force: true }).catch(() => {});
      removedJobIds.push(id);
    }
  }

  const removedSessionIds: string[] = [];
  for (const id of await listChildIds(opts.sessionsDir)) {
    if (activeSessionIds.has(id)) continue;
    const dir = path.join(opts.sessionsDir, id);
    if (await isOlderThan(dir, opts.maxAgeMs, now)) {
      await rm(dir, { recursive: true, force: true }).catch(() => {});
      removedSessionIds.push(id);
    }
  }

  return { removedSessionIds, removedJobIds };
}
