/**
 * Public library API: turn a Google Maps place link into place metadata,
 * photos, and a rendered MP4 reel — or embed the local web UI.
 */
import { randomUUID } from "node:crypto";
import { mkdir, copyFile, rm } from "node:fs/promises";
import path from "node:path";
import type { Server } from "node:http";
import type { Express } from "express";

import { resolveAndParseMapsUrl, parseMapsUrl, type ParsedPlace } from "./server/lib/maps/urlParser.js";
import { fetchPlaceViaPlacesApi, PlacesApiError } from "./server/lib/places/placesApiClient.js";
import { fetchPlaceViaBrowser, BotWallError } from "./server/lib/places/playwrightFetcher.js";
import type { FetchedPhoto, FetchedPlace } from "./server/lib/places/types.js";
import { runRenderJob } from "./server/lib/render/renderJob.js";
import { createApp as createExpressApp, type AppDeps } from "./server/app.js";
import { SessionStore } from "./server/lib/sessions/sessionStore.js";
import { JobStore } from "./server/lib/jobs/jobStore.js";
import { GOOGLE_MAPS_API_KEY, HOST, PORT, resolveWorkDir } from "./server/config.js";
import type { AudioMode, FetchMode, OverlayOptions, TransitionStyle, VideoFormat } from "./shared/types.js";

export type { ParsedPlace, AudioMode, FetchMode, OverlayOptions, TransitionStyle, VideoFormat };

export const parseGoogleMapsUrl = parseMapsUrl;
export const resolveGoogleMapsUrl = resolveAndParseMapsUrl;

// --- fetchPlace -------------------------------------------------------

export type PlacePhoto = FetchedPhoto;

export interface PlaceMetadata {
  name: string;
  rating: number | null;
  reviewCount: number | null;
  category: string | null;
  address: string | null;
  lat: number | null;
  lng: number | null;
  placeId: string | null;
  cid: string | null;
  fetchMode: FetchMode;
  warning: string | null;
  photos: PlacePhoto[];
  /** Directory the photos were downloaded into. */
  outputDir: string;
}

export interface FetchPlaceOptions {
  /** Google Places API (New) key. Falls back to the GOOGLE_MAPS_API_KEY env var, then the zero-key browser fetcher. */
  apiKey?: string;
  /** Where to save downloaded photos. Defaults to a fresh directory under the resolved work dir. */
  outputDir?: string;
  photoLimit?: number;
}

async function tryBrowserFetch(url: string, destDir: string, warnings: string[]): Promise<FetchedPlace> {
  try {
    return await fetchPlaceViaBrowser({ url, destDir });
  } catch (e) {
    warnings.push(
      e instanceof BotWallError
        ? `Browser fetch blocked: ${e.message}`
        : `Browser fetch failed unexpectedly: ${(e as Error).message}`,
    );
    return {
      name: "",
      rating: null,
      reviewCount: null,
      category: null,
      address: null,
      lat: null,
      lng: null,
      placeId: null,
      photos: [],
      warning: null,
    };
  }
}

/** Resolves a Google Maps URL and fetches place metadata + photos (Places API if keyed, else a zero-key browser fetch). */
export async function fetchPlace(url: string, options: FetchPlaceOptions = {}): Promise<PlaceMetadata> {
  const parsed = await resolveAndParseMapsUrl(url);
  const destDir = options.outputDir
    ? path.resolve(options.outputDir)
    : path.join(resolveWorkDir(), `fetch-${randomUUID()}`);
  await mkdir(destDir, { recursive: true });

  const apiKey = options.apiKey ?? GOOGLE_MAPS_API_KEY ?? undefined;
  const hint = { name: parsed.name, searchQuery: parsed.searchQuery, lat: parsed.lat, lng: parsed.lng };
  const warnings: string[] = [];

  let fetchMode: FetchMode;
  let fetched: FetchedPlace;
  if (apiKey) {
    try {
      fetched = await fetchPlaceViaPlacesApi({ apiKey, destDir, hint, placeId: parsed.placeId });
      fetchMode = "places_api";
    } catch (e) {
      warnings.push(
        e instanceof PlacesApiError
          ? `Places API failed (${e.message}); falling back to browser fetch.`
          : "Places API failed unexpectedly; falling back to browser fetch.",
      );
      fetched = await tryBrowserFetch(parsed.resolvedUrl, destDir, warnings);
      fetchMode = "playwright";
    }
  } else {
    fetched = await tryBrowserFetch(parsed.resolvedUrl, destDir, warnings);
    fetchMode = "playwright";
  }

  const warning = [...warnings, fetched.warning].filter(Boolean).join(" ") || null;

  return {
    name: fetched.name || parsed.name || parsed.searchQuery || "Unknown place",
    rating: fetched.rating,
    reviewCount: fetched.reviewCount,
    category: fetched.category,
    address: fetched.address,
    lat: fetched.lat ?? parsed.lat,
    lng: fetched.lng ?? parsed.lng,
    placeId: fetched.placeId ?? parsed.placeId,
    cid: parsed.cid,
    fetchMode,
    warning,
    photos: fetched.photos,
    outputDir: destDir,
  };
}

// --- renderReel --------------------------------------------------------

const DEFAULT_OVERLAY: OverlayOptions = {
  showName: false,
  showRatingBadge: false,
  showCategory: false,
  showAddress: false,
  name: "",
  category: "",
  address: "",
  rating: null,
  reviewCount: null,
  introCaption: "",
  outroCaption: "",
};

export interface RenderOptions {
  photoPaths: string[];
  /** Destination path for the finished MP4. */
  outputPath: string;
  format?: VideoFormat;
  secondsPerPhoto?: number;
  transition?: TransitionStyle;
  overlay?: Partial<OverlayOptions>;
  audioMode?: AudioMode;
  audioFilePath?: string;
  ttsScript?: string;
  /** Directory for intermediate render files. Defaults to a fresh temp directory that is deleted afterwards. */
  workDir?: string;
  onProgress?: (stage: "preparing" | "overlay" | "rendering" | "muxing" | "done", progress: number, message: string) => void;
}

export interface RenderResult {
  outputPath: string;
  durationSec: number;
  warnings: string[];
}

/** Renders local photos into a Ken Burns slideshow MP4. Thin wrapper around the render pipeline used by the web app. */
export async function renderReel(options: RenderOptions): Promise<RenderResult> {
  if (options.photoPaths.length === 0) {
    throw new Error("renderReel requires at least one photo path");
  }

  const ownsJobDir = !options.workDir;
  const jobDir = options.workDir ? path.resolve(options.workDir) : path.join(resolveWorkDir(), `render-${randomUUID()}`);
  await mkdir(jobDir, { recursive: true });

  try {
    const result = await runRenderJob(
      {
        jobDir,
        photoPaths: options.photoPaths,
        format: options.format ?? "vertical",
        secondsPerPhoto: options.secondsPerPhoto ?? 3,
        transition: options.transition ?? "crossfade",
        overlay: { ...DEFAULT_OVERLAY, ...options.overlay },
        audioMode: options.audioMode ?? "none",
        audioFilePath: options.audioFilePath,
        ttsScript: options.ttsScript,
      },
      { onProgress: options.onProgress },
    );

    const outputPath = path.resolve(options.outputPath);
    await mkdir(path.dirname(outputPath), { recursive: true });
    await copyFile(result.outputPath, outputPath);

    return { outputPath, durationSec: result.durationSec, warnings: result.warnings };
  } finally {
    if (ownsJobDir) await rm(jobDir, { recursive: true, force: true }).catch(() => {});
  }
}

// --- createApp / startServer --------------------------------------------

export interface CreateAppOptions {
  host?: string;
  port?: number;
  /** Root directory for session uploads and render jobs. Same resolution rules as the CLI's --work-dir. */
  workDir?: string;
}

/** Builds the Express app (sessions, photo fetch, render, and the static web UI) without starting a listener. */
export async function createApp(options: CreateAppOptions = {}): Promise<Express> {
  const workDir = resolveWorkDir(options.workDir);
  const sessionsDir = path.join(workDir, "sessions");
  const jobsDir = path.join(workDir, "jobs");
  await mkdir(sessionsDir, { recursive: true });
  await mkdir(jobsDir, { recursive: true });

  const deps: AppDeps = {
    sessionStore: new SessionStore(sessionsDir),
    jobStore: new JobStore(),
    host: options.host,
    port: options.port,
    jobsDir,
  };
  return createExpressApp(deps);
}

export interface StartServerOptions extends CreateAppOptions {}

export interface StartServerResult {
  server: Server;
  url: string;
  close: () => Promise<void>;
}

/** Starts the local web server. Returns the listening server, its URL, and a close() to shut it down. */
export async function startServer(options: StartServerOptions = {}): Promise<StartServerResult> {
  const host = options.host ?? HOST;
  const port = options.port ?? PORT;
  const app = await createApp({ ...options, host, port });

  const server: Server = await new Promise((resolve, reject) => {
    const s: Server = app.listen(port, host);
    s.once("listening", () => resolve(s));
    s.once("error", reject);
  });

  const address = server.address();
  const actualPort = typeof address === "object" && address ? address.port : port;
  const url = `http://${host}:${actualPort}`;

  const close = (): Promise<void> =>
    new Promise((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });

  return { server, url, close };
}
