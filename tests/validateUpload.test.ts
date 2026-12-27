import { describe, it, expect } from "vitest";
import {
  validatePhotoUpload,
  validateAudioUpload,
  sniffImageFormat,
  InvalidUploadError,
} from "../src/server/lib/upload/validateUpload.js";

describe("sniffImageFormat", () => {
  it("detects JPEG magic bytes", () => {
    expect(sniffImageFormat(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe("jpg");
  });

  it("detects PNG magic bytes", () => {
    expect(sniffImageFormat(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe("png");
  });

  it("detects WebP (RIFF....WEBP)", () => {
    const buf = Buffer.concat([
      Buffer.from("RIFF", "ascii"),
      Buffer.from([0, 0, 0, 0]),
      Buffer.from("WEBP", "ascii"),
    ]);
    expect(sniffImageFormat(buf)).toBe("webp");
  });

  it("returns null for unrecognized content", () => {
    expect(sniffImageFormat(Buffer.from("not an image"))).toBeNull();
  });
});

describe("validatePhotoUpload", () => {
  it("accepts a valid JPEG buffer", () => {
    const buf = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(100)]);
    expect(validatePhotoUpload(buf)).toBe("jpg");
  });

  it("rejects a renamed non-image file (e.g. a script with .jpg extension)", () => {
    const fakeImage = Buffer.from("#!/bin/sh\necho pwned\n");
    expect(() => validatePhotoUpload(fakeImage)).toThrow(InvalidUploadError);
  });

  it("rejects an empty file", () => {
    expect(() => validatePhotoUpload(Buffer.alloc(0))).toThrow(InvalidUploadError);
  });

  it("rejects a file over the size limit", () => {
    const huge = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(21 * 1024 * 1024)]);
    expect(() => validatePhotoUpload(huge)).toThrow(InvalidUploadError);
  });
});

describe("validateAudioUpload", () => {
  it("accepts a valid MP3 (ID3 header)", () => {
    const buf = Buffer.concat([Buffer.from("ID3", "ascii"), Buffer.alloc(50)]);
    expect(validateAudioUpload(buf)).toBe("mp3");
  });

  it("accepts a valid WAV (RIFF....WAVE)", () => {
    const buf = Buffer.concat([
      Buffer.from("RIFF", "ascii"),
      Buffer.from([0, 0, 0, 0]),
      Buffer.from("WAVE", "ascii"),
      Buffer.alloc(20),
    ]);
    expect(validateAudioUpload(buf)).toBe("wav");
  });

  it("rejects non-audio content", () => {
    expect(() => validateAudioUpload(Buffer.from("definitely not audio"))).toThrow(InvalidUploadError);
  });
});
