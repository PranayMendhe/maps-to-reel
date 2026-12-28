import { Router } from "express";
import { createReadStream } from "node:fs";
import { mkdir, stat } from "node:fs/promises";
import path from "node:path";
import type { AppDeps } from "../app.js";
import { JOBS_DIR } from "../config.js";
import { runRenderJob } from "../lib/render/renderJob.js";
import { parseRangeHeader, UnsatisfiableRangeError } from "../lib/http/rangeFile.js";
import { validateRenderRequest } from "../lib/validation/renderRequest.js";

export function createRenderRouter(deps: AppDeps): Router {
  const router = Router();

  router.post("/", async (req, res) => {
    const validated = validateRenderRequest(req.body);
    if (!validated.ok) {
      res.status(400).json({ error: validated.error });
      return;
    }
    const request = validated.value;

    try {
      await deps.sessionStore.assertSessionExists(request.sessionId);
    } catch (e) {
      res.status(400).json({ error: (e as Error).message });
      return;
    }

    let photoPaths: string[];
    try {
      photoPaths = request.photoIds.map((id) => deps.sessionStore.photoPath(request.sessionId, id));
      for (const p of photoPaths) await stat(p);
    } catch {
      res.status(400).json({ error: "One or more photoIds are invalid or missing" });
      return;
    }

    let audioFilePath: string | undefined;
    if (request.audioMode === "upload") {
      if (!request.audioId) {
        res.status(400).json({ error: "audioMode is 'upload' but no audioId was provided" });
        return;
      }
      try {
        audioFilePath = deps.sessionStore.audioPath(request.sessionId, request.audioId);
        await stat(audioFilePath);
      } catch {
        res.status(400).json({ error: "audioId is invalid or missing" });
        return;
      }
    }

    const jobId = deps.jobStore.createJob(request.sessionId);
    const jobDir = path.join(deps.jobsDir ?? JOBS_DIR, jobId);
    await mkdir(jobDir, { recursive: true });

    // Fire-and-forget: the client tracks progress via SSE, not this response.
    runRenderJob(
      {
        jobDir,
        photoPaths,
        format: request.format,
        secondsPerPhoto: request.secondsPerPhoto,
        transition: request.transition,
        overlay: request.overlay,
        audioMode: request.audioMode,
        audioFilePath,
        ttsScript: request.ttsScript,
      },
      {
        onProgress: (stage, progress, message) => {
          deps.jobStore.update(jobId, { stage, progress, message });
        },
      },
    )
      .then((result) => {
        deps.jobStore.update(jobId, {
          stage: "done",
          progress: 1,
          message: result.warnings.length ? result.warnings.join(" ") : "Done",
          outputPath: result.outputPath,
          downloadUrl: `/api/render/${jobId}/file`,
        });
      })
      .catch((e: Error) => {
        deps.jobStore.update(jobId, { stage: "error", error: e.message, message: "Render failed" });
      });

    res.json({ jobId });
  });

  router.get("/:jobId/events", (req, res) => {
    const { jobId } = req.params;
    let current;
    try {
      current = deps.jobStore.get(jobId);
    } catch {
      res.status(404).json({ error: "Unknown job" });
      return;
    }

    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();

    const send = (status: typeof current) => res.write(`data: ${JSON.stringify(status)}\n\n`);
    send(current);

    if (current.stage === "done" || current.stage === "error") {
      res.end();
      return;
    }

    const unsubscribe = deps.jobStore.subscribe(jobId, (status) => {
      send(status);
      if (status.stage === "done" || status.stage === "error") {
        unsubscribe();
        res.end();
      }
    });

    req.on("close", unsubscribe);
  });

  router.get("/:jobId/file", async (req, res) => {
    const { jobId } = req.params;
    let status;
    try {
      status = deps.jobStore.get(jobId);
    } catch {
      res.status(404).json({ error: "Unknown job" });
      return;
    }
    if (status.stage !== "done") {
      res.status(409).json({ error: "Render is not finished yet" });
      return;
    }
    const outputPath = deps.jobStore.getOutputPath(jobId);
    if (!outputPath) {
      res.status(404).json({ error: "Output file not found" });
      return;
    }

    let size: number;
    try {
      size = (await stat(outputPath)).size;
    } catch {
      res.status(404).json({ error: "Output file not found" });
      return;
    }

    res.setHeader("Content-Type", "video/mp4");
    res.setHeader("Accept-Ranges", "bytes");
    res.setHeader("Content-Disposition", `inline; filename="maps-to-reel-${jobId}.mp4"`);

    let range;
    try {
      range = parseRangeHeader(req.headers.range, size);
    } catch (e) {
      if (e instanceof UnsatisfiableRangeError) {
        res.status(416).setHeader("Content-Range", `bytes */${size}`).end();
        return;
      }
      throw e;
    }

    if (!range) {
      res.setHeader("Content-Length", String(size));
      createReadStream(outputPath).pipe(res);
      return;
    }

    res.status(206);
    res.setHeader("Content-Range", `bytes ${range.start}-${range.end}/${size}`);
    res.setHeader("Content-Length", String(range.end - range.start + 1));
    createReadStream(outputPath, { start: range.start, end: range.end }).pipe(res);
  });

  return router;
}
