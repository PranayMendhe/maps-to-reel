import { describe, it, expect, afterEach } from "vitest";
import { mkdtemp, rm, readdir, access } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { runRenderJob } from "../src/server/lib/render/renderJob.js";

async function exists(p: string): Promise<boolean> {
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
}

async function makeTestJpeg(destPath: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const p = spawn("ffmpeg", [
      "-y", "-f", "lavfi", "-i", "color=c=0x3a7d44:s=320x240:d=1",
      "-frames:v", "1", destPath,
    ]);
    p.on("error", reject);
    p.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code}`))));
  });
}

const baseOverlay = {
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

describe("runRenderJob intermediate-file cleanup", () => {
  let jobDir: string;

  afterEach(async () => {
    if (jobDir) await rm(jobDir, { recursive: true, force: true });
  });

  it("removes segments/ and overlay assets after a SUCCESSFUL render, keeping only output.mp4", async () => {
    jobDir = await mkdtemp(path.join(tmpdir(), "cleanup-success-"));
    const photoPath = path.join(jobDir, "photo.jpg");
    await makeTestJpeg(photoPath);

    const result = await runRenderJob({
      jobDir,
      photoPaths: [photoPath, photoPath],
      format: "vertical",
      secondsPerPhoto: 1,
      transition: "crossfade",
      overlay: baseOverlay,
      audioMode: "none",
    });

    expect(await exists(result.outputPath)).toBe(true);
    expect(await exists(path.join(jobDir, "segments"))).toBe(false);

    const remaining = await readdir(jobDir);
    expect(remaining).toEqual(["output.mp4", "photo.jpg"]);
  }, 30000);

  it("removes segments/ even after a FAILED render (partial intermediate files)", async () => {
    jobDir = await mkdtemp(path.join(tmpdir(), "cleanup-failure-"));
    const goodPhoto = path.join(jobDir, "good.jpg");
    await makeTestJpeg(goodPhoto);
    const missingPhoto = path.join(jobDir, "does-not-exist.jpg");

    await expect(
      runRenderJob({
        jobDir,
        // First segment renders fine (creating segments/seg-00.mp4) before
        // the second one fails on a nonexistent input file.
        photoPaths: [goodPhoto, missingPhoto],
        format: "vertical",
        secondsPerPhoto: 1,
        transition: "crossfade",
        overlay: baseOverlay,
        audioMode: "none",
      }),
    ).rejects.toThrow();

    expect(await exists(path.join(jobDir, "segments"))).toBe(false);
    expect(await exists(path.join(jobDir, "output.mp4"))).toBe(false);
  }, 30000);

  it("removes the TTS narration WAV after render even when no engine is available", async () => {
    jobDir = await mkdtemp(path.join(tmpdir(), "cleanup-tts-"));
    const photoPath = path.join(jobDir, "photo.jpg");
    await makeTestJpeg(photoPath);

    await runRenderJob({
      jobDir,
      photoPaths: [photoPath],
      format: "vertical",
      secondsPerPhoto: 1,
      transition: "crossfade",
      overlay: baseOverlay,
      audioMode: "tts",
      ttsScript: "hello world",
    });

    expect(await exists(path.join(jobDir, "narration.wav"))).toBe(false);
    expect(await exists(path.join(jobDir, "segments"))).toBe(false);
  }, 30000);
});
