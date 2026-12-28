export type Motion = "zoom-in" | "zoom-out" | "pan-left" | "pan-right" | "static";

export interface SegmentSpec {
  imagePath: string;
  durationSec: number;
  motion: Motion;
  /** Composite the shared lower-third overlay onto this segment. */
  overlay: boolean;
}

export type AudioPlan =
  | { kind: "silence" }
  | { kind: "ambient" }
  | { kind: "file"; path: string; fadeInSec: number; fadeOutSec: number };

const MOTION_CYCLE: Motion[] = ["zoom-in", "zoom-out", "pan-left", "pan-right"];

export function motionForIndex(index: number): Motion {
  return MOTION_CYCLE[index % MOTION_CYCLE.length]!;
}

/** Keeps the transition shorter than the shortest segment, with sane bounds. */
export function clampTransitionDuration(segments: SegmentSpec[], requestedSec: number): number {
  if (segments.length === 0) return 0;
  const minDur = Math.min(...segments.map((s) => s.durationSec));
  return Math.max(0.15, Math.min(requestedSec, minDur * 0.4));
}

export function totalDurationSec(plan: { segments: SegmentSpec[]; transitionDurationSec: number }): number {
  const transitionDur = clampTransitionDuration(plan.segments, plan.transitionDurationSec);
  const sum = plan.segments.reduce((acc, s) => acc + s.durationSec, 0);
  return sum - transitionDur * Math.max(0, plan.segments.length - 1);
}

// Max zoom reached by the zoom-in/zoom-out/pan motions. Kept modest (not a
// flat 2x) so the pre-scale headroom below stays small and bounded.
const MAX_ZOOM = 1.18;
// Pre-scale/crop headroom before zoompan: must be >= MAX_ZOOM so panning
// never reveals an edge, with a small safety margin. Deliberately NOT a
// large multiplier (e.g. 2x) — every extra 0.1x here roughly doubles the
// pixel count (and memory/CPU) of every frame ffmpeg has to touch.
const PRESCALE_FACTOR = 1.22;

// Conservative, fixed thread caps so a render never grabs the whole shared
// host's CPU/memory. ffmpeg's filter threads are the dominant memory cost
// (each thread can hold a full decoded+scaled frame); keeping this low keeps
// peak RSS bounded regardless of how many photos are in the slideshow.
const FFMPEG_THREADS = 2;

// Stamps limited range + BT.709 onto the frames reaching the encoder. This
// only labels pixels (it converts nothing), so it must follow a scale that
// really produced those values. Needed because FFmpeg 6 omits the H.264 color
// range when only `-color_range tv` is given; naming the colorspace too makes
// it write the whole color description, range included.
const COLOR_TAGS = "setparams=range=tv:colorspace=bt709";

function zoomExpr(motion: Motion, totalFrames: number): string {
  const t = `(on/${Math.max(totalFrames - 1, 1)})`;
  switch (motion) {
    case "zoom-in":
      return `1+${MAX_ZOOM - 1}*${t}`;
    case "zoom-out":
      return `${MAX_ZOOM}-${MAX_ZOOM - 1}*${t}`;
    case "pan-left":
    case "pan-right":
      return `${MAX_ZOOM.toFixed(3)}`;
    case "static":
      return "1";
  }
}

function panExprs(motion: Motion, totalFrames: number): { x: string; y: string } {
  const t = `(on/${Math.max(totalFrames - 1, 1)})`;
  const centeredX = "(iw*zoom-ow)/2";
  const centeredY = "(ih*zoom-oh)/2";
  switch (motion) {
    case "pan-left":
      return { x: `(iw*zoom-ow)*(1-${t})`, y: centeredY };
    case "pan-right":
      return { x: `(iw*zoom-ow)*${t}`, y: centeredY };
    case "zoom-in":
    case "zoom-out":
    case "static":
      return { x: centeredX, y: centeredY };
  }
}

export interface SegmentRenderOptions {
  segment: SegmentSpec;
  width: number;
  height: number;
  fps: number;
  overlayImagePath?: string;
  outputPath: string;
  threads?: number;
}

/**
 * Builds the ffmpeg argv for rendering ONE segment to its own small MP4.
 *
 * Crucially this feeds zoompan a single static input frame (`-loop 1 -i`,
 * no per-segment `-t` before zoompan) and sets zoompan's `d` to the full
 * frame count of the segment. zoompan only re-reads the source frame once
 * every `d` output frames, so with `d = totalFrames` the expensive
 * scale/crop upstream of it runs exactly ONCE no matter how long the
 * segment is — instead of once per duplicated frame of a looped stream.
 */
export function buildSegmentRenderArgs(opts: SegmentRenderOptions): string[] {
  const { segment, width, height, fps, outputPath } = opts;
  const threads = opts.threads ?? FFMPEG_THREADS;
  const totalFrames = Math.max(1, Math.round(segment.durationSec * fps));

  const coverW = Math.round(width * PRESCALE_FACTOR);
  const coverH = Math.round(height * PRESCALE_FACTOR);

  const z = zoomExpr(segment.motion, totalFrames);
  const { x, y } = panExprs(segment.motion, totalFrames);

  const kenBurns =
    `scale=${coverW}:${coverH}:force_original_aspect_ratio=increase,` +
    `crop=${coverW}:${coverH},` +
    `zoompan=z='${z}':x='${x}':y='${y}':d=${totalFrames}:s=${width}x${height}:fps=${fps},` +
    // JPEG/PNG photos decode as full-range (0-255); zoompan's internal
    // scaling doesn't reliably carry range metadata through. Explicitly
    // rescale to limited/"tv" range here (cheap: runs on the already-final
    // small output frame, not the oversized pre-crop one) so the encoded
    // stream is unambiguously yuv420p, not the full-range "yuvj420p" variant.
    // out_color_matrix is required alongside out_range: without it, scale
    // treats a range-only request as a no-op for RGB-sourced (PNG) frames —
    // confirmed by direct testing — and silently leaves the range
    // unspecified for exactly the caption-slide/overlay PNGs this app renders.
    `setsar=1,scale=out_range=tv:out_color_matrix=bt709,format=yuv420p,${COLOR_TAGS}`;

  // `-threads` is a PER-INPUT/PER-OUTPUT option in ffmpeg: it resets after
  // each -i, so it must be repeated before every single input (and before
  // the output) to actually cap every decoder/encoder thread pool. Passing
  // it once at the front only limits the first input — every subsequent
  // input silently falls back to ffmpeg's auto thread count (one pool per
  // CPU core), which is how a multi-input render balloons in memory.
  const args: string[] = [
    "-y",
    "-filter_threads", String(threads), // global option: caps simple (-vf) filtergraph threads
    "-filter_complex_threads", String(threads), // global option: caps filter_complex threads
  ];

  args.push("-threads", String(threads), "-loop", "1", "-i", segment.imagePath);
  if (opts.overlayImagePath) {
    args.push("-threads", String(threads), "-loop", "1", "-i", opts.overlayImagePath);
    args.push(
      "-filter_complex",
      // The overlay PNG carries no color-range tag of its own; blending it
      // in resets the "tv" range we just set in kenBurns back to
      // unspecified, so re-tag once more after compositing (out_color_matrix
      // required here too — see the comment on `kenBurns` above).
      `[0:v]${kenBurns}[kb];[kb][1:v]overlay=0:0:format=auto,scale=out_range=tv:out_color_matrix=bt709,format=yuv420p,${COLOR_TAGS}[vout]`,
      "-map",
      "[vout]",
    );
  } else {
    args.push("-vf", kenBurns, "-map", "0:v");
  }
  args.push("-threads", String(threads));

  args.push(
    "-t",
    segment.durationSec.toFixed(3),
    "-r",
    String(fps),
    "-an",
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-pix_fmt",
    "yuv420p",
    "-color_range",
    "tv",
    outputPath,
  );

  return args;
}

export interface RenderedSegment {
  videoPath: string;
  durationSec: number;
  motion: Motion;
}

function xfadeTransitionName(transition: "crossfade" | "slide", motion: Motion): string {
  if (transition === "crossfade") return "fade";
  return motion === "pan-right" ? "slideright" : "slideleft";
}

export interface PairwiseMergeOptions {
  /** The accumulated clip so far (grows by one segment per call). */
  mainVideoPath: string;
  mainDurationSec: number;
  nextVideoPath: string;
  nextMotion: Motion;
  transition: "crossfade" | "slide";
  transitionDurationSec: number;
  outputPath: string;
  threads?: number;
}

/**
 * Merges exactly TWO pre-rendered clips with one xfade transition.
 *
 * `combine segments in a memory-efficient way` means never asking ffmpeg to
 * hold N decode branches open at once waiting their turn in one big
 * xfade chain (that's what blew past 1.8GB+ RSS with 12 photos — ffmpeg's
 * filtergraph scheduler decoded every input eagerly with little
 * backpressure, buffering whole clips while they waited). Reducing N
 * segments pairwise — left-to-right, one xfade at a time, always only 2
 * inputs open — keeps peak memory flat regardless of photo count.
 */
export function buildPairwiseMergeArgs(opts: PairwiseMergeOptions): string[] {
  const threads = opts.threads ?? FFMPEG_THREADS;
  const offset = Math.max(0, opts.mainDurationSec - opts.transitionDurationSec);
  const transitionName = xfadeTransitionName(opts.transition, opts.nextMotion);

  return [
    "-y",
    "-filter_threads", String(threads),
    "-filter_complex_threads", String(threads),
    "-threads", String(threads),
    "-i", opts.mainVideoPath,
    "-threads", String(threads),
    "-i", opts.nextVideoPath,
    "-filter_complex",
    `[0:v][1:v]xfade=transition=${transitionName}:duration=${opts.transitionDurationSec.toFixed(3)}:offset=${offset.toFixed(3)},${COLOR_TAGS}[vout]`,
    "-map", "[vout]",
    "-an",
    "-threads", String(threads),
    "-c:v", "libx264",
    "-preset", "veryfast",
    "-pix_fmt", "yuv420p",
    "-color_range", "tv",
    opts.outputPath,
  ];
}

function buildAudioFilter(
  audio: AudioPlan,
  durationSec: number,
  audioInputIndex: number,
): { inputArgs: string[]; filter: string; outLabel: string } {
  if (audio.kind === "silence") {
    return {
      inputArgs: ["-f", "lavfi", "-t", durationSec.toFixed(3), "-i", "anullsrc=channel_layout=stereo:sample_rate=44100"],
      filter: `[${audioInputIndex}:a]atrim=0:${durationSec.toFixed(3)},asetpts=PTS-STARTPTS[aout]`,
      outLabel: "aout",
    };
  }
  if (audio.kind === "ambient") {
    return {
      inputArgs: ["-f", "lavfi", "-t", durationSec.toFixed(3), "-i", "sine=frequency=174:sample_rate=44100"],
      filter:
        `[${audioInputIndex}:a]volume=0.05,` +
        `afade=t=in:st=0:d=2,afade=t=out:st=${Math.max(0, durationSec - 2).toFixed(3)}:d=2,` +
        `atrim=0:${durationSec.toFixed(3)},asetpts=PTS-STARTPTS[aout]`,
      outLabel: "aout",
    };
  }
  const fadeOutStart = Math.max(0, durationSec - audio.fadeOutSec);
  return {
    inputArgs: ["-i", audio.path],
    filter:
      `[${audioInputIndex}:a]atrim=0:${durationSec.toFixed(3)},asetpts=PTS-STARTPTS,` +
      `afade=t=in:st=0:d=${audio.fadeInSec.toFixed(3)},` +
      `afade=t=out:st=${fadeOutStart.toFixed(3)}:d=${audio.fadeOutSec.toFixed(3)}[aout]`,
    outLabel: "aout",
  };
}

export interface AudioMuxOptions {
  /** The fully-combined, video-only clip (output of the last pairwise merge, or the sole segment). */
  videoPath: string;
  durationSec: number;
  audio: AudioPlan;
  outputPath: string;
  threads?: number;
}

/**
 * Final step: mux audio onto the already-combined video. Uses `-c:v copy`
 * (no re-encode) since the video was already finalized by the last xfade
 * merge — this step only ever has to decode/filter one short lavfi/audio
 * stream, never touching the (potentially long) video frames at all.
 */
export function buildAudioMuxArgs(opts: AudioMuxOptions): string[] {
  const threads = opts.threads ?? FFMPEG_THREADS;
  const audioResult = buildAudioFilter(opts.audio, opts.durationSec, 1);

  return [
    "-y",
    "-filter_threads", String(threads),
    "-filter_complex_threads", String(threads),
    "-threads", String(threads),
    "-i", opts.videoPath,
    "-threads", String(threads),
    ...audioResult.inputArgs,
    "-filter_complex", audioResult.filter,
    "-map", "0:v",
    "-map", `[${audioResult.outLabel}]`,
    "-t", opts.durationSec.toFixed(3),
    "-c:v", "copy",
    "-c:a", "aac",
    "-b:a", "128k",
    "-movflags", "+faststart",
    opts.outputPath,
  ];
}
