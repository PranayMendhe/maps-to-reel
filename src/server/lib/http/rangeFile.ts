export class UnsatisfiableRangeError extends Error {}

export interface ParsedRange {
  start: number;
  end: number; // inclusive
}

/**
 * Parses a single-range `Range: bytes=start-end` header (the only form
 * browsers send for <video>). Returns null when there's no/unsupported
 * Range header (caller should then serve the whole file with status 200).
 */
export function parseRangeHeader(rangeHeader: string | undefined, fileSize: number): ParsedRange | null {
  if (!rangeHeader) return null;
  const match = rangeHeader.match(/^bytes=(\d*)-(\d*)$/);
  if (!match) return null;

  const [, startStr, endStr] = match;
  if (!startStr && !endStr) return null;

  let start: number;
  let end: number;

  if (startStr === "") {
    // Suffix range: last N bytes.
    const suffixLength = Number(endStr);
    start = Math.max(0, fileSize - suffixLength);
    end = fileSize - 1;
  } else {
    start = Number(startStr);
    end = endStr === "" ? fileSize - 1 : Number(endStr);
  }

  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start < 0 || start >= fileSize) {
    throw new UnsatisfiableRangeError(`Range not satisfiable for file size ${fileSize}: ${rangeHeader}`);
  }

  return { start, end: Math.min(end, fileSize - 1) };
}
