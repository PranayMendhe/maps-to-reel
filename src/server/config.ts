import path from "node:path";
import os from "node:os";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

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

/** True when cwd is a checkout of this repo itself (as opposed to an installed copy/another project). */
function isRepoCheckout(cwd: string): boolean {
  try {
    const pkg = JSON.parse(readFileSync(path.join(cwd, "package.json"), "utf8")) as { name?: string };
    return pkg.name === "maps-to-reel";
  } catch {
    return false;
  }
}

/**
 * Resolves the work directory: an explicit override wins, then the
 * MAPS_TO_REEL_WORK_DIR env var, then `./work` when running from a source
 * checkout of this repo (so local dev/tests behave as before), otherwise a
 * per-user temp dir — never inside node_modules.
 */
export function resolveWorkDir(override?: string): string {
  if (override) return path.resolve(override);
  const envOverride = readEnv("MAPS_TO_REEL_WORK_DIR");
  if (envOverride) return path.resolve(envOverride);
  if (isRepoCheckout(process.cwd())) return path.resolve(process.cwd(), "work");
  return path.join(os.tmpdir(), "maps-to-reel");
}

export const WORK_DIR = resolveWorkDir();
export const SESSIONS_DIR = path.join(WORK_DIR, "sessions");
export const JOBS_DIR = path.join(WORK_DIR, "jobs");

// Resolved relative to this module's own location (not process.cwd()) so
// static client assets are found correctly whether running from source
// (tsx, src/server/config.ts) or from the compiled/installed package
// (dist/server/config.js) — required for `npx maps-to-reel` to work from
// any working directory.
const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
const CLIENT_DIR_CANDIDATES = [
  path.join(MODULE_DIR, "..", "client"), // compiled: dist/server/config.js -> dist/client
  path.join(MODULE_DIR, "..", "..", "dist", "client"), // dev (tsx): src/server/config.ts -> <repo>/dist/client
];
export const CLIENT_DIR =
  CLIENT_DIR_CANDIDATES.find((dir) => existsSync(path.join(dir, "index.html"))) ?? CLIENT_DIR_CANDIDATES[0]!;

/** Never log or echo this value — it only ever travels in server -> Google requests. */
export const GOOGLE_MAPS_API_KEY = readEnv("GOOGLE_MAPS_API_KEY") ?? null;

/** How long an idle session/job directory survives before a cleanup sweep deletes it. */
export const RETENTION_HOURS = readPositiveNumberEnv("MAPS_TO_REEL_RETENTION_HOURS", 6);
export const RETENTION_MS = RETENTION_HOURS * 60 * 60 * 1000;
