export class InvalidUploadError extends Error {}

const MAX_PHOTO_BYTES = 20 * 1024 * 1024; // 20MB
const MAX_AUDIO_BYTES = 40 * 1024 * 1024; // 40MB

export type ImageFormat = "jpg" | "png" | "webp";

/** Sniffs magic bytes so a renamed .exe can't masquerade as a .jpg. */
export function sniffImageFormat(buf: Buffer): ImageFormat | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpg";
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return "png";
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "webp";
  }
  return null;
}

export function validatePhotoUpload(buf: Buffer): ImageFormat {
  if (buf.length === 0) throw new InvalidUploadError("Empty file");
  if (buf.length > MAX_PHOTO_BYTES) {
    throw new InvalidUploadError(`Photo exceeds ${MAX_PHOTO_BYTES / (1024 * 1024)}MB limit`);
  }
  const format = sniffImageFormat(buf);
  if (!format) {
    throw new InvalidUploadError("File is not a recognizable JPEG, PNG, or WebP image");
  }
  return format;
}

type AudioFormat = "mp3" | "m4a" | "wav";

export function sniffAudioFormat(buf: Buffer): AudioFormat | null {
  if (buf.length >= 3 && buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) return "mp3"; // "ID3"
  if (buf.length >= 2 && buf[0] === 0xff && ((buf[1] ?? 0) & 0xe0) === 0xe0) return "mp3"; // MPEG frame sync
  if (
    buf.length >= 12 &&
    buf.subarray(4, 8).toString("ascii") === "ftyp" &&
    ["M4A ", "mp42", "isom", "M4B "].includes(buf.subarray(8, 12).toString("ascii"))
  ) {
    return "m4a";
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WAVE"
  ) {
    return "wav";
  }
  return null;
}

export function validateAudioUpload(buf: Buffer): AudioFormat {
  if (buf.length === 0) throw new InvalidUploadError("Empty file");
  if (buf.length > MAX_AUDIO_BYTES) {
    throw new InvalidUploadError(`Audio exceeds ${MAX_AUDIO_BYTES / (1024 * 1024)}MB limit`);
  }
  const format = sniffAudioFormat(buf);
  if (!format) {
    throw new InvalidUploadError("File is not a recognizable MP3, M4A, or WAV audio file");
  }
  return format;
}
