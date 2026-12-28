import { describe, it, expect, vi } from "vitest";
import {
  parseMapsUrl,
  resolveMapsUrl,
  isShortLink,
} from "../src/server/lib/maps/urlParser.js";
import { UnsafeUrlError } from "../src/server/lib/net/ssrf.js";

const LALBAGH_URL =
  "https://www.google.com/maps/place/Lalbagh+Botanical+Garden/@12.9494158,77.5821056,17z/data=!3m1!4b1!4m6!3m5!1s0x3bae15c191f2d31d:0x8e110b99df2fbe22!8m2!3d12.9494158!4d77.5846805!16zL20vMDUxd3A0";

describe("parseMapsUrl", () => {
  it("extracts name and coordinates from a full place URL", () => {
    const parsed = parseMapsUrl(LALBAGH_URL);
    expect(parsed.name).toBe("Lalbagh Botanical Garden");
    expect(parsed.lat).toBeCloseTo(12.9494158, 5);
    expect(parsed.lng).toBeCloseTo(77.5821056, 5);
  });

  it("extracts the CID from the hex ftid blob", () => {
    const parsed = parseMapsUrl(LALBAGH_URL);
    // 0x8e110b99df2fbe22 in decimal
    expect(parsed.cid).toBe(BigInt("0x8e110b99df2fbe22").toString(10));
  });

  it("extracts the ftid-style place id", () => {
    const parsed = parseMapsUrl(LALBAGH_URL);
    expect(parsed.placeId).toBe("0x3bae15c191f2d31d:0x8e110b99df2fbe22");
  });

  it("parses a cid= query param URL", () => {
    const parsed = parseMapsUrl("https://www.google.com/maps?cid=10281819437414237218");
    expect(parsed.cid).toBe("10281819437414237218");
  });

  it("parses lat/lng from a bare q= query param", () => {
    const parsed = parseMapsUrl("https://www.google.com/maps?q=12.9494158,77.5821056");
    expect(parsed.lat).toBeCloseTo(12.9494158, 5);
    expect(parsed.lng).toBeCloseTo(77.5821056, 5);
  });

  it("extracts a free-text search query from maps/search URLs", () => {
    const parsed = parseMapsUrl("https://www.google.com/maps/search/coffee+shops+near+me");
    expect(parsed.searchQuery).toBe("coffee shops near me");
  });

  it("rejects non-maps hosts even if the path looks plausible", () => {
    expect(() => parseMapsUrl("https://evil.com/maps/place/Foo")).toThrow();
  });
});

describe("isShortLink", () => {
  it("identifies maps.app.goo.gl and goo.gl as short links", () => {
    expect(isShortLink("https://maps.app.goo.gl/abc123")).toBe(true);
    expect(isShortLink("https://goo.gl/maps/abc123")).toBe(true);
  });

  it("does not treat long-form URLs as short links", () => {
    expect(isShortLink(LALBAGH_URL)).toBe(false);
  });
});

describe("resolveMapsUrl", () => {
  it("follows a short link redirect chain validating every hop", async () => {
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (url === "https://maps.app.goo.gl/abc123") {
        return new Response(null, {
          status: 302,
          headers: { location: "https://www.google.com/maps/place/Foo" },
        });
      }
      return new Response("<html></html>", { status: 200 });
    });

    const result = await resolveMapsUrl(
      "https://maps.app.goo.gl/abc123",
      fetchMock as unknown as typeof fetch,
    );
    expect(result).toBe("https://www.google.com/maps/place/Foo");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("rejects a redirect chain that hops to a disallowed host", async () => {
    const fetchMock = vi.fn(async () => {
      return new Response(null, {
        status: 302,
        headers: { location: "https://evil.com/phish" },
      });
    });

    await expect(
      resolveMapsUrl("https://maps.app.goo.gl/abc123", fetchMock as unknown as typeof fetch),
    ).rejects.toThrow(UnsafeUrlError);
  });

  it("rejects a disallowed starting host before making any request", async () => {
    const fetchMock = vi.fn();
    await expect(
      resolveMapsUrl("https://evil.com/maps", fetchMock as unknown as typeof fetch),
    ).rejects.toThrow(UnsafeUrlError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns long-form URLs unchanged after validation", async () => {
    const fetchMock = vi.fn();
    const result = await resolveMapsUrl(LALBAGH_URL, fetchMock as unknown as typeof fetch);
    expect(result).toBe(LALBAGH_URL);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
