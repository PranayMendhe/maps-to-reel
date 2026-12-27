import { describe, it, expect, afterEach } from "vitest";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { spawn } from "node:child_process";

const CONFIG_MODULE_URL = pathToFileURL(path.resolve(process.cwd(), "src/server/config.ts")).href;

function probeConfig(cwd: string, extraEnv: Record<string, string>): Promise<{ HOST: string; PORT: number }> {
  return new Promise((resolve, reject) => {
    // Explicitly clear PORT/HOST from the inherited env first so this test's
    // determinism never depends on whatever the outer shell happens to export.
    const env = { ...process.env };
    delete env.PORT;
    delete env.HOST;
    Object.assign(env, extraEnv);

    // Keep the spawn cwd at the project root so tsx's loader itself resolves
    // normally, then chdir *inside* the eval script before importing
    // config.ts — config.ts reads process.cwd() at import time to find
    // .env, so this is what actually exercises "look for .env in cwd".
    const proc = spawn(
      process.execPath,
      [
        "--import", "tsx/esm",
        "-e",
        `process.chdir(${JSON.stringify(cwd)}); import("${CONFIG_MODULE_URL}").then((m) => console.log(JSON.stringify({ HOST: m.HOST, PORT: m.PORT })))`,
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

describe(".env loading (config.ts)", () => {
  let dir: string;

  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it("loads values from a .env file in the working directory when the env var isn't already set", async () => {
    dir = await mkdtemp(path.join(tmpdir(), "env-test-"));
    await writeFile(path.join(dir, ".env"), "PORT=9123\nHOST=0.0.0.0\n");

    const result = await probeConfig(dir, {});
    expect(result.PORT).toBe(9123);
    expect(result.HOST).toBe("0.0.0.0");
  });

  it("does NOT override a real environment variable with the .env file's value", async () => {
    dir = await mkdtemp(path.join(tmpdir(), "env-test-"));
    await writeFile(path.join(dir, ".env"), "PORT=9123\n");

    const result = await probeConfig(dir, { PORT: "5555" });
    expect(result.PORT).toBe(5555);
  });

  it("does not crash when no .env file is present", async () => {
    dir = await mkdtemp(path.join(tmpdir(), "env-test-"));
    const result = await probeConfig(dir, {});
    expect(result.PORT).toBe(8787); // falls back to the documented default
  });
});
