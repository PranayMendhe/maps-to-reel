import { mkdir } from "node:fs/promises";
import { createApp } from "./app.js";
import { HOST, PORT, SESSIONS_DIR, JOBS_DIR, GOOGLE_MAPS_API_KEY, RETENTION_MS, RETENTION_HOURS } from "./config.js";
import { SessionStore } from "./lib/sessions/sessionStore.js";
import { JobStore } from "./lib/jobs/jobStore.js";
import { expireOldEntries } from "./lib/cleanup/expireOldEntries.js";

const SWEEP_INTERVAL_MS = 60 * 60 * 1000; // hourly

async function main(): Promise<void> {
  await mkdir(SESSIONS_DIR, { recursive: true });
  await mkdir(JOBS_DIR, { recursive: true });

  const sessionStore = new SessionStore(SESSIONS_DIR);
  const jobStore = new JobStore();
  const app = createApp({ sessionStore, jobStore });

  const sweep = async () => {
    const { removedSessionIds, removedJobIds } = await expireOldEntries({
      sessionsDir: SESSIONS_DIR,
      jobsDir: JOBS_DIR,
      jobStore,
      maxAgeMs: RETENTION_MS,
    }).catch((e) => {
      console.error("Cleanup sweep failed:", (e as Error).message);
      return { removedSessionIds: [], removedJobIds: [] };
    });
    if (removedSessionIds.length || removedJobIds.length) {
      console.log(
        `Cleanup sweep: removed ${removedSessionIds.length} idle session(s), ${removedJobIds.length} idle job(s) (older than ${RETENTION_HOURS}h).`,
      );
    }
  };

  await sweep();
  const sweepTimer = setInterval(sweep, SWEEP_INTERVAL_MS);
  sweepTimer.unref();

  const server = app.listen(PORT, HOST, () => {
    console.log(`maps-to-reel listening on http://${HOST}:${PORT}`);
    console.log(
      GOOGLE_MAPS_API_KEY
        ? "Photo fetch mode: Places API (key detected)"
        : "Photo fetch mode: zero-key browser fetch (no GOOGLE_MAPS_API_KEY set)",
    );
  });

  const shutdown = () => {
    console.log("Shutting down...");
    clearInterval(sweepTimer);
    server.close(() => process.exit(0));
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((e) => {
  console.error("Fatal startup error:", e);
  process.exit(1);
});
