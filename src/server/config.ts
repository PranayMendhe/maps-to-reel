import path from "node:path";

// Node's built-in .env loader never overrides a variable already present in
// process.env (shell-exported values win), so this is safe to call
// unconditionally. No extra dependency needed (available since Node 20.6+).
try {
  process.loadEnvFile(path.resolve(process.cwd(), ".env"));
} catch {
  // No .env file present — fine, everything here is also a real env var.
}

// .env.example ships every key present but empty (documenting that it's
// optional), so a blank/whitespace-only value must fall back to the default
// exactly like an unset variable — not be taken literally.
function readEnv(name: string): string | undefined {
  const raw = process.env[name];
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  return trimmed === "" ? undefined : trimmed;
}

function readIntEnv(name: string, defaultValue: number, { min, max }: { min: number; max: number }): number {
  const raw = readEnv(name);
  if (raw === undefined) return defaultValue;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`Invalid ${name}: "${raw}" (expected an integer between ${min} and ${max})`);
  }
  return value;
}

function readPositiveNumberEnv(name: string, defaultValue: number): number {
  const raw = readEnv(name);
  if (raw === undefined) return defaultValue;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`Invalid ${name}: "${raw}" (expected a positive number)`);
  }
  return value;
}

export const HOST = readEnv("HOST") ?? "127.0.0.1";
export const PORT = readIntEnv("PORT", 8787, { min: 1, max: 65535 });
const workDirOverride = readEnv("MAPS_TO_REEL_WORK_DIR");
export const WORK_DIR = workDirOverride ? path.resolve(workDirOverride) : path.resolve(process.cwd(), "work");
export const SESSIONS_DIR = path.join(WORK_DIR, "sessions");
export const JOBS_DIR = path.join(WORK_DIR, "jobs");
export const CLIENT_DIR = path.resolve(process.cwd(), "dist", "client");

/** Never log or echo this value — it only ever travels in server -> Google requests. */
export const GOOGLE_MAPS_API_KEY = readEnv("GOOGLE_MAPS_API_KEY") ?? null;

/** How long an idle session/job directory survives before a cleanup sweep deletes it. */
export const RETENTION_HOURS = readPositiveNumberEnv("MAPS_TO_REEL_RETENTION_HOURS", 6);
export const RETENTION_MS = RETENTION_HOURS * 60 * 60 * 1000;
