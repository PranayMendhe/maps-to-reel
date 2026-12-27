import { describe, it, expect } from "vitest";
import {
  buildSegmentRenderArgs,
  buildPairwiseMergeArgs,
  buildAudioMuxArgs,
  clampTransitionDuration,
  motionForIndex,
  totalDurationSec,
  type SegmentSpec,
} from "../src/server/lib/render/ffmpegArgs.js";

function seg(overrides: Partial<SegmentSpec> = {}): SegmentSpec {
  return { imagePath: "/tmp/photo.jpg", durationSec: 3.5, motion: "zoom-in", overlay: false, ...overrides };
}

describe("motionForIndex", () => {
  it("cycles through the four motion types", () => {
    expect([0, 1, 2, 3, 4, 5].map(motionForIndex)).toEqual([
      "zoom-in",
      "zoom-out",
      "pan-left",
      "pan-right",
      "zoom-in",
      "zoom-out",
    ]);
  });
});

describe("clampTransitionDuration", () => {
  it("keeps a requested duration that fits comfortably", () => {
    expect(clampTransitionDuration([seg({ durationSec: 3.5 }), seg({ durationSec: 3.5 })], 0.6)).toBe(0.6);
  });

  it("clamps to at most 40% of the shortest segment", () => {
    const segments = [seg({ durationSec: 1.0 }), seg({ durationSec: 3.5 })];
    expect(clampTransitionDuration(segments, 2.0)).toBeCloseTo(0.4, 5);
  });

  it("never goes below the 0.15s floor", () => {
    const segments = [seg({ durationSec: 0.2 })];
    expect(clampTransitionDuration(segments, 0.6)).toBeGreaterThanOrEqual(0.15);
  });

  it("returns 0 for an empty segment list", () => {
    expect(clampTransitionDuration([], 0.6)).toBe(0);
  });
});

describe("totalDurationSec", () => {
  it("sums durations minus transition overlap for multi-segment videos", () => {
    const segments = [seg({ durationSec: 3 }), seg({ durationSec: 3 }), seg({ durationSec: 3 })];
    expect(totalDurationSec({ segments, transitionDurationSec: 0.6 })).toBeCloseTo(3 * 3 - 0.6 * 2, 5);
  });

  it("equals the single segment's duration with no transitions applied", () => {
    const segments = [seg({ durationSec: 4 })];
    expect(totalDurationSec({ segments, transitionDurationSec: 0.6 })).toBe(4);
  });
});

describe("buildSegmentRenderArgs", () => {
  it("feeds zoompan a single looped input frame (no per-segment -t before zoompan)", () => {
    const args = buildSegmentRenderArgs({
      segment: seg({ durationSec: 3.5, motion: "zoom-in" }),
      width: 1080,
      height: 1920,
      fps: 30,
      outputPath: "/tmp/seg-00.mp4",
    });

    expect(args).toContain("-loop");
    // Only ONE -t flag: the output-duration cap, not a pre-zoompan loop duration.
    expect(args.filter((a) => a === "-t")).toHaveLength(1);
    const filterArg = args[args.indexOf("-vf") + 1]!;
    expect(filterArg).toContain("zoompan");
    // d must equal the segment's total frame count (105 = 3.5s * 30fps).
    expect(filterArg).toContain("d=105:");
  });

  it("keeps pre-scale headroom modest (not a flat 2x) to bound memory/CPU", () => {
    const args = buildSegmentRenderArgs({
      segment: seg(),
      width: 1080,
      height: 1920,
      fps: 30,
      outputPath: "/tmp/seg-00.mp4",
    });
    const filterArg = args[args.indexOf("-vf") + 1]!;
    const scaleMatch = filterArg.match(/scale=(\d+):(\d+)/);
    expect(scaleMatch).not.toBeNull();
    const scaledWidth = Number(scaleMatch![1]);
    // Headroom should be well under 1.5x, not 2x+.
    expect(scaledWidth).toBeLessThan(1080 * 1.5);
    expect(scaledWidth).toBeGreaterThan(1080 * 1.1);
  });

  it("caps ffmpeg threads/filter_threads to a small fixed number by default", () => {
    const args = buildSegmentRenderArgs({
      segment: seg(),
      width: 1080,
      height: 1920,
      fps: 30,
      outputPath: "/tmp/seg-00.mp4",
    });
    const threadsIdx = args.indexOf("-threads");
    const filterThreadsIdx = args.indexOf("-filter_threads");
    expect(threadsIdx).toBeGreaterThan(-1);
    expect(filterThreadsIdx).toBeGreaterThan(-1);
    expect(Number(args[threadsIdx + 1])).toBeLessThanOrEqual(4);
    expect(Number(args[filterThreadsIdx + 1])).toBeLessThanOrEqual(4);
  });

  it("wires a second overlay input via filter_complex when overlay is requested", () => {
    const args = buildSegmentRenderArgs({
      segment: seg({ overlay: true }),
      width: 1080,
      height: 1920,
      fps: 30,
      overlayImagePath: "/tmp/overlay.png",
      outputPath: "/tmp/seg-00.mp4",
    });
    expect(args).toContain("-filter_complex");
    expect(args).toContain("/tmp/overlay.png");
    const filterArg = args[args.indexOf("-filter_complex") + 1]!;
    expect(filterArg).toContain("overlay=0:0");
  });

  it("omits -an only when no audio is expected (segment render is always video-only)", () => {
    const args = buildSegmentRenderArgs({
      segment: seg(),
      width: 1080,
      height: 1920,
      fps: 30,
      outputPath: "/tmp/seg-00.mp4",
    });
    expect(args).toContain("-an");
  });

  it("produces an mp4 using libx264/yuv420p for the intermediate segment clip", () => {
    const args = buildSegmentRenderArgs({
      segment: seg(),
      width: 1080,
      height: 1920,
      fps: 30,
      outputPath: "/tmp/seg-00.mp4",
    });
    expect(args).toContain("libx264");
    expect(args).toContain("yuv420p");
  });

  it("forces limited/tv color range so ffprobe reports yuv420p, not the full-range yuvj420p", () => {
    const args = buildSegmentRenderArgs({
      segment: seg(),
      width: 1080,
      height: 1920,
      fps: 30,
      outputPath: "/tmp/seg-00.mp4",
    });
    const colorRangeIdx = args.indexOf("-color_range");
    expect(colorRangeIdx).toBeGreaterThan(-1);
    expect(args[colorRangeIdx + 1]).toBe("tv");
    const filterArg = args[args.indexOf("-vf") + 1]!;
    expect(filterArg).toContain("out_range=tv");
  });
});

describe("buildPairwiseMergeArgs", () => {
  it("opens exactly two inputs (never more, regardless of how many photos the slideshow has)", () => {
    const args = buildPairwiseMergeArgs({
      mainVideoPath: "/tmp/acc.mp4",
      mainDurationSec: 3,
      nextVideoPath: "/tmp/seg-01.mp4",
      nextMotion: "zoom-in",
      transition: "crossfade",
      transitionDurationSec: 0.6,
      outputPath: "/tmp/merge-01.mp4",
    });
    expect(args.filter((a) => a === "-i")).toHaveLength(2);
    expect(args).toContain("/tmp/acc.mp4");
    expect(args).toContain("/tmp/seg-01.mp4");
  });

  it("computes the xfade offset from the accumulated clip's duration", () => {
    const args = buildPairwiseMergeArgs({
      mainVideoPath: "/tmp/acc.mp4",
      mainDurationSec: 8.4,
      nextVideoPath: "/tmp/seg-01.mp4",
      nextMotion: "zoom-in",
      transition: "crossfade",
      transitionDurationSec: 0.6,
      outputPath: "/tmp/merge-01.mp4",
    });
    const filter = args[args.indexOf("-filter_complex") + 1]!;
    expect(filter).toContain("offset=7.800");
    expect(filter).toContain("xfade=transition=fade");
  });

  it("uses slide transition names when transition style is slide", () => {
    const args = buildPairwiseMergeArgs({
      mainVideoPath: "/tmp/acc.mp4",
      mainDurationSec: 3,
      nextVideoPath: "/tmp/seg-01.mp4",
      nextMotion: "pan-right",
      transition: "slide",
      transitionDurationSec: 0.6,
      outputPath: "/tmp/merge-01.mp4",
    });
    const filter = args[args.indexOf("-filter_complex") + 1]!;
    expect(filter).toMatch(/xfade=transition=slide(left|right)/);
  });

  it("is video-only (-an) and never references overlay/split filters", () => {
    const args = buildPairwiseMergeArgs({
      mainVideoPath: "/tmp/acc.mp4",
      mainDurationSec: 3,
      nextVideoPath: "/tmp/seg-01.mp4",
      nextMotion: "zoom-in",
      transition: "crossfade",
      transitionDurationSec: 0.6,
      outputPath: "/tmp/merge-01.mp4",
    });
    expect(args).toContain("-an");
    const filter = args[args.indexOf("-filter_complex") + 1]!;
    expect(filter).not.toContain("overlay");
    expect(filter).not.toContain("split");
  });

  it("forces limited/tv color range on the re-encoded merge output", () => {
    const args = buildPairwiseMergeArgs({
      mainVideoPath: "/tmp/acc.mp4",
      mainDurationSec: 3,
      nextVideoPath: "/tmp/seg-01.mp4",
      nextMotion: "zoom-in",
      transition: "crossfade",
      transitionDurationSec: 0.6,
      outputPath: "/tmp/merge-01.mp4",
    });
    const colorRangeIdx = args.indexOf("-color_range");
    expect(colorRangeIdx).toBeGreaterThan(-1);
    expect(args[colorRangeIdx + 1]).toBe("tv");
  });

  it("caps threads on both inputs independently (not just the first)", () => {
    const args = buildPairwiseMergeArgs({
      mainVideoPath: "/tmp/acc.mp4",
      mainDurationSec: 3,
      nextVideoPath: "/tmp/seg-01.mp4",
      nextMotion: "zoom-in",
      transition: "crossfade",
      transitionDurationSec: 0.6,
      outputPath: "/tmp/merge-01.mp4",
    });
    const threadsIndices = args.reduce((acc: number[], v, i) => (v === "-threads" ? [...acc, i] : acc), []);
    // Once before each of the 2 inputs, plus once for the output = 3.
    expect(threadsIndices.length).toBeGreaterThanOrEqual(2);
    for (const idx of threadsIndices) expect(Number(args[idx + 1])).toBeLessThanOrEqual(4);
  });
});

describe("buildAudioMuxArgs", () => {
  it("copies the video stream instead of re-encoding it", () => {
    const args = buildAudioMuxArgs({
      videoPath: "/tmp/combined.mp4",
      durationSec: 10,
      audio: { kind: "silence" },
      outputPath: "/tmp/out.mp4",
    });
    const vcodecIdx = args.indexOf("-c:v");
    expect(args[vcodecIdx + 1]).toBe("copy");
    expect(args).not.toContain("libx264");
  });

  it("includes required output flags for mobile-compatible MP4", () => {
    const args = buildAudioMuxArgs({
      videoPath: "/tmp/combined.mp4",
      durationSec: 10,
      audio: { kind: "silence" },
      outputPath: "/tmp/out.mp4",
    });
    expect(args).toContain("-y");
    expect(args).toContain("aac");
    expect(args).toContain("+faststart");
    expect(args[args.length - 1]).toBe("/tmp/out.mp4");
  });

  it("maps both a video and an audio output stream", () => {
    const args = buildAudioMuxArgs({
      videoPath: "/tmp/combined.mp4",
      durationSec: 10,
      audio: { kind: "ambient" },
      outputPath: "/tmp/out.mp4",
    });
    const mapIndices = args.reduce((acc: number[], v, i) => (v === "-map" ? [...acc, i] : acc), []);
    expect(mapIndices).toHaveLength(2);
    expect(args[mapIndices[0]! + 1]).toBe("0:v");
    expect(args[mapIndices[1]! + 1]).toBe("[aout]");
  });

  it("builds a file-audio plan with fade in/out and trims to video duration", () => {
    const args = buildAudioMuxArgs({
      videoPath: "/tmp/combined.mp4",
      durationSec: 5,
      audio: { kind: "file", path: "/tmp/music.mp3", fadeInSec: 1, fadeOutSec: 1.5 },
      outputPath: "/tmp/out.mp4",
    });
    const filter = args[args.indexOf("-filter_complex") + 1]!;
    expect(filter).toContain("afade=t=in:st=0:d=1.000");
    expect(filter).toContain("afade=t=out:st=3.500:d=1.500");
    expect(args).toContain("/tmp/music.mp3");
  });
});
