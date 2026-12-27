import { describe, it, expect, vi, afterEach } from "vitest";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fetchPlaceViaPlacesApi, PlacesApiError } from "../src/server/lib/places/placesApiClient.js";
import { SessionStore } from "../src/server/lib/sessions/sessionStore.js";

const API_KEY = "test-secret-key-12345";
const FAKE_JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from("fake-jpeg-bytes")]);

function mockFetch(opts: { mediaRedirectsTo?: string } = {}) {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const impl = vi.fn(async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });

    if (url.includes(":searchText")) {
      return new Response(JSON.stringify({ places: [{ id: "ChIJabc123" }] }), { status: 200 });
    }
    if (url.includes("/places/ChIJabc123") && !url.includes("/media")) {
      return new Response(
        JSON.stringify({
          id: "ChIJabc123",
          displayName: { text: "Lalbagh Botanical Garden" },
          rating: 4.6,
          userRatingCount: 54213,
          primaryTypeDisplayName: { text: "Botanical garden" },
          formattedAddress: "Lalbagh Rd, Bengaluru",
          location: { latitude: 12.94, longitude: 77.58 },
          photos: [{ name: "places/ChIJabc123/photos/p1", widthPx: 1600, heightPx: 1200 }],
        }),
        { status: 200 },
      );
    }
    if (url.includes("/media")) {
      if (opts.mediaRedirectsTo) {
        return new Response(null, { status: 302, headers: { location: opts.mediaRedirectsTo } });
      }
      return new Response(new Blob([FAKE_JPEG]), { status: 200 });
    }
    if (url.startsWith("https://lh3.googleusercontent.com/")) {
      return new Response(new Blob([FAKE_JPEG]), { status: 200 });
    }
    return new Response("not found", { status: 404 });
  });
  return { impl, calls };
}

describe("fetchPlaceViaPlacesApi", () => {
  let destDir: string;

  afterEach(async () => {
    if (destDir) await rm(destDir, { recursive: true, force: true });
  });

  it("fetches place details and downloads photos without leaking the API key in results", async () => {
    destDir = await mkdtemp(path.join(tmpdir(), "places-test-"));
    const { impl, calls } = mockFetch();

    const result = await fetchPlaceViaPlacesApi({
      apiKey: API_KEY,
      destDir,
      hint: { name: "Lalbagh Botanical Garden", lat: 12.94, lng: 77.58 },
      fetchImpl: impl as unknown as typeof fetch,
    });

    expect(result.name).toBe("Lalbagh Botanical Garden");
    expect(result.rating).toBe(4.6);
    expect(result.photos).toHaveLength(1);

    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain(API_KEY);

    const fileContents = await readFile(result.photos[0]!.filePath);
    expect(fileContents.equals(FAKE_JPEG)).toBe(true);

    // The key travels via the X-Goog-Api-Key header, never in the URL itself.
    const mediaCall = calls.find((c) => c.url.includes("/media"));
    expect(mediaCall?.url).not.toContain(API_KEY);
    expect((mediaCall?.init?.headers as Record<string, string>)?.["X-Goog-Api-Key"]).toBe(API_KEY);
  });

  it("names the downloaded photo with a zero-padded index and the sniffed extension", async () => {
    destDir = await mkdtemp(path.join(tmpdir(), "places-test-"));
    const { impl } = mockFetch();

    const result = await fetchPlaceViaPlacesApi({
      apiKey: API_KEY,
      destDir,
      hint: { name: "Lalbagh Botanical Garden" },
      fetchImpl: impl as unknown as typeof fetch,
    });

    const fileName = path.basename(result.photos[0]!.filePath);
    expect(fileName).toBe("places-00.jpg");
  });

  it("produces a photo servable through SessionStore.photoPath (regression for the UUID-only filename bug)", async () => {
    destDir = await mkdtemp(path.join(tmpdir(), "sess-root-"));
    const store = new SessionStore(destDir);
    const sessionId = await store.createSession();
    const { impl } = mockFetch();

    const result = await fetchPlaceViaPlacesApi({
      apiKey: API_KEY,
      destDir: store.photosDir(sessionId),
      hint: { name: "Lalbagh Botanical Garden" },
      fetchImpl: impl as unknown as typeof fetch,
    });

    const fileName = path.basename(result.photos[0]!.filePath);
    const resolved = store.photoPath(sessionId, fileName);
    expect(resolved).toBe(result.photos[0]!.filePath);

    const listed = await store.listPhotoFiles(sessionId);
    expect(listed).toContain(fileName);
  });

  it("validates every redirect hop when downloading a photo, rejecting an unsafe target", async () => {
    destDir = await mkdtemp(path.join(tmpdir(), "places-test-"));
    const { impl } = mockFetch({ mediaRedirectsTo: "https://evil.example.com/steal.jpg" });

    const result = await fetchPlaceViaPlacesApi({
      apiKey: API_KEY,
      destDir,
      hint: { name: "Lalbagh Botanical Garden" },
      fetchImpl: impl as unknown as typeof fetch,
    });

    // The photo download fails safely (caught per-photo) rather than following
    // the unsafe redirect; the place result still comes back with 0 photos.
    expect(result.photos).toHaveLength(0);
  });

  it("follows a redirect to an allowed photo CDN host", async () => {
    destDir = await mkdtemp(path.join(tmpdir(), "places-test-"));
    const { impl } = mockFetch({ mediaRedirectsTo: "https://lh3.googleusercontent.com/p/abc=w1600" });

    const result = await fetchPlaceViaPlacesApi({
      apiKey: API_KEY,
      destDir,
      hint: { name: "Lalbagh Botanical Garden" },
      fetchImpl: impl as unknown as typeof fetch,
    });

    expect(result.photos).toHaveLength(1);
  });

  it("throws PlacesApiError when the text search finds nothing", async () => {
    destDir = await mkdtemp(path.join(tmpdir(), "places-test-"));
    const impl = vi.fn(async () => new Response(JSON.stringify({ places: [] }), { status: 200 }));

    await expect(
      fetchPlaceViaPlacesApi({
        apiKey: API_KEY,
        destDir,
        hint: { name: "Nonexistent Place" },
        fetchImpl: impl as unknown as typeof fetch,
      }),
    ).rejects.toThrow(PlacesApiError);
  });

  it("throws PlacesApiError on a non-OK HTTP response", async () => {
    destDir = await mkdtemp(path.join(tmpdir(), "places-test-"));
    const impl = vi.fn(async () => new Response("quota exceeded", { status: 429 }));

    await expect(
      fetchPlaceViaPlacesApi({
        apiKey: API_KEY,
        destDir,
        hint: { name: "Some Place" },
        fetchImpl: impl as unknown as typeof fetch,
      }),
    ).rejects.toThrow(PlacesApiError);
  });
});
