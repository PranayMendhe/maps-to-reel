import { describe, it, expect } from "vitest";
import { validateRenderRequest } from "../src/server/lib/validation/renderRequest.js";

function validBody(overrides: Record<string, unknown> = {}) {
  return {
    sessionId: "sess-1",
    photoIds: ["a.jpg", "b.jpg"],
    format: "vertical",
    secondsPerPhoto: 3.5,
    transition: "crossfade",
    audioMode: "none",
    overlay: { showName: true, name: "Place" },
    ...overrides,
  };
}

describe("validateRenderRequest", () => {
  it("accepts a well-formed request and normalizes overlay defaults", () => {
    const result = validateRenderRequest(validBody());
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.sessionId).toBe("sess-1");
      expect(result.value.photoIds).toEqual(["a.jpg", "b.jpg"]);
      expect(result.value.overlay.showCategory).toBe(false);
      expect(result.value.overlay.address).toBe("");
      expect(result.value.overlay.rating).toBeNull();
    }
  });

  it("rejects a non-object body", () => {
    expect(validateRenderRequest(null).ok).toBe(false);
    expect(validateRenderRequest("a string").ok).toBe(false);
    expect(validateRenderRequest(42).ok).toBe(false);
  });

  it("rejects a missing sessionId", () => {
    const result = validateRenderRequest(validBody({ sessionId: undefined }));
    expect(result.ok).toBe(false);
  });

  it("rejects an empty photoIds array", () => {
    const result = validateRenderRequest(validBody({ photoIds: [] }));
    expect(result.ok).toBe(false);
  });

  it("rejects photoIds containing non-strings", () => {
    const result = validateRenderRequest(validBody({ photoIds: ["a.jpg", 123] }));
    expect(result.ok).toBe(false);
  });

  it("rejects an invalid format value", () => {
    const result = validateRenderRequest(validBody({ format: "square" }));
    expect(result.ok).toBe(false);
  });

  it("rejects secondsPerPhoto outside the 1-10 range", () => {
    expect(validateRenderRequest(validBody({ secondsPerPhoto: 0.5 })).ok).toBe(false);
    expect(validateRenderRequest(validBody({ secondsPerPhoto: 11 })).ok).toBe(false);
    expect(validateRenderRequest(validBody({ secondsPerPhoto: "NaN" })).ok).toBe(false);
  });

  it("rejects an invalid transition value", () => {
    expect(validateRenderRequest(validBody({ transition: "wipe" })).ok).toBe(false);
  });

  it("rejects an invalid audioMode value", () => {
    expect(validateRenderRequest(validBody({ audioMode: "spotify" })).ok).toBe(false);
  });

  it("rejects a missing overlay object", () => {
    expect(validateRenderRequest(validBody({ overlay: undefined })).ok).toBe(false);
    expect(validateRenderRequest(validBody({ overlay: "nope" })).ok).toBe(false);
  });

  it("passes through audioId and ttsScript only when they are strings", () => {
    const result = validateRenderRequest(validBody({ audioId: "a1", ttsScript: "hello" }));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.audioId).toBe("a1");
      expect(result.value.ttsScript).toBe("hello");
    }

    const result2 = validateRenderRequest(validBody({ audioId: 123 }));
    expect(result2.ok).toBe(true);
    if (result2.ok) expect(result2.value.audioId).toBeUndefined();
  });
});
