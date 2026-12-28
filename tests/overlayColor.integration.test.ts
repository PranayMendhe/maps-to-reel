import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { buildSegmentRenderArgs, buildPairwiseMergeArgs } from "../src/server/lib/render/ffmpegArgs.js";
import { runFfmpeg } from "../src/server/lib/render/ffmpegRunner.js";

// Regression test for photos changing color when the info overlay was on:
// the composited frames carried no colorspace, so the scale after the overlay
// assumed BT.601 and converted them to BT.709 a second time. The tag checks in
// pixelFormat.integration.test.ts can't see that, so this decodes real pixels.

const WIDTH = 320;
const HEIGHT = 568;
const PHOTO: Rgb = [200, 50, 20]; // saturated: greys look the same in either matrix
const PANEL: Rgb = [20, 160, 60];
// Covers JPEG/H.264/chroma rounding (up to 6 per channel); the bug was off by 19.
const TOLERANCE = 10;

type Rgb = [number, number, number];

const hex = (rgb: Rgb) => `0x${Buffer.from(rgb).toString("hex")}`;
const ffmpeg = (args: string[]) => execFileSync("ffmpeg", ["-v", "error", "-y", ...args]);

/** Decodes one pixel of the first frame as a BT.709 limited-range player would. */
function pixelAt(videoPath: string, x: number, y: number): number[] {
  return [
    ...ffmpeg([
      "-i", videoPath, "-frames:v", "1",
      "-vf", `crop=2:2:${x}:${y},scale=in_color_matrix=bt709:in_range=tv,format=rgb24`,
      "-f", "rawvideo", "-",
    ]).subarray(0, 3),
  ];
}

function expectColor(actual: number[], expected: Rgb) {
  const worst = Math.max(...expected.map((channel, i) => Math.abs(channel - actual[i]!)));
  expect(worst, `got rgb(${actual}), want rgb(${expected})`).toBeLessThanOrEqual(TOLERANCE);
}

const hasFfmpeg = spawnSync("ffmpeg", ["-version"], { stdio: "ignore" }).status === 0;

describe.skipIf(!hasFfmpeg)("colors of real rendered output", () => {
  let dir: string;
  let overlayPath: string;

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "overlay-color-test-"));
    overlayPath = path.join(dir, "overlay.png");
    for (const ext of ["jpg", "png"]) {
      ffmpeg(["-f", "lavfi", "-i", `color=${hex(PHOTO)}:s=640x480`, "-frames:v", "1", path.join(dir, `photo.${ext}`)]);
    }
    // Transparent on top, opaque panel on the bottom half, like the real lower third.
    ffmpeg([
      "-f", "lavfi", "-i",
      `color=black@0:s=${WIDTH}x${HEIGHT},format=rgba,` +
        `drawbox=y=${HEIGHT / 2}:h=${HEIGHT / 2}:color=${hex(PANEL)}:t=fill:replace=1`,
      "-frames:v", "1", overlayPath,
    ]);
  });

  afterAll(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it.each([
    { ext: "jpg", overlay: false },
    { ext: "jpg", overlay: true },
    { ext: "png", overlay: false },
    { ext: "png", overlay: true },
  ])("keeps $ext photo colors through render and merge (overlay: $overlay)", async ({ ext, overlay }) => {
    const segmentPath = path.join(dir, `seg-${ext}-${overlay}.mp4`);
    const mergedPath = path.join(dir, `merged-${ext}-${overlay}.mp4`);
    await runFfmpeg(
      buildSegmentRenderArgs({
        segment: { imagePath: path.join(dir, `photo.${ext}`), durationSec: 1, motion: "zoom-in", overlay },
        width: WIDTH,
        height: HEIGHT,
        fps: 24,
        overlayImagePath: overlay ? overlayPath : undefined,
        outputPath: segmentPath,
      }),
    );
    await runFfmpeg(
      buildPairwiseMergeArgs({
        mainVideoPath: segmentPath,
        mainDurationSec: 1,
        nextVideoPath: segmentPath,
        nextMotion: "zoom-in",
        transition: "crossfade",
        transitionDurationSec: 0.3,
        outputPath: mergedPath,
      }),
    );

    for (const video of [segmentPath, mergedPath]) {
      expectColor(pixelAt(video, 100, 100), PHOTO);
      expectColor(pixelAt(video, 100, HEIGHT - 100), overlay ? PANEL : PHOTO);
    }
  }, 30000);
});
