import { describe, it, expect, afterAll } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { buildSegmentRenderArgs, buildPairwiseMergeArgs } from "../src/server/lib/render/ffmpegArgs.js";
import { runFfmpeg, runFfprobeJson } from "../src/server/lib/render/ffmpegRunner.js";

// Regression test for a real review finding: ffprobe reported pix_fmt
// "yuvj420p" (full-range) on actual rendered output even though the code
// requested -pix_fmt yuv420p — libx264 was carrying through the full-range
// tag JPEG photos decode with. This runs REAL ffmpeg (not just checking the
// argv strings) because that's the only way to catch it: the bug was in
// ffmpeg's/libx264's behavior, not in a typo in our arg list.

function findFfmpeg(): Promise<boolean> {
  return new Promise((resolve) => {
    const p = spawn("ffmpeg", ["-version"], { stdio: "ignore" });
    p.on("error", () => resolve(false));
    p.on("close", (code) => resolve(code === 0));
  });
}

describe("pixel format of real rendered output", () => {
  let dir: string;

  afterAll(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it("reports exactly yuv420p (limited range) via ffprobe, not yuvj420p, at every encode stage", async () => {
    if (!(await findFfmpeg())) {
      console.warn("ffmpeg not found on PATH; skipping real-render pixel format test");
      return;
    }

    dir = await mkdtemp(path.join(tmpdir(), "pixfmt-test-"));
    const photoPath = path.join(dir, "photo.jpg");

    // A camera/phone JPEG decodes full-range by default — this is exactly
    // the input shape that triggered the original bug.
    await new Promise<void>((resolve, reject) => {
      const p = spawn("ffmpeg", [
        "-y", "-f", "lavfi", "-i", "color=c=0x3a7d44:s=640x480:d=1",
        "-frames:v", "1", photoPath,
      ]);
      p.on("error", reject);
      p.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code}`))));
    });

    const seg1Path = path.join(dir, "seg1.mp4");
    const seg2Path = path.join(dir, "seg2.mp4");
    await runFfmpeg(
      buildSegmentRenderArgs({
        segment: { imagePath: photoPath, durationSec: 1, motion: "zoom-in", overlay: false },
        width: 320,
        height: 568,
        fps: 24,
        outputPath: seg1Path,
      }),
    );
    await runFfmpeg(
      buildSegmentRenderArgs({
        segment: { imagePath: photoPath, durationSec: 1, motion: "pan-left", overlay: false },
        width: 320,
        height: 568,
        fps: 24,
        outputPath: seg2Path,
      }),
    );

    const seg1Probe = await runFfprobeJson(seg1Path);
    expect(seg1Probe.streams[0].pix_fmt).toBe("yuv420p");
    expect(seg1Probe.streams[0].color_range).toBe("tv");

    const mergedPath = path.join(dir, "merged.mp4");
    await runFfmpeg(
      buildPairwiseMergeArgs({
        mainVideoPath: seg1Path,
        mainDurationSec: 1,
        nextVideoPath: seg2Path,
        nextMotion: "pan-left",
        transition: "crossfade",
        transitionDurationSec: 0.3,
        outputPath: mergedPath,
      }),
    );

    const mergedProbe = await runFfprobeJson(mergedPath);
    const videoStream = mergedProbe.streams.find((s: { codec_type: string }) => s.codec_type === "video");
    expect(videoStream.pix_fmt).toBe("yuv420p");
    expect(videoStream.color_range).toBe("tv");
  }, 30000);

  it("stays yuv420p + tv range when an overlay PNG is composited in (regression: blending an untagged RGBA overlay reset the range to 'unspecified')", async () => {
    if (!(await findFfmpeg())) {
      console.warn("ffmpeg not found on PATH; skipping real-render pixel format test");
      return;
    }

    const overlayDir = await mkdtemp(path.join(tmpdir(), "pixfmt-overlay-test-"));
    const photoPath = path.join(overlayDir, "photo.jpg");
    const overlayPath = path.join(overlayDir, "overlay.png");

    await new Promise<void>((resolve, reject) => {
      const p = spawn("ffmpeg", [
        "-y", "-f", "lavfi", "-i", "color=c=0x3a7d44:s=640x480:d=1",
        "-frames:v", "1", photoPath,
      ]);
      p.on("error", reject);
      p.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code}`))));
    });
    await new Promise<void>((resolve, reject) => {
      // A transparent RGBA PNG, same as overlayRenderer.ts produces — carries
      // no color-range tag of its own, which is exactly what triggered the bug.
      const p = spawn("ffmpeg", [
        "-y", "-f", "lavfi", "-i", "color=c=white@0.5:s=640x480:d=1",
        "-pix_fmt", "rgba", "-frames:v", "1", overlayPath,
      ]);
      p.on("error", reject);
      p.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code}`))));
    });

    const outputPath = path.join(overlayDir, "seg-overlay.mp4");
    await runFfmpeg(
      buildSegmentRenderArgs({
        segment: { imagePath: photoPath, durationSec: 1, motion: "zoom-in", overlay: true },
        width: 320,
        height: 568,
        fps: 24,
        overlayImagePath: overlayPath,
        outputPath,
      }),
    );

    const probe = await runFfprobeJson(outputPath);
    expect(probe.streams[0].pix_fmt).toBe("yuv420p");
    expect(probe.streams[0].color_range).toBe("tv");

    await rm(overlayDir, { recursive: true, force: true });
  }, 30000);

  it("stays yuv420p + tv range for a PNG-sourced caption slide with 'static' motion (regression: scale's out_range is a no-op on RGB-family input without an explicit out_color_matrix)", async () => {
    if (!(await findFfmpeg())) {
      console.warn("ffmpeg not found on PATH; skipping real-render pixel format test");
      return;
    }

    // This reproduces the REAL verification-run failure: intro/outro caption
    // slides are opaque RGB PNGs (via overlayRenderer.ts/buildCaptionSlideHtml)
    // rendered with motion: "static" — unlike every other segment, which is
    // either a JPEG photo or a motion that isn't "static". JPEG decodes
    // directly into a YUV family pix_fmt, which is why this gap only showed
    // up for caption slides and went unnoticed in the photo-only tests above.
    const captionDir = await mkdtemp(path.join(tmpdir(), "pixfmt-caption-test-"));
    const captionPngPath = path.join(captionDir, "caption.png");

    await new Promise<void>((resolve, reject) => {
      const p = spawn("ffmpeg", [
        "-y", "-f", "lavfi", "-i", "color=white@0.9:s=640x480:d=1",
        "-pix_fmt", "rgb24", "-frames:v", "1", captionPngPath,
      ]);
      p.on("error", reject);
      p.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code}`))));
    });

    const outputPath = path.join(captionDir, "caption-seg.mp4");
    await runFfmpeg(
      buildSegmentRenderArgs({
        segment: { imagePath: captionPngPath, durationSec: 1, motion: "static", overlay: false },
        width: 320,
        height: 568,
        fps: 24,
        outputPath,
      }),
    );

    const probe = await runFfprobeJson(outputPath);
    expect(probe.streams[0].pix_fmt).toBe("yuv420p");
    expect(probe.streams[0].color_range).toBe("tv");

    await rm(captionDir, { recursive: true, force: true });
  }, 30000);
});
