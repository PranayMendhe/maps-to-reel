import express, { type Express } from "express";
import path from "node:path";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { CLIENT_DIR, HOST, PORT } from "./config.js";
import { SessionStore, InvalidSessionError } from "./lib/sessions/sessionStore.js";
import { JobStore } from "./lib/jobs/jobStore.js";
import { createPlaceRouter } from "./routes/place.js";
import { createPhotosRouter } from "./routes/photos.js";
import { createRenderRouter } from "./routes/render.js";

export interface AppDeps {
  sessionStore: SessionStore;
  jobStore: JobStore;
  /** Overrides for embedding (e.g. the public startServer/createApp library API); default to the env-derived singletons. */
  host?: string;
  port?: number;
  clientDir?: string;
  jobsDir?: string;
}

/** Rejects cross-origin state-changing requests; this is a local-only tool with no auth. */
function originGuard(allowedOrigins: Set<string>) {
  return (req: express.Request, res: express.Response, next: express.NextFunction): void => {
    const origin = req.headers.origin;
    if (origin && !allowedOrigins.has(origin)) {
      res.status(403).json({ error: "Cross-origin requests are not allowed" });
      return;
    }
    next();
  };
}

function extensionToContentType(ext: string): string {
  switch (ext.toLowerCase()) {
    case ".jpg":
    case ".jpeg":
      return "image/jpeg";
    case ".png":
      return "image/png";
    case ".webp":
      return "image/webp";
    default:
      return "application/octet-stream";
  }
}

export function createApp(deps: AppDeps): Express {
  const host = deps.host ?? HOST;
  const port = deps.port ?? PORT;
  const clientDir = deps.clientDir ?? CLIENT_DIR;
  const allowedOrigins = new Set([`http://${host}:${port}`, `http://localhost:${port}`]);

  const app = express();
  app.disable("x-powered-by");
  app.use(originGuard(allowedOrigins));
  app.use(express.json({ limit: "256kb" }));

  app.get("/healthz", (_req, res) => res.json({ ok: true }));

  // Serves session photos. sessionStore.photoPath() rejects any traversal
  // attempt, so photoId is never trusted as a raw filesystem path.
  app.get("/session/:sessionId/photos/:photoId", async (req, res) => {
    try {
      const filePath = deps.sessionStore.photoPath(req.params.sessionId, req.params.photoId);
      await stat(filePath);
      res.setHeader("Content-Type", extensionToContentType(path.extname(filePath)));
      res.setHeader("Cache-Control", "private, max-age=3600");
      createReadStream(filePath).pipe(res);
    } catch (e) {
      if (e instanceof InvalidSessionError) res.status(400).json({ error: e.message });
      else res.status(404).json({ error: "Photo not found" });
    }
  });

  app.use("/api/place", createPlaceRouter(deps));
  app.use("/api", createPhotosRouter(deps));
  app.use("/api/render", createRenderRouter(deps));

  app.use(express.static(clientDir));
  app.get("*", (_req, res) => {
    res.sendFile(path.join(clientDir, "index.html"));
  });

  return app;
}
