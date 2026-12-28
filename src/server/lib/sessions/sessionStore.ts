import { randomUUID } from "node:crypto";
import { mkdir, readdir, writeFile, stat } from "node:fs/promises";
import path from "node:path";
import type { ImageFormat } from "../upload/validateUpload.js";

export class InvalidSessionError extends Error {}

const SAFE_ID = /^[a-f0-9-]{36}$/; // randomUUID() shape only

// Filenames we write ourselves and must later be able to resolve back:
// UUID-based (manual uploads, via savePhotoBuffer/saveAudioBuffer) and
// index-based (Places API / browser fetcher downloads, e.g. "places-00.jpg",
// zero-padded so lexicographic sort matches fetch order). Anchored full-string
// match with no path separators or ".." segments possible, independent of
// the later resolved-path prefix check (defense in depth).
const SAFE_FILENAME = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,120}\.(jpg|jpeg|png|webp|mp3|m4a|wav)$/;

export class SessionStore {
  constructor(private readonly rootDir: string) {}

  private sessionDir(sessionId: string): string {
    if (!SAFE_ID.test(sessionId)) {
      throw new InvalidSessionError(`Invalid session id: ${sessionId}`);
    }
    return path.join(this.rootDir, sessionId);
  }

  photosDir(sessionId: string): string {
    return path.join(this.sessionDir(sessionId), "photos");
  }

  audioDir(sessionId: string): string {
    return path.join(this.sessionDir(sessionId), "audio");
  }

  async createSession(): Promise<string> {
    const id = randomUUID();
    await mkdir(this.photosDir(id), { recursive: true });
    await mkdir(this.audioDir(id), { recursive: true });
    return id;
  }

  async assertSessionExists(sessionId: string): Promise<void> {
    const dir = this.sessionDir(sessionId);
    const s = await stat(dir).catch(() => null);
    if (!s?.isDirectory()) throw new InvalidSessionError(`Unknown session: ${sessionId}`);
  }

  /** Resolves a fileId to an absolute path within `dir`, rejecting any traversal attempt. */
  private resolveFileInDir(dir: string, fileId: string): string {
    if (!SAFE_FILENAME.test(fileId)) {
      throw new InvalidSessionError(`Invalid file id: ${fileId}`);
    }
    const resolved = path.resolve(dir, fileId);
    if (!resolved.startsWith(path.resolve(dir) + path.sep)) {
      throw new InvalidSessionError("Path traversal detected");
    }
    return resolved;
  }

  photoPath(sessionId: string, photoId: string): string {
    return this.resolveFileInDir(this.photosDir(sessionId), photoId);
  }

  audioPath(sessionId: string, audioId: string): string {
    return this.resolveFileInDir(this.audioDir(sessionId), audioId);
  }

  async savePhotoBuffer(sessionId: string, buf: Buffer, format: ImageFormat): Promise<string> {
    await this.assertSessionExists(sessionId);
    const id = randomUUID();
    const fileName = `${id}.${format === "jpg" ? "jpg" : format}`;
    await writeFile(path.join(this.photosDir(sessionId), fileName), buf);
    return fileName;
  }

  async saveAudioBuffer(sessionId: string, buf: Buffer, format: "mp3" | "m4a" | "wav"): Promise<string> {
    await this.assertSessionExists(sessionId);
    const id = randomUUID();
    const fileName = `${id}.${format}`;
    await writeFile(path.join(this.audioDir(sessionId), fileName), buf);
    return fileName;
  }

  async listPhotoFiles(sessionId: string): Promise<string[]> {
    await this.assertSessionExists(sessionId);
    const entries = await readdir(this.photosDir(sessionId));
    return entries.filter((f) => /\.(jpg|jpeg|png|webp)$/i.test(f)).sort();
  }
}
