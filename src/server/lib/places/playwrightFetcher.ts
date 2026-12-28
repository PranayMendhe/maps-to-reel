import { writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { chromium, type Browser } from "playwright";
import { isSafeUrl } from "../net/ssrf.js";
import { fetchFollowingSafeRedirects } from "../net/resolveRedirects.js";
import { sniffImageFormat } from "../upload/validateUpload.js";
import type { FetchedPhoto, FetchedPlace } from "./types.js";

export class BotWallError extends Error {}

// Hosts the headless browser is allowed to *navigate* its top-level document
// to. Subresources (tiles, scripts, images) are left alone since Maps needs
// many google.com/gstatic.com/ggpht.com subdomains to render at all - this
// guard only stops the automated session from being redirected to an
// unrelated or attacker-controlled site.
const NAV_ALLOWLIST = new Set([
  "www.google.com",
  "google.com",
  "maps.google.com",
  "consent.google.com",
]);

const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const NAME_SELECTORS = ["h1.DUwDvf", "h1[class*='DUwDvf']", "div[role='main'] h1"];
const RATING_CONTAINER_SELECTORS = ["div.F7nice", "span.ceNzKf", "div[jsaction*='pane.rating']"];
const CATEGORY_SELECTORS = ["button.DkEaL", "button[jsaction*='category']"];
const ADDRESS_SELECTORS = ["button[data-item-id='address']", "button[data-tooltip='Copy address']"];

function upgradePhotoUrl(src: string): string {
  // Google photo URLs end in a size suffix like =w408-h272-k-no. Bump it to
  // a larger size for a crisper still frame; leave untouched if no suffix.
  return src.replace(/=w\d+-h\d+(-[a-z0-9-]*)?$/i, "=w1600-h1600-k-no");
}

async function acceptConsentIfPresent(page: import("playwright").Page): Promise<void> {
  const candidates = ["button:has-text('Accept all')", "button:has-text('I agree')"];
  for (const selector of candidates) {
    try {
      const btn = page.locator(selector).first();
      if (await btn.isVisible({ timeout: 1500 })) {
        await btn.click({ timeout: 2000 });
        await page.waitForTimeout(500);
        return;
      }
    } catch {
      // Not present; try the next candidate.
    }
  }
}

async function extractText(page: import("playwright").Page, selectors: string[]): Promise<string | null> {
  for (const selector of selectors) {
    try {
      const text = await page.locator(selector).first().innerText({ timeout: 1000 });
      if (text?.trim()) return text.trim();
    } catch {
      // Try next selector.
    }
  }
  return null;
}

/**
 * Parses Google's rating+review-count text, which comes in several shapes
 * depending on locale/condensed UI: "4.4(173,785)", "4.6 (54,213)",
 * "4.4 (1.2K)", "4.4(45K)". The review count is only ever matched when
 * parenthesized — that's the one part of the shape Google renders
 * consistently — so a bare rating like "4.5" with no review count never
 * gets misread as a review count.
 */
export function parseRatingAndReviewText(text: string): { rating: number | null; reviewCount: number | null } {
  const ratingMatch = text.match(/(\d+[.,]\d+)/);
  const rating = ratingMatch?.[1] ? Number(ratingMatch[1].replace(",", ".")) : null;

  const reviewMatch = text.match(/\(\s*([\d.,]+)\s*([kKmM]?)\s*\)/);
  let reviewCount: number | null = null;
  if (reviewMatch?.[1]) {
    const base = Number(reviewMatch[1].replace(/,/g, ""));
    if (Number.isFinite(base)) {
      const suffix = reviewMatch[2]?.toLowerCase();
      const multiplier = suffix === "k" ? 1_000 : suffix === "m" ? 1_000_000 : 1;
      reviewCount = Math.round(base * multiplier);
    }
  }
  return { rating, reviewCount };
}

async function extractRatingAndReviews(
  page: import("playwright").Page,
): Promise<{ rating: number | null; reviewCount: number | null }> {
  const text = await extractText(page, RATING_CONTAINER_SELECTORS);
  if (!text) return { rating: null, reviewCount: null };
  return parseRatingAndReviewText(text);
}

const PHOTOS_TAB_SELECTORS = ["button[aria-label^='Photos']", "button:has-text('Photos')"];

/**
 * Best-effort: Google Maps often renders only the hero/cover photo until the
 * "Photos" tab is opened, which reveals the full gallery. Non-fatal if the
 * button isn't present (place may have too few photos to show a tab at all).
 */
async function tryOpenPhotosTab(page: import("playwright").Page): Promise<void> {
  for (const selector of PHOTOS_TAB_SELECTORS) {
    try {
      const btn = page.locator(selector).first();
      if (await btn.isVisible({ timeout: 1500 })) {
        await btn.click({ timeout: 2000 });
        await page.waitForTimeout(800);
        return;
      }
    } catch {
      // Try the next candidate.
    }
  }
}

// Google's profile/avatar photos (reviewer pictures) consistently use a
// square-crop size suffix like "=s40-c" or "=s128-c-rp-mo-br100", distinct
// from place-photo suffixes like "=w408-h272-k-no". Filtering these out
// avoids pulling reviewer avatars into the gallery.
const AVATAR_URL_PATTERN = /=s\d+-c/i;

/**
 * Reads photo URLs from BOTH <img src> and CSS background-image (Google
 * renders many place photos as background-images on div/button elements,
 * not <img> tags), then filters out avatars and non-photo hosts.
 *
 * NOTE: the exact selectors/heuristics here are based on commonly-documented
 * Google Maps DOM patterns, not verified against a live page from this
 * environment — this network's egress IP is bot-walled by Google (see
 * README limitations), so live-DOM validation wasn't possible. Covered by
 * unit tests with a synthetic DOM instead.
 */
async function extractPhotoUrls(page: import("playwright").Page, limit: number): Promise<string[]> {
  await tryOpenPhotosTab(page);

  const srcs: string[] = await page.evaluate(() => {
    // Scope to the main info panel when Google renders one (cuts out header/
    // nav/search-bar images); fall back to the whole document otherwise so a
    // DOM shape we didn't anticipate still degrades to "scan everything"
    // rather than finding zero photos.
    const scope = document.querySelector<HTMLElement>("div[role='main']") ?? document;

    const fromImgTags = Array.from(scope.querySelectorAll("img")).map((img) => img.getAttribute("src") || "");

    const fromBackgrounds = Array.from(scope.querySelectorAll<HTMLElement>("div, button, a"))
      .map((el) => getComputedStyle(el).backgroundImage)
      .filter((bg) => bg && bg !== "none")
      .map((bg) => {
        const match = bg.match(/url\(["']?(.*?)["']?\)/);
        return match?.[1] ?? "";
      });

    return [...fromImgTags, ...fromBackgrounds].filter((src) => src.includes("googleusercontent.com"));
  });

  const upgraded = srcs.map(upgradePhotoUrl);
  const unique = Array.from(new Set(upgraded)).filter(
    (src) => isSafeUrl(src, "photo") && !AVATAR_URL_PATTERN.test(src),
  );
  return unique.slice(0, limit);
}

async function downloadPhoto(
  url: string,
  destDir: string,
  index: number,
  fetchImpl: typeof fetch,
): Promise<FetchedPhoto | null> {
  const res = await fetchFollowingSafeRedirects(url, "photo", {}, fetchImpl);
  if (!res.ok || !res.body) return null;

  const buf = Buffer.from(await res.arrayBuffer());
  const format = sniffImageFormat(buf);
  if (!format) return null;

  const destPath = path.join(destDir, `browser-${String(index).padStart(2, "0")}.${format}`);
  await writeFile(destPath, buf);
  return { filePath: destPath, width: null, height: null };
}

export interface PlaywrightFetchParams {
  url: string;
  destDir: string;
  fetchImpl?: typeof fetch;
  photoLimit?: number;
  launchBrowser?: () => Promise<Browser>;
}

/**
 * Tier 2 fetcher: zero-key headless scraping of the live Google Maps place
 * page. Restricted to safe navigation hosts; tolerant of individual
 * selectors failing (Google's DOM/class names churn frequently) so a
 * partial result beats a hard crash.
 */
export async function fetchPlaceViaBrowser(params: PlaywrightFetchParams): Promise<FetchedPlace> {
  const fetchImpl = params.fetchImpl ?? fetch;
  const photoLimit = params.photoLimit ?? 10;
  await mkdir(params.destDir, { recursive: true });

  const browser = await (params.launchBrowser ?? (() => chromium.launch({ headless: true })))();
  const missingFields: string[] = [];

  try {
    const context = await browser.newContext({
      userAgent: USER_AGENT,
      viewport: { width: 1366, height: 1000 },
      locale: "en-US",
    });

    await context.route("**/*", (route) => {
      const req = route.request();
      if (req.isNavigationRequest() && req.frame().parentFrame() === null) {
        const host = new URL(req.url()).hostname.toLowerCase();
        if (!NAV_ALLOWLIST.has(host)) {
          route.abort();
          return;
        }
      }
      route.continue();
    });

    const page = await context.newPage();
    const response = await page.goto(params.url, { waitUntil: "domcontentloaded", timeout: 30000 });

    const status = response?.status() ?? 0;
    if (status === 429 || status === 403) {
      throw new BotWallError(
        `Google returned HTTP ${status} for this request — this network's IP is currently rate-limited / bot-walled by Google Maps.`,
      );
    }

    await acceptConsentIfPresent(page);

    const title = await page.title();
    if (/sorry/i.test(title)) {
      throw new BotWallError(
        "Google served a 'Sorry...' automated-queries interstitial — this network's IP is bot-walled by Google Maps.",
      );
    }

    try {
      await page.waitForSelector(NAME_SELECTORS.join(", "), { timeout: 8000 });
    } catch {
      missingFields.push("name (page did not render expected layout within timeout)");
    }

    const name = await extractText(page, NAME_SELECTORS);
    if (!name) missingFields.push("name");

    const { rating, reviewCount } = await extractRatingAndReviews(page);
    if (rating === null) missingFields.push("rating");

    const category = await extractText(page, CATEGORY_SELECTORS);
    if (!category) missingFields.push("category");

    const address = await extractText(page, ADDRESS_SELECTORS);
    if (!address) missingFields.push("address");

    const photoUrls = await extractPhotoUrls(page, photoLimit);
    if (photoUrls.length === 0) missingFields.push("photos");

    const photos: FetchedPhoto[] = [];
    for (let i = 0; i < photoUrls.length; i++) {
      try {
        const photo = await downloadPhoto(photoUrls[i]!, params.destDir, i, fetchImpl);
        if (photo) photos.push(photo);
      } catch {
        // Skip individual photo download failures.
      }
    }

    return {
      // Empty string (not a placeholder like "Unknown place") when the page
      // didn't render a name: routes/place.ts falls back through
      // fetched.name || parsed.name || ... and a truthy placeholder here
      // would win that fallback chain even though the URL-derived name is
      // more accurate.
      name: name ?? "",
      rating,
      reviewCount,
      category,
      address,
      lat: null,
      lng: null,
      placeId: null,
      photos,
      warning:
        missingFields.length > 0
          ? `Browser fetch could not read: ${missingFields.join(", ")}. Google's markup may have changed, or the page didn't fully load.`
          : null,
    };
  } finally {
    await browser.close();
  }
}
