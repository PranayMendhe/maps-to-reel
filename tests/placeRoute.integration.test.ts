import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

// Regression test for: fetched photos (places-00.jpg / browser-00.jpg) were
// saved with filenames SessionStore.photoPath() couldn't resolve, so a
// successful fetch produced photo URLs that 404'd when the UI tried to show
// or render them. This drives the REAL /api/place/resolve route (mocked
// browser + fetch only) and then actually fetches every photo URL it returns.

const FAKE_JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from("jpeg-bytes")]);
const FAKE_PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from("png-bytes"),
]);
const FAKE_WEBP = Buffer.concat([
  Buffer.from("RIFF", "ascii"),
  Buffer.from([0, 0, 0, 0]),
  Buffer.from("WEBP", "ascii"),
  Buffer.from("webp-bytes"),
]);

function makeFakeLocator(text: string | null, visible = false) {
  return {
    first: () => makeFakeLocator(text, visible),
    innerText: async () => {
      if (text === null) throw new Error("not found");
      return text;
    },
    isVisible: async () => visible,
    click: async () => {},
  };
}

function makeFakePage(opts: {
  name: string | null;
  ratingText: string | null;
  category: string | null;
  address: string | null;
  photoSrcs: string[];
}) {
  return {
    goto: async () => ({ status: () => 200 }),
    title: async () => `${opts.name ?? "Google Maps"} - Google Maps`,
    locator: (selector: string) => {
      if (selector.includes("Accept all") || selector.includes("I agree") || selector.includes("Photos")) {
        return makeFakeLocator(null, false);
      }
      if (selector.startsWith("h1")) return makeFakeLocator(opts.name);
      if (selector.includes("F7nice") || selector.includes("ceNzKf") || selector.includes("rating")) {
        return makeFakeLocator(opts.ratingText);
      }
      if (selector.includes("DkEaL") || selector.includes("category")) return makeFakeLocator(opts.category);
      if (selector.includes("address")) return makeFakeLocator(opts.address);
      return makeFakeLocator(null);
    },
    waitForSelector: async () => {},
    waitForTimeout: async () => {},
    evaluate: async () => opts.photoSrcs,
  };
}

vi.mock("playwright", () => ({
  chromium: {
    launch: async () => ({
      newContext: async () => ({
        route: async () => {},
        newPage: async () =>
          makeFakePage({
            name: "Lalbagh Botanical Garden",
            ratingText: "4.6 (54,213)",
            category: "Botanical garden",
            address: "Lalbagh Rd, Bengaluru",
            photoSrcs: [
              "https://lh3.googleusercontent.com/p/jpeg-photo=w408-h272-k-no",
              "https://lh3.googleusercontent.com/p/png-photo=w408-h272-k-no",
              "https://lh3.googleusercontent.com/p/webp-photo=w408-h272-k-no",
            ],
          }),
      }),
      close: async () => {},
    }),
  },
}));

describe("POST /api/place/resolve (integration, mocked browser + fetch)", () => {
  let root: string;
  let server: Server;
  let baseUrl: string;
  let originalFetch: typeof fetch;

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), "place-route-test-"));

    originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("jpeg-photo")) return new Response(new Blob([FAKE_JPEG]), { status: 200 });
      if (url.includes("png-photo")) return new Response(new Blob([FAKE_PNG]), { status: 200 });
      if (url.includes("webp-photo")) return new Response(new Blob([FAKE_WEBP]), { status: 200 });
      return new Response("not found", { status: 404 });
    }) as unknown as typeof fetch;

    const { createApp } = await import("../src/server/app.js");
    const { SessionStore } = await import("../src/server/lib/sessions/sessionStore.js");
    const { JobStore } = await import("../src/server/lib/jobs/jobStore.js");

    const app = createApp({ sessionStore: new SessionStore(root), jobStore: new JobStore() });
    server = app.listen(0);
    await new Promise<void>((resolve) => server.once("listening", resolve));
    const { port } = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${port}`;
  });

  afterAll(async () => {
    globalThis.fetch = originalFetch;
    vi.unstubAllGlobals();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(root, { recursive: true, force: true });
  });

  it("resolves a place through the mocked browser fetcher and serves every returned photo URL correctly", async () => {
    const res = await originalFetch(`${baseUrl}/api/place/resolve`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        url: "https://www.google.com/maps/place/Lalbagh+Botanical+Garden/@12.9494158,77.5821056,17z",
      }),
    });

    expect(res.status).toBe(200);
    const place = await res.json();

    expect(place.fetchMode).toBe("playwright");
    expect(place.name).toBe("Lalbagh Botanical Garden");
    expect(place.photos).toHaveLength(3);

    // Natural fetch order preserved (zero-padded index), not UUID-only.
    expect(place.photos.map((p: { id: string }) => p.id)).toEqual([
      "browser-00.jpg",
      "browser-01.png",
      "browser-02.webp",
    ]);

    const expectedBytes: Record<string, Buffer> = {
      "browser-00.jpg": FAKE_JPEG,
      "browser-01.png": FAKE_PNG,
      "browser-02.webp": FAKE_WEBP,
    };
    const expectedContentType: Record<string, string> = {
      "browser-00.jpg": "image/jpeg",
      "browser-01.png": "image/png",
      "browser-02.webp": "image/webp",
    };

    for (const photo of place.photos as Array<{ id: string; url: string }>) {
      expect(photo.url).toBe(`/session/${place.sessionId}/photos/${photo.id}`);

      // This is the actual regression: before the fix, SessionStore.photoPath()
      // rejected these filenames and this fetch would 400/404 instead of 200.
      const photoRes = await originalFetch(`${baseUrl}${photo.url}`);
      expect(photoRes.status).toBe(200);
      expect(photoRes.headers.get("content-type")).toBe(expectedContentType[photo.id]);

      const bytes = Buffer.from(await photoRes.arrayBuffer());
      expect(bytes.equals(expectedBytes[photo.id]!)).toBe(true);
    }
  });
});
