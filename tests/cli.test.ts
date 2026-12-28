import { describe, it, expect, afterEach } from "vitest";
import { existsSync } from "node:fs";
import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs, HELP_TEXT, isMainModule } from "../src/cli.js";

const execFileAsync = promisify(execFile);
const THIS_FILE = fileURLToPath(import.meta.url);
const THIS_DIR = path.dirname(THIS_FILE);

describe("parseArgs", () => {
  it("defaults to no flags set", () => {
    const result = parseArgs([]);
    expect(result).toEqual({ ok: true, options: { help: false, version: false } });
  });

  it("parses --port and -p", () => {
    expect(parseArgs(["--port", "3000"])).toEqual({
      ok: true,
      options: { help: false, version: false, port: 3000 },
    });
    expect(parseArgs(["-p", "3000"])).toEqual({
      ok: true,
      options: { help: false, version: false, port: 3000 },
    });
  });

  it("rejects a non-numeric or out-of-range port", () => {
    expect(parseArgs(["--port", "abc"])).toEqual({ ok: false, error: expect.stringContaining("Invalid port") });
    expect(parseArgs(["--port", "0"])).toEqual({ ok: false, error: expect.stringContaining("Invalid port") });
    expect(parseArgs(["--port", "70000"])).toEqual({ ok: false, error: expect.stringContaining("Invalid port") });
  });

  it("parses --host", () => {
    expect(parseArgs(["--host", "0.0.0.0"])).toEqual({
      ok: true,
      options: { help: false, version: false, host: "0.0.0.0" },
    });
  });

  it("parses --work-dir", () => {
    expect(parseArgs(["--work-dir", "/tmp/foo"])).toEqual({
      ok: true,
      options: { help: false, version: false, workDir: "/tmp/foo" },
    });
  });

  it("parses -h/--help and -v/--version", () => {
    expect(parseArgs(["-h"])).toEqual({ ok: true, options: { help: true, version: false } });
    expect(parseArgs(["--help"])).toEqual({ ok: true, options: { help: true, version: false } });
    expect(parseArgs(["-v"])).toEqual({ ok: true, options: { help: false, version: true } });
    expect(parseArgs(["--version"])).toEqual({ ok: true, options: { help: false, version: true } });
  });

  it("combines multiple flags", () => {
    expect(parseArgs(["--port", "9000", "--host", "localhost", "--work-dir", "./work"])).toEqual({
      ok: true,
      options: { help: false, version: false, port: 9000, host: "localhost", workDir: "./work" },
    });
  });

  it("rejects an unknown flag with a non-ok result", () => {
    const result = parseArgs(["--bogus"]);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("--bogus");
  });

  it("rejects a value-expecting flag with no value", () => {
    expect(parseArgs(["--port"])).toEqual({ ok: false, error: expect.stringContaining("Missing value") });
    expect(parseArgs(["--host"])).toEqual({ ok: false, error: expect.stringContaining("Missing value") });
    expect(parseArgs(["--work-dir"])).toEqual({ ok: false, error: expect.stringContaining("Missing value") });
  });
});

describe("HELP_TEXT", () => {
  it("documents every supported flag", () => {
    expect(HELP_TEXT).toContain("--port");
    expect(HELP_TEXT).toContain("--host");
    expect(HELP_TEXT).toContain("--work-dir");
    expect(HELP_TEXT).toContain("--help");
    expect(HELP_TEXT).toContain("--version");
  });
});

// Regression test for: npm/npx/yarn install `bin` entries as symlinks
// (node_modules/.bin/maps-to-reel -> ../maps-to-reel/dist/cli.js). When
// invoked through that symlink, process.argv[1] is the symlink path while
// import.meta.url is the resolved target, so a naive `===` comparison never
// matched and the CLI silently did nothing. isMainModule() must realpath
// both sides before comparing.
describe("isMainModule", () => {
  let dir: string;

  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it("matches when argv1 equals the module path directly", () => {
    const moduleUrl = pathToFileURL(THIS_FILE).href;
    expect(isMainModule(moduleUrl, THIS_FILE)).toBe(true);
  });

  it("matches when argv1 is a symlink pointing at the module's real path", async () => {
    dir = await mkdtemp(path.join(tmpdir(), "maps-to-reel-mainmod-"));
    const target = path.join(dir, "real-cli.js");
    const link = path.join(dir, "bin-symlink");
    await writeFile(target, "// stub\n");
    await symlink(target, link);

    const moduleUrl = pathToFileURL(target).href;
    expect(isMainModule(moduleUrl, link)).toBe(true);
  });

  it("does not match an unrelated path", () => {
    const moduleUrl = pathToFileURL(THIS_FILE).href;
    expect(isMainModule(moduleUrl, "/not/the/same/file.js")).toBe(false);
  });

  it("does not match when argv1 is undefined (module merely imported)", () => {
    const moduleUrl = pathToFileURL(THIS_FILE).href;
    expect(isMainModule(moduleUrl, undefined)).toBe(false);
  });
});

// End-to-end: actually execute the built CLI through a symlink, the way
// npm/npx/yarn invoke a `bin` entry. Skipped (not failed) when dist/cli.js
// hasn't been built yet, since CI runs `npm test` before `npm run build`.
const DIST_CLI = path.resolve(THIS_DIR, "..", "dist", "cli.js");
const describeIfBuilt = existsSync(DIST_CLI) ? describe : describe.skip;

describeIfBuilt("built CLI invoked through a symlink (dist/cli.js)", () => {
  let dir: string;
  let link: string;

  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  async function setupLink(): Promise<string> {
    dir = await mkdtemp(path.join(tmpdir(), "maps-to-reel-cli-symlink-"));
    link = path.join(dir, "maps-to-reel");
    await symlink(DIST_CLI, link);
    return link;
  }

  it("prints help and exits 0 when run through the symlink", async () => {
    const binPath = await setupLink();
    const { stdout, stderr } = await execFileAsync(process.execPath, [binPath, "--help"]);
    expect(stdout).toContain("Usage: maps-to-reel");
    expect(stderr).toBe("");
  });

  it("prints the version and exits 0 when run through the symlink", async () => {
    const binPath = await setupLink();
    const { stdout } = await execFileAsync(process.execPath, [binPath, "--version"]);
    expect(stdout.trim()).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it("prints an error and exits non-zero for an unknown flag, through the symlink", async () => {
    const binPath = await setupLink();
    await expect(execFileAsync(process.execPath, [binPath, "--bogus"])).rejects.toMatchObject({
      code: 1,
      stderr: expect.stringContaining("--bogus"),
    });
  });
});
