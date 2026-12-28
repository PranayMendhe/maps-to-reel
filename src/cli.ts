#!/usr/bin/env node
import { readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { startServer } from "./index.js";
import { GOOGLE_MAPS_API_KEY } from "./server/config.js";

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
const PACKAGE_ROOT = path.resolve(MODULE_DIR, "..");

function readPackageVersion(): string {
  try {
    const pkg = JSON.parse(readFileSync(path.join(PACKAGE_ROOT, "package.json"), "utf8")) as { version?: string };
    return pkg.version ?? "0.0.0";
  } catch {
    return "0.0.0";
  }
}

export interface CliOptions {
  port?: number;
  host?: string;
  workDir?: string;
  help: boolean;
  version: boolean;
}

export type ParseArgsResult = { ok: true; options: CliOptions } | { ok: false; error: string };

/** Pure argv parser — no I/O, no process access — so flag handling is unit-testable without starting a server. */
export function parseArgs(argv: string[]): ParseArgsResult {
  const options: CliOptions = { help: false, version: false };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--help" || arg === "-h") {
      options.help = true;
    } else if (arg === "--version" || arg === "-v") {
      options.version = true;
    } else if (arg === "--port" || arg === "-p") {
      const value = argv[++i];
      if (value === undefined) return { ok: false, error: `Missing value for ${arg}` };
      const port = Number(value);
      if (!Number.isInteger(port) || port < 1 || port > 65535) {
        return { ok: false, error: `Invalid port: "${value}" (expected an integer between 1 and 65535)` };
      }
      options.port = port;
    } else if (arg === "--host") {
      const value = argv[++i];
      if (value === undefined) return { ok: false, error: `Missing value for ${arg}` };
      options.host = value;
    } else if (arg === "--work-dir") {
      const value = argv[++i];
      if (value === undefined) return { ok: false, error: `Missing value for ${arg}` };
      options.workDir = value;
    } else {
      return { ok: false, error: `Unknown flag: ${arg}` };
    }
  }

  return { ok: true, options };
}

export const HELP_TEXT = `maps-to-reel - turn a Google Maps place link into a downloadable MP4 reel

Usage: maps-to-reel [options]

Options:
  -p, --port <n>        Port to listen on (default: 8787)
      --host <addr>     Host/address to bind to (default: 127.0.0.1)
      --work-dir <dir>  Directory for session uploads and render jobs
  -h, --help            Show this help message
  -v, --version         Show the installed version
`;

async function main(): Promise<void> {
  const parsed = parseArgs(process.argv.slice(2));
  if (!parsed.ok) {
    console.error(`maps-to-reel: ${parsed.error}`);
    console.error("Run 'maps-to-reel --help' for usage.");
    process.exitCode = 1;
    return;
  }

  const { options } = parsed;
  if (options.help) {
    console.log(HELP_TEXT);
    return;
  }
  if (options.version) {
    console.log(readPackageVersion());
    return;
  }

  const { url, close } = await startServer({ port: options.port, host: options.host, workDir: options.workDir });
  console.log(`maps-to-reel listening on ${url}`);
  console.log(
    GOOGLE_MAPS_API_KEY
      ? "Photo fetch mode: Places API (key detected)"
      : "Photo fetch mode: zero-key browser fetch (no GOOGLE_MAPS_API_KEY set)",
  );

  const shutdown = () => {
    console.log("Shutting down...");
    close().finally(() => process.exit(0));
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

/** Realpath'd file URL for a path, so a symlink and its target compare equal; falls back to the raw path on any error (e.g. it doesn't exist). */
function realFileUrl(filePath: string): string {
  try {
    return pathToFileURL(realpathSync(filePath)).href;
  } catch {
    return pathToFileURL(filePath).href;
  }
}

/**
 * True when this module was invoked directly as a script (not just imported).
 * npm/npx/yarn install `bin` entries as symlinks (e.g. node_modules/.bin/maps-to-reel),
 * so process.argv[1] is the symlink path while import.meta.url is the resolved target —
 * comparing both sides through realpath makes the check work either way.
 */
export function isMainModule(moduleUrl: string, argv1: string | undefined): boolean {
  if (!argv1) return false;
  let modulePath: string;
  try {
    modulePath = fileURLToPath(moduleUrl);
  } catch {
    return false;
  }
  return realFileUrl(modulePath) === realFileUrl(argv1);
}

if (isMainModule(import.meta.url, process.argv[1])) {
  main().catch((e) => {
    console.error("Fatal startup error:", e);
    process.exitCode = 1;
  });
}
