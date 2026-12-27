import path from "node:path";
import { mkdir, rm } from "node:fs/promises";
import type { AudioMode, OverlayOptions, TransitionStyle, VideoFormat } from "../../../shared/types.js";
import {
  buildAudioMuxArgs,
  buildPairwiseMergeArgs,
  buildSegmentRenderArgs,
  clampTransitionDuration,
  motionForIndex,
  totalDurationSec,
  type AudioPlan,
  type RenderedSegment,
  type SegmentSpec,
} from "./ffmpegArgs.js";
import { buildCaptionSlideHtml, buildLowerThirdHtml } from "./overlay.js";
import { renderHtmlToPng } from "./overlayRenderer.js";
import { runFfmpeg, type FfmpegProgress } from "./ffmpegRunner.js";
import { detectTtsEngine, synthesizeSpeech } from "./tts.js";

const FPS = 30;
const TRANSITION_DURATION_SEC = 0.6;
const CAPTION_SLIDE_DURATION_SEC = 2.2;

export function resolveFormatDims(format: VideoFormat): { width: number; height: number } {
  return format === "vertical" ? { width: 1080, height: 1920 } : { width: 1920, height: 1080 };
}

export interface RenderJobInput {
  jobDir: string;
  photoPaths: string[];
  format: VideoFormat;
  secondsPerPhoto: number;
  transition: TransitionStyle;
  overlay: OverlayOptions;
  audioMode: AudioMode;
  audioFilePath?: string;
  ttsScript?: string;
}

export interface RenderJobResult {
  outputPath: string;
  durationSec: number;
  warnings: string[];
}

export interface RenderJobCallbacks {
  onProgress?: (stage: "preparing" | "overlay" | "rendering" | "muxing" | "done", progress: number, message: string) => void;
}

function needsOverlay(overlay: OverlayOptions): boolean {
  return overlay.showName || overlay.showRatingBadge || overlay.showCategory || overlay.showAddress;
}

/**
 * Removes every intermediate render artifact (per-segment Ken Burns clips,
 * pairwise-merge clips, the overlay/caption PNGs, and any TTS narration
 * WAV), leaving only jobDir/output.mp4 (if it was produced). Called in a
 * `finally` block so it runs on both success and failure — a failed render
 * would otherwise leave partial segment/merge clips on disk forever.
 */
async function cleanupIntermediateFiles(jobDir: string): Promise<void> {
  await rm(path.join(jobDir, "segments"), { recursive: true, force: true }).catch(() => {});
  for (const fileName of ["overlay.png", "intro.png", "outro.png", "narration.wav"]) {
    await rm(path.join(jobDir, fileName), { force: true }).catch(() => {});
  }
}

async function resolveAudioPlan(
  input: RenderJobInput,
  durationSec: number,
  warnings: string[],
): Promise<AudioPlan> {
  if (input.audioMode === "none") return { kind: "silence" };
  if (input.audioMode === "ambient") return { kind: "ambient" };
  if (input.audioMode === "upload") {
    if (!input.audioFilePath) {
      warnings.push("No audio file was provided; falling back to silence.");
      return { kind: "silence" };
    }
    return { kind: "file", path: input.audioFilePath, fadeInSec: 1, fadeOutSec: Math.min(1.5, durationSec / 4) };
  }
  // tts
  const engine = await detectTtsEngine();
  if (!engine || !input.ttsScript?.trim()) {
    warnings.push(
      !engine
        ? "No local TTS engine found (macOS 'say' or Linux 'espeak-ng'/'espeak'); narration was skipped."
        : "No narration script was provided; narration was skipped.",
    );
    return { kind: "silence" };
  }
  const narrationPath = path.join(input.jobDir, "narration.wav");
  try {
    await synthesizeSpeech(engine, input.ttsScript, narrationPath);
    return { kind: "file", path: narrationPath, fadeInSec: 0.5, fadeOutSec: Math.min(1, durationSec / 4) };
  } catch (e) {
    warnings.push(`TTS synthesis failed (${(e as Error).message}); narration was skipped.`);
    return { kind: "silence" };
  }
}

export async function runRenderJob(
  input: RenderJobInput,
  callbacks: RenderJobCallbacks = {},
): Promise<RenderJobResult> {
  try {
    return await runRenderJobInner(input, callbacks);
  } finally {
    await cleanupIntermediateFiles(input.jobDir);
  }
}

async function runRenderJobInner(
  input: RenderJobInput,
  callbacks: RenderJobCallbacks,
): Promise<RenderJobResult> {
  const warnings: string[] = [];
  if (input.photoPaths.length === 0) {
    throw new Error("At least one photo is required to render a video");
  }

  callbacks.onProgress?.("preparing", 0.02, "Preparing render plan");
  const { width, height } = resolveFormatDims(input.format);

  callbacks.onProgress?.("overlay", 0.05, "Generating overlay graphics");
  const overlayOn = needsOverlay(input.overlay);
  let overlayImagePath: string | undefined;
  if (overlayOn) {
    overlayImagePath = path.join(input.jobDir, "overlay.png");
    const html = buildLowerThirdHtml({
      width,
      height,
      showName: input.overlay.showName,
      showRatingBadge: input.overlay.showRatingBadge,
      showCategory: input.overlay.showCategory,
      showAddress: input.overlay.showAddress,
      name: input.overlay.name,
      category: input.overlay.category,
      address: input.overlay.address,
      rating: input.overlay.rating,
      reviewCount: input.overlay.reviewCount,
    });
    await renderHtmlToPng({ html, width, height, outputPath: overlayImagePath, transparent: true });
  }

  const segments: SegmentSpec[] = [];

  if (input.overlay.introCaption.trim()) {
    const introPath = path.join(input.jobDir, "intro.png");
    await renderHtmlToPng({
      html: buildCaptionSlideHtml({ width, height, text: input.overlay.introCaption }),
      width,
      height,
      outputPath: introPath,
      transparent: false,
    });
    segments.push({ imagePath: introPath, durationSec: CAPTION_SLIDE_DURATION_SEC, motion: "static", overlay: false });
  }

  input.photoPaths.forEach((photoPath, i) => {
    segments.push({
      imagePath: photoPath,
      durationSec: input.secondsPerPhoto,
      motion: motionForIndex(i),
      overlay: overlayOn,
    });
  });

  if (input.overlay.outroCaption.trim()) {
    const outroPath = path.join(input.jobDir, "outro.png");
    await renderHtmlToPng({
      html: buildCaptionSlideHtml({ width, height, text: input.overlay.outroCaption }),
      width,
      height,
      outputPath: outroPath,
      transparent: false,
    });
    segments.push({ imagePath: outroPath, durationSec: CAPTION_SLIDE_DURATION_SEC, motion: "static", overlay: false });
  }

  const durationSec = totalDurationSec({ segments, transitionDurationSec: TRANSITION_DURATION_SEC });

  // --- Phase 1: render each segment's Ken Burns clip ONE AT A TIME. ---
  // Running these sequentially (not as parallel branches of one giant
  // filter_complex graph) keeps peak memory bounded to a single segment's
  // footprint regardless of how many photos are in the slideshow.
  const segmentsDir = path.join(input.jobDir, "segments");
  await mkdir(segmentsDir, { recursive: true });

  const renderedSegments: RenderedSegment[] = [];
  for (let i = 0; i < segments.length; i++) {
    const segment = segments[i]!;
    const segmentOutputPath = path.join(segmentsDir, `seg-${String(i).padStart(2, "0")}.mp4`);
    const args = buildSegmentRenderArgs({
      segment,
      width,
      height,
      fps: FPS,
      overlayImagePath: segment.overlay ? overlayImagePath : undefined,
      outputPath: segmentOutputPath,
    });

    const baseProgress = 0.1 + (i / segments.length) * 0.6;
    const stepProgress = 0.6 / segments.length;
    callbacks.onProgress?.(
      "rendering",
      baseProgress,
      `Rendering photo ${i + 1} of ${segments.length} (Ken Burns)`,
    );
    await runFfmpeg(args, {
      onProgress: (p: FfmpegProgress) => {
        const frac = segment.durationSec > 0 ? Math.min(1, p.outTimeSec / segment.durationSec) : 0;
        callbacks.onProgress?.(
          "rendering",
          baseProgress + frac * stepProgress,
          `Rendering photo ${i + 1} of ${segments.length} (Ken Burns)`,
        );
      },
    });
    renderedSegments.push({ videoPath: segmentOutputPath, durationSec: segment.durationSec, motion: segment.motion });
  }

  // --- Phase 2: combine the small pre-rendered clips ONE PAIR AT A TIME. ---
  // Merging left-to-right (acc = xfade(acc, next)) instead of handing all N
  // clips to one filter_complex keeps exactly 2 decode branches open at any
  // moment, so peak memory stays flat no matter how many photos there are.
  const transitionDur = clampTransitionDuration(segments, TRANSITION_DURATION_SEC);
  let accPath = renderedSegments[0]!.videoPath;
  let accDuration = renderedSegments[0]!.durationSec;

  for (let i = 1; i < renderedSegments.length; i++) {
    const next = renderedSegments[i]!;
    const mergeOutputPath = path.join(segmentsDir, `merge-${String(i).padStart(2, "0")}.mp4`);
    const baseProgress = 0.7 + ((i - 1) / Math.max(1, renderedSegments.length - 1)) * 0.2;
    callbacks.onProgress?.("rendering", baseProgress, `Combining clip ${i + 1} of ${renderedSegments.length}`);

    await runFfmpeg(
      buildPairwiseMergeArgs({
        mainVideoPath: accPath,
        mainDurationSec: accDuration,
        nextVideoPath: next.videoPath,
        nextMotion: next.motion,
        transition: input.transition,
        transitionDurationSec: transitionDur,
        outputPath: mergeOutputPath,
      }),
      {},
    );

    accPath = mergeOutputPath;
    accDuration = accDuration + next.durationSec - transitionDur;
  }

  // --- Phase 3: mux audio onto the combined (video-only) clip. `-c:v copy` means ---
  // this step never touches a video frame — it only decodes/filters audio.
  const audio = await resolveAudioPlan(input, durationSec, warnings);
  const outputPath = path.join(input.jobDir, "output.mp4");

  callbacks.onProgress?.("rendering", 0.9, "Adding audio");
  await runFfmpeg(
    buildAudioMuxArgs({ videoPath: accPath, durationSec, audio, outputPath }),
    {
      onProgress: (p: FfmpegProgress) => {
        const frac = durationSec > 0 ? Math.min(1, p.outTimeSec / durationSec) : 0;
        callbacks.onProgress?.("rendering", 0.9 + frac * 0.07, `Finalizing audio... ${Math.round(frac * 100)}%`);
      },
    },
  );

  callbacks.onProgress?.("muxing", 0.97, "Finalizing MP4");

  // Deliberately NOT emitting a "done" progress event here: the caller
  // (the render route) is the sole owner of the terminal "done" transition,
  // since only it can attach downloadUrl/outputPath once this promise
  // resolves. Emitting "done" from both places raced in testing — the SSE
  // stream closed on whichever "done" arrived first, which was sometimes
  // this one (lacking downloadUrl), stranding the client with no video URL.
  return { outputPath, durationSec, warnings };
}
