import { describe, it, expect, vi } from "vitest";
import { JobStore, UnknownJobError } from "../src/server/lib/jobs/jobStore.js";

describe("JobStore", () => {
  it("creates a job in the queued stage at 0 progress", () => {
    const store = new JobStore();
    const id = store.createJob();
    const status = store.get(id);
    expect(status.stage).toBe("queued");
    expect(status.progress).toBe(0);
    expect(status.id).toBe(id);
  });

  it("applies partial updates and preserves untouched fields", () => {
    const store = new JobStore();
    const id = store.createJob();
    store.update(id, { stage: "rendering", progress: 0.5, message: "Rendering..." });
    const status = store.get(id);
    expect(status.stage).toBe("rendering");
    expect(status.progress).toBe(0.5);
    expect(status.message).toBe("Rendering...");
  });

  it("notifies subscribers on every update", () => {
    const store = new JobStore();
    const id = store.createJob();
    const listener = vi.fn();
    const unsubscribe = store.subscribe(id, listener);

    store.update(id, { stage: "preparing", progress: 0.1 });
    store.update(id, { stage: "rendering", progress: 0.4 });

    expect(listener).toHaveBeenCalledTimes(2);
    expect(listener.mock.calls[1]![0].stage).toBe("rendering");

    unsubscribe();
    store.update(id, { stage: "done", progress: 1 });
    expect(listener).toHaveBeenCalledTimes(2); // no further calls after unsubscribe
  });

  it("throws UnknownJobError for a nonexistent job id", () => {
    const store = new JobStore();
    expect(() => store.get("does-not-exist")).toThrow(UnknownJobError);
    expect(() => store.update("does-not-exist", { progress: 1 })).toThrow(UnknownJobError);
  });

  it("does not leak the internal outputPath field through get()", () => {
    const store = new JobStore();
    const id = store.createJob();
    store.update(id, { outputPath: "/secret/path/out.mp4" });
    const status = store.get(id) as any;
    expect(status.outputPath).toBeUndefined();
    expect(store.getOutputPath(id)).toBe("/secret/path/out.mp4");
  });

  it("does not leak the internal sessionId field through get()", () => {
    const store = new JobStore();
    const id = store.createJob("sess-123");
    const status = store.get(id) as any;
    expect(status.sessionId).toBeUndefined();
  });

  it("lists non-terminal jobs/sessions as active, excluding done/error ones", () => {
    const store = new JobStore();
    const activeId = store.createJob("sess-active");
    store.update(activeId, { stage: "rendering" });

    const doneId = store.createJob("sess-done");
    store.update(doneId, { stage: "done" });

    const errorId = store.createJob("sess-error");
    store.update(errorId, { stage: "error" });

    expect(store.listActiveJobIds()).toEqual([activeId]);
    expect(store.listActiveSessionIds()).toEqual(["sess-active"]);
  });

  it("omits jobs with no sessionId from listActiveSessionIds", () => {
    const store = new JobStore();
    const id = store.createJob();
    store.update(id, { stage: "rendering" });
    expect(store.listActiveJobIds()).toEqual([id]);
    expect(store.listActiveSessionIds()).toEqual([]);
  });
});
