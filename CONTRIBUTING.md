# Contributing to maps-to-reel

Thanks for considering a contribution! This is a small, local-first project — issues and PRs are welcome.

## Dev setup

```bash
git clone https://github.com/PranayMendhe/maps-to-reel.git
cd maps-to-reel
npm install
npx playwright install chromium
```

You'll also need [FFmpeg](https://ffmpeg.org/) (`ffmpeg`/`ffprobe`) on your `PATH`.

Run the app directly from TypeScript source (no build step):

```bash
npm run dev
```

## Commands

| Command | Description |
| --- | --- |
| `npm run dev` | Run the server from source (tsx), for development |
| `npm run typecheck` | `tsc --noEmit` across the whole project |
| `npm run build` | Build the library/CLI (`dist/`) and bundle the client |
| `npm test` | Run the Vitest unit/integration test suite |
| `npm start` | Run the built server (`npm run build` first) |

## Before opening a PR

- Run `npm run typecheck`, `npm test`, and `npm run build` — all three must pass.
- Keep changes focused; avoid unrelated refactors in the same PR.
- Add or update tests for any behavior change.
- Don't commit secrets, API keys, or anything under `work/`/`.env` (already gitignored).

## Reporting issues

Open a GitHub issue with repro steps. If it's related to the zero-key browser fetcher, note that Google's bot-wall behavior varies by network/IP, so include what you observed (HTTP status, console output) rather than just "it didn't work."

## License

By contributing, you agree your contributions are licensed under the project's [MIT license](LICENSE).
