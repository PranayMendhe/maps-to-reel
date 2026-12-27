# maps-to-reel

Turn a Google Maps place link into a downloadable MP4 Reel/Short (9:16) or landscape (16:9) video — photos with Ken Burns motion, crossfade/slide transitions, a crisp place-info overlay, and optional music/ambient tone/local TTS narration. Runs entirely locally; no paid services.

## Prerequisites

**All platforms**

- Node.js 22+
- [FFmpeg](https://ffmpeg.org/) and `ffprobe` on your `PATH` (`ffmpeg -version` should work)
  - macOS: `brew install ffmpeg`
  - Linux (Debian/Ubuntu): `sudo apt install ffmpeg`
- Playwright's Chromium browser, downloaded once via `npx playwright install chromium`

**Optional, for free local TTS narration**

- macOS: the built-in `say` command (already present)
- Linux: `espeak-ng` (preferred) or `espeak` — e.g. `sudo apt install espeak-ng`
- If neither is found, the TTS option is silently disabled and the render falls back to no narration — this is expected, not a bug.

**Optional, for the Places API tier**

- A Google Cloud project with the **Places API (New)** enabled and an API key with that API restricted/scoped. Not required — the app works with zero keys via the browser fetcher or manual upload.

## Install

```bash
npm install
npx playwright install chromium
```

## Run (zero-key mode — no API key needed)

```bash
npm run build
npm start
# -> http://127.0.0.1:8787
```

Or for development with live TypeScript (no build step):

```bash
npm run dev
```

In this mode, pasting a Google Maps link launches a headless Chromium instance to scrape the place page. If Google's bot-wall blocks your network (see **Limitations** below — this is common on datacenter/cloud IPs), the UI shows a clear warning and you can add photos via drag-and-drop/file picker instead, editing the place name/rating/category/address by hand.

## Run (with Google Places API)

```bash
cp .env.example .env
# edit .env and set GOOGLE_MAPS_API_KEY=your-key-here
npm run build
npm start
```

With a key set, place lookups use the Places API (New) Text Search + Place Details + Photo Media endpoints instead of browser scraping. The key only ever travels in server → Google requests (via the `X-Goog-Api-Key` header, never a URL query param); it is never sent to the browser, logged, or echoed in any response.

`.env` is loaded automatically from the current working directory on startup (Node's built-in loader — no extra dependency), and never overrides a variable already set in your real shell environment. Equivalently, you can skip the file entirely and just export the variable yourself, e.g. `GOOGLE_MAPS_API_KEY=your-key npm start`.

## Using the app

1. **Place** — paste a Google Maps place URL (full `.../maps/place/...`, `?cid=...`, `/maps/search/...`, or a `maps.app.goo.gl` / `goo.gl` short link) and click **Fetch Place**, or click **Skip to Manual Upload**.
2. **Photos** — select/deselect photos, drag to reorder (or use the ↑/↓ buttons), add more local photos.
3. **Customize** — pick 9:16 or 16:9, seconds-per-photo, crossfade/slide transition, which overlay fields to show (with editable text/rating), optional intro/outro caption, and audio (none / ambient tone / upload a track / local TTS narration).
4. **Render** — click **Render MP4**, watch the live progress log, then preview and download the finished video.

## Project layout

```
src/server/   Express app, URL resolver, Places API + Playwright fetchers, FFmpeg renderer, job tracking/SSE
src/client/   Static dark-themed UI (vanilla TS, bundled with esbuild)
src/shared/   Types shared between server and client
tests/        Vitest unit tests
scripts/      Client build script
work/         Per-session uploads and per-job render output (gitignored)
```

## Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Run the server directly from TypeScript source (tsx), for development |
| `npm run typecheck` | `tsc --noEmit` across the whole project |
| `npm run build` | Compile the server and bundle the client into `dist/` |
| `npm start` | Run the built server (`dist/server/server/index.js`) |
| `npm test` | Run the Vitest unit test suite |

## How rendering works

Each photo is rendered to its own small Ken Burns clip first (zoompan fed a single static frame, not a looped/duplicated image stream, so memory stays flat regardless of photo count), composited with a shared transparent overlay PNG (place name/rating/category/address, rendered via headless Chromium from HTML/CSS for crisp, properly-wrapped text). The clips are then combined pairwise, left to right, with one crossfade/slide transition per merge — never all segments in one giant filter graph — and audio is muxed on as a final `-c:v copy` pass. Output is H.264 (`yuv420p`) + AAC with `+faststart`, so it plays back cleanly on mobile and in Instagram/TikTok-style players.

## Limitations

- **Google bot-walling**: on some networks (this was true for the sandbox this was built in — confirmed via `curl`, a standalone headless-Chromium probe, and the app's own fetcher, all independently returning Google's HTTP 429 "automated queries" page), the zero-key browser fetcher cannot reach a live Google Maps page at all. The app detects this and surfaces a clear warning instead of hanging or crashing; use Manual Upload to continue. This is outside the app's control — it reflects Google's anti-bot measures on that particular IP, not a bug in the scraper.
- The zero-key scraper's selectors target commonly-used (but unofficial) Google Maps DOM class names, which Google can change without notice. Selector misses degrade gracefully (missing fields are reported, not a crash) but may need updating over time.
- Places API responses are capped at 10 photos per place (Google's own limit on this endpoint).
- Each render job's intermediate files (per-photo Ken Burns clips, pairwise-merge clips, overlay/caption PNGs, TTS narration WAV) are deleted automatically once the job finishes — on success and on failure — leaving only `output.mp4`. Session uploads and finished/failed job folders are swept automatically on an hourly timer (and once at startup): anything idle for longer than `MAPS_TO_REEL_RETENTION_HOURS` (default 6) is deleted; an in-progress render is never touched regardless of age.
- TTS narration quality depends entirely on whatever system engine is available (macOS `say` / Linux `espeak-ng`); there's no cloud-quality voice option, by design (free/local only).
