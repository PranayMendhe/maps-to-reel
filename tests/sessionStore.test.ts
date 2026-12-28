import { describe, it, expect, afterEach } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { SessionStore, InvalidSessionError } from "../src/server/lib/sessions/sessionStore.js";

describe("SessionStore", () => {
  let root: string;
  let store: SessionStore;

  afterEach(async () => {
    if (root) await rm(root, { recursive: true, force: true });
  });

  it("creates a session with a photos directory", async () => {
    root = await mkdtemp(path.join(tmpdir(), "sess-test-"));
    store = new SessionStore(root);
    const id = await store.createSession();
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    await store.assertSessionExists(id);
  });

  it("saves a photo buffer and lists it back", async () => {
    root = await mkdtemp(path.join(tmpdir(), "sess-test-"));
    store = new SessionStore(root);
    const id = await store.createSession();
    const fileName = await store.savePhotoBuffer(id, Buffer.from([0xff, 0xd8, 0xff]), "jpg");
    expect(fileName).toMatch(/\.jpg$/);
    const files = await store.listPhotoFiles(id);
    expect(files).toContain(fileName);
  });

  it("rejects an unknown session id", async () => {
    root = await mkdtemp(path.join(tmpdir(), "sess-test-"));
    store = new SessionStore(root);
    await expect(store.assertSessionExists("00000000-0000-0000-0000-000000000000")).rejects.toThrow(
      InvalidSessionError,
    );
  });

  it("rejects path-traversal session ids", async () => {
    root = await mkdtemp(path.join(tmpdir(), "sess-test-"));
    store = new SessionStore(root);
    await expect(store.assertSessionExists("../../../etc")).rejects.toThrow(InvalidSessionError);
    await expect(store.assertSessionExists("..%2f..%2fetc")).rejects.toThrow(InvalidSessionError);
  });

  it("rejects path-traversal photo ids", async () => {
    root = await mkdtemp(path.join(tmpdir(), "sess-test-"));
    store = new SessionStore(root);
    const id = await store.createSession();
    expect(() => store.photoPath(id, "../../../../etc/passwd")).toThrow(InvalidSessionError);
    expect(() => store.photoPath(id, "..%2f..%2fetc%2fpasswd")).toThrow(InvalidSessionError);
  });

  it("accepts a well-formed photo id produced by savePhotoBuffer", async () => {
    root = await mkdtemp(path.join(tmpdir(), "sess-test-"));
    store = new SessionStore(root);
    const id = await store.createSession();
    const fileName = await store.savePhotoBuffer(id, Buffer.from([0xff, 0xd8, 0xff]), "jpg");
    const resolved = store.photoPath(id, fileName);
    expect(resolved.startsWith(store.photosDir(id))).toBe(true);
  });

  // Regression: Places API / browser fetcher downloads are saved as
  // "places-00.jpg" / "browser-00.png", not UUIDs — photoPath() must accept
  // these or successfully-fetched photos could never be served or rendered.
  it("accepts index-prefixed filenames written by the Places API / browser fetchers", async () => {
    root = await mkdtemp(path.join(tmpdir(), "sess-test-"));
    store = new SessionStore(root);
    const id = await store.createSession();
    expect(() => store.photoPath(id, "places-00.jpg")).not.toThrow();
    expect(() => store.photoPath(id, "browser-07.png")).not.toThrow();
    expect(() => store.photoPath(id, "places-00.webp")).not.toThrow();
  });

  it("still rejects traversal attempts disguised as index-prefixed names", async () => {
    root = await mkdtemp(path.join(tmpdir(), "sess-test-"));
    store = new SessionStore(root);
    const id = await store.createSession();
    expect(() => store.photoPath(id, "places-00/../../../etc/passwd")).toThrow(InvalidSessionError);
    expect(() => store.photoPath(id, "../places-00.jpg")).toThrow(InvalidSessionError);
    expect(() => store.photoPath(id, "places-00.jpg/../../etc")).toThrow(InvalidSessionError);
  });

  it("rejects filenames with unrecognized extensions", async () => {
    root = await mkdtemp(path.join(tmpdir(), "sess-test-"));
    store = new SessionStore(root);
    const id = await store.createSession();
    expect(() => store.photoPath(id, "places-00.exe")).toThrow(InvalidSessionError);
    expect(() => store.photoPath(id, "places-00.svg")).toThrow(InvalidSessionError);
  });

  it("lists zero-padded index-prefixed photos in fetch order even beyond 9", async () => {
    root = await mkdtemp(path.join(tmpdir(), "sess-test-"));
    store = new SessionStore(root);
    const id = await store.createSession();
    const { writeFile } = await import("node:fs/promises");
    for (let i = 0; i < 11; i++) {
      await writeFile(path.join(store.photosDir(id), `places-${String(i).padStart(2, "0")}.jpg`), Buffer.from("x"));
    }
    const listed = await store.listPhotoFiles(id);
    expect(listed[0]).toBe("places-00.jpg");
    expect(listed[9]).toBe("places-09.jpg");
    expect(listed[10]).toBe("places-10.jpg");
  });
});
