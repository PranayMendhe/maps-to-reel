import { describe, it, expect, afterEach } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import * as lib from "../src/index.js";

const LALBAGH_URL =
  "https://www.google.com/maps/place/Lalbagh+Botanical+Garden/@12.9494158,77.5821056,17z/data=!3m1!4b1!4m6!3m5!1s0x3bae15c191f2d31d:0x8e110b99df2fbe22!8m2!3d12.9494158!4d77.5846805!16zL20vMDUxd3A0";

describe("public library exports", () => {
  it("exports the documented functions", () => {
    expect(typeof lib.parseGoogleMapsUrl).toBe("function");
    expect(typeof lib.resolveGoogleMapsUrl).toBe("function");
    expect(typeof lib.fetchPlace).toBe("function");
    expect(typeof lib.renderReel).toBe("function");
    expect(typeof lib.createApp).toBe("function");
    expect(typeof lib.startServer).toBe("function");
  });

  it("parseGoogleMapsUrl parses a place URL (wraps parseMapsUrl)", () => {
    const parsed = lib.parseGoogleMapsUrl(LALBAGH_URL);
    expect(parsed.name).toBe("Lalbagh Botanical Garden");
    expect(parsed.lat).toBeCloseTo(12.9494158, 5);
    expect(parsed.lng).toBeCloseTo(77.5821056, 5);
  });

  it("resolveGoogleMapsUrl resolves+parses a long-form URL without any network call", async () => {
    const neverCalled = () => {
      throw new Error("should not fetch for a long-form URL");
    };
    const parsed = await lib.resolveGoogleMapsUrl(LALBAGH_URL, neverCalled as unknown as typeof fetch);
    expect(parsed.resolvedUrl).toBe(LALBAGH_URL);
    expect(parsed.name).toBe("Lalbagh Botanical Garden");
  });

  it("rejects an unsafe URL instead of silently resolving it", async () => {
    await expect(lib.resolveGoogleMapsUrl("https://evil.com/maps/place/Foo")).rejects.toThrow();
  });
});

describe("createApp / startServer", () => {
  let workDir: string;
  let close: (() => Promise<void>) | undefined;

  afterEach(async () => {
    if (close) await close();
    if (workDir) await rm(workDir, { recursive: true, force: true });
  });

  it("createApp builds a working Express app scoped to a custom work dir", async () => {
    workDir = await mkdtemp(path.join(tmpdir(), "maps-to-reel-libtest-"));
    const app = await lib.createApp({ workDir });
    const server = app.listen(0);
    await new Promise<void>((resolve) => server.once("listening", resolve));
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;

    const res = await fetch(`http://127.0.0.1:${port}/healthz`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });

    await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
  });

  it("startServer listens, returns a working url, and close() shuts it down", async () => {
    workDir = await mkdtemp(path.join(tmpdir(), "maps-to-reel-libtest-"));
    const result = await lib.startServer({ port: 0, host: "127.0.0.1", workDir });
    close = result.close;

    expect(result.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    const res = await fetch(`${result.url}/healthz`);
    expect(res.status).toBe(200);
  });
});
