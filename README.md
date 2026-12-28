# maps-to-reel

Turn a Google Maps place link into a downloadable MP4 Reel/Short (9:16) or landscape (16:9) video — photos with Ken Burns motion, crossfade/slide transitions, a crisp place-info overlay, and optional music/ambient tone/local TTS narration.

Use it as a **CLI** (`npx maps-to-reel`), a **local web app**, or a **Node/TypeScript library**. Runs entirely locally; no paid services required.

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

## Quick start (CLI)

```bash
npx playwright install chromium   # one-time, so photo fetching works
npx maps-to-reel
# -> http://127.0.0.1:8787
```

Or with Yarn:

```bash
yarn dlx maps-to-reel
```

CLI flags:

| Flag | Description |
| --- | --- |
| `-p, --port <n>` | Port to listen on (default: `8787`) |
| `--host <addr>` | Host/address to bind to (default: `127.0.0.1`) |
| `--work-dir <dir>` | Directory for session uploads and render jobs |
| `-h, --help` | Show help |
| `-v, --version` | Show the installed version |

By default, `work/` is used when run from a checkout of this repo, and a per-user temp directory (`os.tmpdir()/maps-to-reel`) otherwise — override with `--work-dir` or `MAPS_TO_REEL_WORK_DIR`.

## Using it as a library

```bash
npm install maps-to-reel
# or
yarn add maps-to-reel
```

```ts
import { fetchPlace, renderReel, startServer } from "maps-to-reel";

// Resolve a Google Maps link and download place metadata + photos.
const place = await fetchPlace("https://maps.app.goo.gl/abc123", {
  // apiKey: process.env.GOOGLE_MAPS_API_KEY, // optional; otherwise falls back to the zero-key browser fetcher
});
console.log(place.name, place.rating, place.photos.length);

// Render those photos into an MP4 reel.
const result = await renderReel({
  photoPaths: place.photos.map((p) => p.filePath),
  outputPath: "./reel.mp4",
  format: "vertical", // or "landscape"
  overlay: { showName: true, name: place.name },
});
console.log(`Rendered ${result.outputPath} (${result.durationSec}s)`);

// Or embed the local web UI inside your own app.
const { url, close } = await startServer({ port: 0 });
console.log(`Web UI running at ${url}`);
// ...later: await close();
```

Other exports: `parseGoogleMapsUrl`, `resolveGoogleMapsUrl` (URL parsing without any network I/O or with short-link resolution), and `createApp` (build the Express app without starting a listener, for embedding inside an existing server). See `dist/index.d.ts` for full type definitions once built, or the source in `src/index.ts`.

## Local dev setup

```bash
git clone https://github.com/PranayMendhe/maps-to-reel.git
cd maps-to-reel
npm install
npx playwright install chromium
npm run dev
# -> http://127.0.0.1:8787
```

`npm run dev` runs the server directly from TypeScript source (tsx), no build step needed.

To run the built version instead:

```bash
npm run build
npm start
```

In zero-key mode, pasting a Google Maps link launches a headless Chromium instance to scrape the place page. If Google's bot-wall blocks your network (see **Limitations** below — this is common on datacenter/cloud IPs), the UI shows a clear warning and you can add photos via drag-and-drop/file picker instead, editing the place name/rating/category/address by hand.

## Environment variables

Copy `.env.example` to `.env` and fill in what you need — every value is optional:

| Variable | Description |
| --- | --- |
| `GOOGLE_MAPS_API_KEY` | Google Places API (New) key. When set, place/photo fetching uses the official API instead of the zero-key browser fetcher. Never logged or sent to the browser — only ever travels in server → Google requests. |
| `HOST` | Host the local server binds to. Default `127.0.0.1`. |
| `PORT` | Port the local server binds to. Default `8787`. |
| `MAPS_TO_REEL_WORK_DIR` | Where session uploads and render jobs are stored. Same default behavior as the CLI's `--work-dir`. |
| `MAPS_TO_REEL_RETENTION_HOURS` | How many hours an idle session/job directory survives before a background cleanup sweep deletes it. Default `6`. |

`.env` is loaded automatically from the current working directory on startup (Node's built-in loader — no extra dependency), and never overrides a variable already set in your real shell environment. You can also just export the variable yourself, e.g. `GOOGLE_MAPS_API_KEY=your-key npx maps-to-reel`.

With a key set, place lookups use the Places API (New) Text Search + Place Details + Photo Media endpoints instead of browser scraping. The key only ever travels in server → Google requests (via the `X-Goog-Api-Key` header, never a URL query param).

## Using the web app

1. **Place** — paste a Google Maps place URL (full `.../maps/place/...`, `?cid=...`, `/maps/search/...`, or a `maps.app.goo.gl` / `goo.gl` short link) and click **Fetch Place**, or click **Skip to Manual Upload**.
2. **Photos** — select/deselect photos, drag to reorder (or use the ↑/↓ buttons), add more local photos.
3. **Customize** — pick 9:16 or 16:9, seconds-per-photo, crossfade/slide transition, which overlay fields to show (with editable text/rating), optional intro/outro caption, and audio (none / ambient tone / upload a track / local TTS narration).
4. **Render** — click **Render MP4**, watch the live progress log, then preview and download the finished video.

## Project layout

```
src/index.ts  Public library API (fetchPlace, renderReel, createApp, startServer, URL parsing)
src/cli.ts    CLI entry point (flag parsing + banner)
src/server/   Express app, URL resolver, Places API + Playwright fetchers, FFmpeg renderer, job tracking/SSE
src/client/   Static dark-themed UI (vanilla TS, bundled with esbuild)
src/shared/   Types shared between server and client
tests/        Vitest unit tests
scripts/      Client build + CLI chmod scripts
work/         Per-session uploads and per-job render output (gitignored, dev checkout only)
```

## Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Run the server directly from TypeScript source (tsx), for development |
| `npm run typecheck` | `tsc --noEmit` across the whole project |
| `npm run build` | Build the library/CLI into `dist/` and bundle the client |
| `npm start` | Run the built server (`dist/server/index.js`) |
| `npm test` | Run the Vitest unit test suite |

## How rendering works

Each photo is rendered to its own small Ken Burns clip first (zoompan fed a single static frame, not a looped/duplicated image stream, so memory stays flat regardless of photo count), composited with a shared transparent overlay PNG (place name/rating/category/address, rendered via headless Chromium from HTML/CSS for crisp, properly-wrapped text). The clips are then combined pairwise, left to right, with one crossfade/slide transition per merge — never all segments in one giant filter graph — and audio is muxed on as a final `-c:v copy` pass. Output is H.264 (`yuv420p`) + AAC with `+faststart`, so it plays back cleanly on mobile and in Instagram/TikTok-style players.

## Limitations

- **Google bot-walling**: on some networks, the zero-key browser fetcher cannot reach a live Google Maps page at all (Google's anti-bot measures on that IP, not a bug in the scraper). The app detects this and surfaces a clear warning instead of hanging or crashing; use Manual Upload to continue.
- The zero-key scraper's selectors target commonly-used (but unofficial) Google Maps DOM class names, which Google can change without notice. Selector misses degrade gracefully (missing fields are reported, not a crash) but may need updating over time.
- Places API responses are capped at 10 photos per place (Google's own limit on this endpoint).
- Each render job's intermediate files (per-photo Ken Burns clips, pairwise-merge clips, overlay/caption PNGs, TTS narration WAV) are deleted automatically once the job finishes — on success and on failure — leaving only `output.mp4`. Session uploads and finished/failed job folders are swept automatically on an hourly timer (and once at startup): anything idle for longer than `MAPS_TO_REEL_RETENTION_HOURS` (default 6) is deleted; an in-progress render is never touched regardless of age.
- TTS narration quality depends entirely on whatever system engine is available (macOS `say` / Linux `espeak-ng`); there's no cloud-quality voice option, by design (free/local only).

## Contributing

Issues and PRs welcome — see [CONTRIBUTING.md](CONTRIBUTING.md) for dev setup and guidelines.

## License

[MIT](LICENSE) © Pranay Mendhe
