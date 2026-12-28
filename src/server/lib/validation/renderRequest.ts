import type { RenderRequest } from "../../../shared/types.js";

const VALID_FORMATS = new Set(["vertical", "landscape"]);
const VALID_TRANSITIONS = new Set(["crossfade", "slide"]);
const VALID_AUDIO_MODES = new Set(["none", "ambient", "upload", "tts"]);

export type ValidationResult =
  | { ok: true; value: RenderRequest }
  | { ok: false; error: string };

/** Validates and normalizes an untrusted request body into a RenderRequest. */
export function validateRenderRequest(body: unknown): ValidationResult {
  if (typeof body !== "object" || body === null) return { ok: false, error: "Request body must be an object" };
  const b = body as Record<string, unknown>;

  if (typeof b.sessionId !== "string" || !b.sessionId) return { ok: false, error: "Missing sessionId" };
  if (!Array.isArray(b.photoIds) || b.photoIds.length === 0 || !b.photoIds.every((p) => typeof p === "string")) {
    return { ok: false, error: "photoIds must be a non-empty array of strings" };
  }
  if (typeof b.format !== "string" || !VALID_FORMATS.has(b.format)) {
    return { ok: false, error: "format must be 'vertical' or 'landscape'" };
  }
  const seconds = Number(b.secondsPerPhoto);
  if (!Number.isFinite(seconds) || seconds < 1 || seconds > 10) {
    return { ok: false, error: "secondsPerPhoto must be between 1 and 10" };
  }
  if (typeof b.transition !== "string" || !VALID_TRANSITIONS.has(b.transition)) {
    return { ok: false, error: "transition must be 'crossfade' or 'slide'" };
  }
  if (typeof b.audioMode !== "string" || !VALID_AUDIO_MODES.has(b.audioMode)) {
    return { ok: false, error: "audioMode must be one of none/ambient/upload/tts" };
  }
  const overlay = b.overlay as Record<string, unknown> | undefined;
  if (typeof overlay !== "object" || overlay === null) return { ok: false, error: "Missing overlay options" };

  return {
    ok: true,
    value: {
      sessionId: b.sessionId,
      photoIds: b.photoIds as string[],
      format: b.format as RenderRequest["format"],
      secondsPerPhoto: seconds,
      transition: b.transition as RenderRequest["transition"],
      audioMode: b.audioMode as RenderRequest["audioMode"],
      audioId: typeof b.audioId === "string" ? b.audioId : undefined,
      ttsScript: typeof b.ttsScript === "string" ? b.ttsScript : undefined,
      overlay: {
        showName: Boolean(overlay.showName),
        showRatingBadge: Boolean(overlay.showRatingBadge),
        showCategory: Boolean(overlay.showCategory),
        showAddress: Boolean(overlay.showAddress),
        name: String(overlay.name ?? ""),
        category: String(overlay.category ?? ""),
        address: String(overlay.address ?? ""),
        rating: typeof overlay.rating === "number" ? overlay.rating : null,
        reviewCount: typeof overlay.reviewCount === "number" ? overlay.reviewCount : null,
        introCaption: String(overlay.introCaption ?? ""),
        outroCaption: String(overlay.outroCaption ?? ""),
      },
    },
  };
}
