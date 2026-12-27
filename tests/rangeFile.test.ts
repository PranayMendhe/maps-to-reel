import { describe, it, expect } from "vitest";
import { parseRangeHeader, UnsatisfiableRangeError } from "../src/server/lib/http/rangeFile.js";

describe("parseRangeHeader", () => {
  it("returns null when there is no Range header", () => {
    expect(parseRangeHeader(undefined, 1000)).toBeNull();
  });

  it("parses a standard start-end range", () => {
    expect(parseRangeHeader("bytes=0-499", 1000)).toEqual({ start: 0, end: 499 });
  });

  it("parses an open-ended range (start- to EOF)", () => {
    expect(parseRangeHeader("bytes=500-", 1000)).toEqual({ start: 500, end: 999 });
  });

  it("parses a suffix range (last N bytes)", () => {
    expect(parseRangeHeader("bytes=-100", 1000)).toEqual({ start: 900, end: 999 });
  });

  it("clamps an end beyond the file size to the last byte", () => {
    expect(parseRangeHeader("bytes=0-99999", 1000)).toEqual({ start: 0, end: 999 });
  });

  it("throws UnsatisfiableRangeError when start is beyond the file size", () => {
    expect(() => parseRangeHeader("bytes=5000-6000", 1000)).toThrow(UnsatisfiableRangeError);
  });

  it("throws UnsatisfiableRangeError when start > end", () => {
    expect(() => parseRangeHeader("bytes=500-100", 1000)).toThrow(UnsatisfiableRangeError);
  });

  it("returns null for a malformed Range header instead of throwing", () => {
    expect(parseRangeHeader("not-a-range", 1000)).toBeNull();
    expect(parseRangeHeader("bytes=", 1000)).toBeNull();
  });
});
