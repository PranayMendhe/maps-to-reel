import { describe, it, expect } from "vitest";
import { assertSafeUrl, isSafeUrl, UnsafeUrlError } from "../src/server/lib/net/ssrf.js";

describe("ssrf allowlist", () => {
  it("allows the canonical maps host", () => {
    expect(() => assertSafeUrl("https://www.google.com/maps/place/Foo", "maps")).not.toThrow();
  });

  it("allows short-link hosts for maps category", () => {
    expect(isSafeUrl("https://maps.app.goo.gl/abc123", "maps")).toBe(true);
    expect(isSafeUrl("https://goo.gl/maps/abc123", "maps")).toBe(true);
  });

  it("allows the places API host only for places_api category", () => {
    expect(isSafeUrl("https://places.googleapis.com/v1/places:searchText", "places_api")).toBe(true);
    expect(isSafeUrl("https://places.googleapis.com/v1/places:searchText", "maps")).toBe(false);
  });

  it("allows google photo CDN hosts for photo category", () => {
    expect(isSafeUrl("https://lh3.googleusercontent.com/p/abc=w1600", "photo")).toBe(true);
    expect(isSafeUrl("https://lh5.googleusercontent.com/p/abc=w1600", "photo")).toBe(true);
  });

  it("rejects lookalike hosts", () => {
    expect(isSafeUrl("https://www.google.com.evil.com/maps/place/Foo", "maps")).toBe(false);
    expect(isSafeUrl("https://lh3.googleusercontent.com.evil.net/x", "photo")).toBe(false);
    expect(isSafeUrl("https://notgoogleusercontent.com/x", "photo")).toBe(false);
    expect(isSafeUrl("https://evil-maps.app.goo.gl.attacker.com/x", "maps")).toBe(false);
  });

  it("rejects non-http(s) protocols", () => {
    expect(isSafeUrl("file:///etc/passwd", "maps")).toBe(false);
    expect(isSafeUrl("ftp://www.google.com/maps", "maps")).toBe(false);
    expect(isSafeUrl("gopher://www.google.com/maps", "maps")).toBe(false);
  });

  it("rejects embedded credentials", () => {
    expect(isSafeUrl("https://user:pass@www.google.com/maps/place/Foo", "maps")).toBe(false);
  });

  it("rejects unusual ports", () => {
    expect(isSafeUrl("https://www.google.com:8443/maps/place/Foo", "maps")).toBe(false);
    expect(isSafeUrl("https://www.google.com:443/maps/place/Foo", "maps")).toBe(true);
  });

  it("rejects hosts outside the allowlist entirely", () => {
    expect(isSafeUrl("https://bing.com/maps", "maps")).toBe(false);
    expect(isSafeUrl("http://169.254.169.254/latest/meta-data", "maps")).toBe(false);
    expect(isSafeUrl("http://localhost/maps", "maps")).toBe(false);
  });

  it("throws UnsafeUrlError with a descriptive message", () => {
    expect(() => assertSafeUrl("https://evil.com", "maps")).toThrow(UnsafeUrlError);
  });
});
