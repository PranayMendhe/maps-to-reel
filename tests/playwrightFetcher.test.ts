import { describe, it, expect, vi, afterEach } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  fetchPlaceViaBrowser,
  BotWallError,
  parseRatingAndReviewText,
} from "../src/server/lib/places/playwrightFetcher.js";

const FAKE_JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from("jpeg-bytes")]);

function makeFakeLocator(text: string | null, visible = false) {
  return {
    first: () => makeFakeLocator(text, visible),
    innerText: async () => {
      if (text === null) throw new Error("not found");
      return text;
    },
    isVisible: async () => visible,
    click: async () => {},
  };
}

function makeFakePage(opts: {
  status: number;
  title: string;
  name: string | null;
  ratingText: string | null;
  category: string | null;
  address: string | null;
  photoSrcs: string[];
}) {
  return {
    goto: async () => ({ status: () => opts.status }),
    title: async () => opts.title,
    locator: (selector: string) => {
      if (selector.includes("Accept all") || selector.includes("I agree")) {
        return makeFakeLocator(null, false);
      }
      if (selector.includes("Photos")) {
        return makeFakeLocator(null, false);
      }
      if (selector.startsWith("h1")) return makeFakeLocator(opts.name);
      if (selector.includes("F7nice") || selector.includes("ceNzKf") || selector.includes("rating")) {
        return makeFakeLocator(opts.ratingText);
      }
      if (selector.includes("DkEaL") || selector.includes("category")) return makeFakeLocator(opts.category);
      if (selector.includes("address")) return makeFakeLocator(opts.address);
      return makeFakeLocator(null);
    },
    waitForSelector: async () => {},
    waitForTimeout: async () => {},
    evaluate: async () => opts.photoSrcs,
  };
}

function makeFakeBrowser(page: ReturnType<typeof makeFakePage>) {
  return {
    newContext: async () => ({
      route: async () => {},
      newPage: async () => page,
    }),
    close: async () => {},
  };
}

describe("parseRatingAndReviewText", () => {
  it("parses a concatenated rating+review-count with no space", () => {
    expect(parseRatingAndReviewText("4.4(173,785)")).toEqual({ rating: 4.4, reviewCount: 173785 });
  });

  it("parses rating+review-count with a space before the parens", () => {
    expect(parseRatingAndReviewText("4.6 (54,213)")).toEqual({ rating: 4.6, reviewCount: 54213 });
  });

  it("parses an abbreviated 'K' review count", () => {
    expect(parseRatingAndReviewText("4.4 (1.2K)")).toEqual({ rating: 4.4, reviewCount: 1200 });
  });

  it("parses an abbreviated 'M' review count", () => {
    expect(parseRatingAndReviewText("4.7(3.4M)")).toEqual({ rating: 4.7, reviewCount: 3400000 });
  });

  it("does not mistake a bare rating (no review count shown) for a review count", () => {
    expect(parseRatingAndReviewText("4.5")).toEqual({ rating: 4.5, reviewCount: null });
  });

  it("returns nulls for text with neither a rating nor a review count", () => {
    expect(parseRatingAndReviewText("Open now")).toEqual({ rating: null, reviewCount: null });
  });
});

describe("fetchPlaceViaBrowser", () => {
  let destDir: string;

  afterEach(async () => {
    if (destDir) await rm(destDir, { recursive: true, force: true });
  });

  it("throws BotWallError on HTTP 429", async () => {
    destDir = await mkdtemp(path.join(tmpdir(), "pw-test-"));
    const page = makeFakePage({
      status: 429,
      title: "Sorry...",
      name: null,
      ratingText: null,
      category: null,
      address: null,
      photoSrcs: [],
    });
    const browser = makeFakeBrowser(page);

    await expect(
      fetchPlaceViaBrowser({
        url: "https://www.google.com/maps/place/Foo",
        destDir,
        launchBrowser: async () => browser as any,
      }),
    ).rejects.toThrow(BotWallError);
  });

  it("extracts fields and downloads photos when the page renders normally", async () => {
    destDir = await mkdtemp(path.join(tmpdir(), "pw-test-"));
    const page = makeFakePage({
      status: 200,
      title: "Lalbagh Botanical Garden - Google Maps",
      name: "Lalbagh Botanical Garden",
      ratingText: "4.6(54,213)",
      category: "Botanical garden",
      address: "Lalbagh Rd, Bengaluru",
      photoSrcs: ["https://lh3.googleusercontent.com/p/abc=w408-h272-k-no"],
    });
    const browser = makeFakeBrowser(page);
    const fetchImpl = vi.fn(async () => new Response(new Blob([FAKE_JPEG]), { status: 200 }));

    const result = await fetchPlaceViaBrowser({
      url: "https://www.google.com/maps/place/Lalbagh+Botanical+Garden",
      destDir,
      launchBrowser: async () => browser as any,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    expect(result.name).toBe("Lalbagh Botanical Garden");
    expect(result.rating).toBe(4.6);
    expect(result.reviewCount).toBe(54213);
    expect(result.category).toBe("Botanical garden");
    expect(result.address).toBe("Lalbagh Rd, Bengaluru");
    expect(result.photos).toHaveLength(1);
    expect(result.warning).toBeNull();
    expect(path.basename(result.photos[0]!.filePath)).toBe("browser-00.jpg");
    // Upgraded to a larger size suffix before downloading; URL now travels as a string.
    expect(fetchImpl).toHaveBeenCalledWith(
      expect.stringContaining("w1600-h1600"),
      expect.anything(),
    );
  });

  it("also finds photos rendered as CSS background-images, not just <img> tags", async () => {
    destDir = await mkdtemp(path.join(tmpdir(), "pw-test-"));
    const page = makeFakePage({
      status: 200,
      title: "Lalbagh Botanical Garden - Google Maps",
      name: "Lalbagh Botanical Garden",
      ratingText: null,
      category: null,
      address: null,
      photoSrcs: ["https://lh3.googleusercontent.com/p/bg-photo=w408-h272-k-no"],
    });
    const browser = makeFakeBrowser(page);
    const fetchImpl = vi.fn(async () => new Response(new Blob([FAKE_JPEG]), { status: 200 }));

    const result = await fetchPlaceViaBrowser({
      url: "https://www.google.com/maps/place/Lalbagh+Botanical+Garden",
      destDir,
      launchBrowser: async () => browser as any,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    expect(result.photos).toHaveLength(1);
  });

  it("filters out reviewer avatar URLs (square-crop '=sNN-c' suffix)", async () => {
    destDir = await mkdtemp(path.join(tmpdir(), "pw-test-"));
    const page = makeFakePage({
      status: 200,
      title: "Lalbagh Botanical Garden - Google Maps",
      name: "Lalbagh Botanical Garden",
      ratingText: null,
      category: null,
      address: null,
      photoSrcs: [
        "https://lh3.googleusercontent.com/a/ACg8ocJ-avatar=s40-c-rp-mo-br100",
        "https://lh3.googleusercontent.com/p/real-photo=w408-h272-k-no",
      ],
    });
    const browser = makeFakeBrowser(page);
    const fetchImpl = vi.fn(async (url: string) => {
      expect(url).not.toContain("avatar");
      return new Response(new Blob([FAKE_JPEG]), { status: 200 });
    });

    const result = await fetchPlaceViaBrowser({
      url: "https://www.google.com/maps/place/Lalbagh+Botanical+Garden",
      destDir,
      launchBrowser: async () => browser as any,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    expect(result.photos).toHaveLength(1);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("validates redirect hops when downloading a photo, skipping an unsafe target", async () => {
    destDir = await mkdtemp(path.join(tmpdir(), "pw-test-"));
    const page = makeFakePage({
      status: 200,
      title: "Lalbagh Botanical Garden - Google Maps",
      name: "Lalbagh Botanical Garden",
      ratingText: null,
      category: null,
      address: null,
      photoSrcs: ["https://lh3.googleusercontent.com/p/abc=w408-h272-k-no"],
    });
    const browser = makeFakeBrowser(page);
    const fetchImpl = vi.fn(async () => new Response(null, { status: 302, headers: { location: "https://evil.example.com/x.jpg" } }));

    const result = await fetchPlaceViaBrowser({
      url: "https://www.google.com/maps/place/Lalbagh+Botanical+Garden",
      destDir,
      launchBrowser: async () => browser as any,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    expect(result.photos).toHaveLength(0);
  });

  it("reports a warning listing missing fields instead of crashing, preserving an empty name (not a placeholder)", async () => {
    destDir = await mkdtemp(path.join(tmpdir(), "pw-test-"));
    const page = makeFakePage({
      status: 200,
      title: "Google Maps",
      name: null,
      ratingText: null,
      category: null,
      address: null,
      photoSrcs: [],
    });
    const browser = makeFakeBrowser(page);

    const result = await fetchPlaceViaBrowser({
      url: "https://www.google.com/maps/place/Foo",
      destDir,
      launchBrowser: async () => browser as any,
    });

    // Empty, not "Unknown place": a truthy placeholder here would win the
    // `fetched.name || parsed.name || ...` fallback chain in routes/place.ts
    // even though the URL-derived name is available and more accurate.
    expect(result.name).toBe("");
    expect(result.warning).toContain("name");
    expect(result.warning).toContain("photos");
  });

  it("always calls browser.close(), even on BotWallError", async () => {
    destDir = await mkdtemp(path.join(tmpdir(), "pw-test-"));
    const page = makeFakePage({
      status: 429,
      title: "Sorry...",
      name: null,
      ratingText: null,
      category: null,
      address: null,
      photoSrcs: [],
    });
    const browser = makeFakeBrowser(page);
    const closeSpy = vi.spyOn(browser, "close");

    await expect(
      fetchPlaceViaBrowser({
        url: "https://www.google.com/maps/place/Foo",
        destDir,
        launchBrowser: async () => browser as any,
      }),
    ).rejects.toThrow();
    expect(closeSpy).toHaveBeenCalledTimes(1);
  });
});
