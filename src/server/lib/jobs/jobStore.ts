import { EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";
import type { JobStage, JobStatus } from "../../../shared/types.js";

export class UnknownJobError extends Error {}

interface JobRecord extends JobStatus {
  outputPath?: string;
  sessionId?: string;
}

const TERMINAL_STAGES = new Set<JobStage>(["done", "error"]);

/**
 * In-memory job registry with pub/sub for SSE progress streaming. Jobs live
 * for the process lifetime (acceptable for a local single-user tool); each
 * job's render artifacts live under its own work/jobs/<id> folder.
 */
export class JobStore {
  private jobs = new Map<string, JobRecord>();
  private emitter = new EventEmitter();

  /** sessionId is recorded so a cleanup sweep can tell which sessions are still in use by a render. */
  createJob(sessionId?: string): string {
    const id = randomUUID();
    this.jobs.set(id, { id, stage: "queued", progress: 0, message: "Queued", sessionId });
    return id;
  }

  get(id: string): JobStatus {
    const job = this.jobs.get(id);
    if (!job) throw new UnknownJobError(`Unknown job: ${id}`);
    const { outputPath: _outputPath, sessionId: _sessionId, ...status } = job;
    return status;
  }

  getOutputPath(id: string): string | undefined {
    return this.jobs.get(id)?.outputPath;
  }

  update(id: string, patch: Partial<JobRecord> & { stage?: JobStage }): void {
    const job = this.jobs.get(id);
    if (!job) throw new UnknownJobError(`Unknown job: ${id}`);
    Object.assign(job, patch);
    this.emitter.emit(id, this.get(id));
  }

  subscribe(id: string, listener: (status: JobStatus) => void): () => void {
    this.emitter.on(id, listener);
    return () => this.emitter.off(id, listener);
  }

  /** Job ids not yet in a terminal (done/error) stage — a cleanup sweep must never delete these. */
  listActiveJobIds(): string[] {
    return [...this.jobs.values()].filter((j) => !TERMINAL_STAGES.has(j.stage)).map((j) => j.id);
  }

  /** Session ids currently backing an in-progress render — a cleanup sweep must never delete these either. */
  listActiveSessionIds(): string[] {
    return [...this.jobs.values()]
      .filter((j) => !TERMINAL_STAGES.has(j.stage) && j.sessionId)
      .map((j) => j.sessionId!);
  }
}
