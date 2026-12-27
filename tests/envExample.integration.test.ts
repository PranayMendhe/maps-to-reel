import { describe, it, expect, afterEach } from "vitest";
import { mkdtemp, copyFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { spawn } from "node:child_process";

const CONFIG_MODULE_URL = pathToFileURL(path.resolve(process.cwd(), "src/server/config.ts")).href;
const ENV_EXAMPLE_PATH = path.resolve(process.cwd(), ".env.example");

function probeConfig(
  cwd: string,
  extraEnv: Record<string, string> = {},
): Promise<{ HOST: string; PORT: number; RETENTION_HOURS: number }> {
  return new Promise((resolve, reject) => {
    // The README tells users to `cp .env.example .env`, so this test's
    // determinism must not depend on whatever the outer shell happens to
    // export for these same names.
    const env = { ...process.env };
    delete env.HOST;
    delete env.PORT;
    delete env.MAPS_TO_REEL_RETENTION_HOURS;
    Object.assign(env, extraEnv);

    const proc = spawn(
      process.execPath,
      [
        "--import", "tsx/esm",
        "-e",
        `process.chdir(${JSON.stringify(cwd)}); import("${CONFIG_MODULE_URL}").then((m) => console.log(JSON.stringify({ HOST: m.HOST, PORT: m.PORT, RETENTION_HOURS: m.RETENTION_HOURS })), (err) => { console.error(err.message); process.exit(1); })`,
      ],
      { env, stdio: ["ignore", "pipe", "pipe"] },
    );
    let stdout = "";
    let stderr = "";
    proc.stdout.on("data", (d) => (stdout += d.toString()));
    proc.stderr.on("data", (d) => (stderr += d.toString()));
    proc.on("error", reject);
    proc.on("close", (code) => {
      if (code !== 0) return reject(new Error(`probe exited ${code}: ${stderr}`));
      try {
        resolve(JSON.parse(stdout.trim()));
      } catch (e) {
        reject(new Error(`could not parse probe output: ${stdout}\n${stderr}`));
      }
    });
  });
}

describe(".env.example (config.ts regression)", () => {
  let dir: string;

  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it("falls back to documented defaults when .env is an unedited copy of .env.example", async () => {
    dir = await mkdtemp(path.join(tmpdir(), "env-example-test-"));
    await copyFile(ENV_EXAMPLE_PATH, path.join(dir, ".env"));

    const result = await probeConfig(dir);
    expect(result.HOST).toBe("127.0.0.1");
    expect(result.PORT).toBe(8787);
    expect(result.RETENTION_HOURS).toBe(6);
  });

  it("falls back to defaults when a value is whitespace-only, not just empty", async () => {
    // Each case gets its own single-line .env: Node's built-in .env parser
    // treats a trailing-space value as a continuation onto the next line, so
    // combining multiple whitespace-only assignments in one file would
    // exercise that unrelated parser quirk instead of our fallback logic.
    dir = await mkdtemp(path.join(tmpdir(), "env-example-test-"));

    await writeFile(path.join(dir, ".env"), "HOST=   \n");
    expect((await probeConfig(dir)).HOST).toBe("127.0.0.1");

    await writeFile(path.join(dir, ".env"), "PORT=   \n");
    expect((await probeConfig(dir)).PORT).toBe(8787);

    await writeFile(path.join(dir, ".env"), "MAPS_TO_REEL_RETENTION_HOURS=   \n");
    expect((await probeConfig(dir)).RETENTION_HOURS).toBe(6);
  });

  it("rejects an invalid PORT instead of silently coercing it to 0", async () => {
    dir = await mkdtemp(path.join(tmpdir(), "env-example-test-"));
    await writeFile(path.join(dir, ".env"), "PORT=not-a-number\n");

    await expect(probeConfig(dir)).rejects.toThrow(/Invalid PORT/);
  });

  it("rejects a zero/negative MAPS_TO_REEL_RETENTION_HOURS instead of deleting sessions immediately", async () => {
    dir = await mkdtemp(path.join(tmpdir(), "env-example-test-"));
    await writeFile(path.join(dir, ".env"), "MAPS_TO_REEL_RETENTION_HOURS=0\n");

    await expect(probeConfig(dir)).rejects.toThrow(/Invalid MAPS_TO_REEL_RETENTION_HOURS/);
  });
});
