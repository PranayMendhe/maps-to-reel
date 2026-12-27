// SSRF guardrails: every outbound hop the server makes (resolving short links,
// talking to Places API, downloading photos) must pass through here first.

const MAPS_HOSTS = new Set([
  "www.google.com",
  "google.com",
  "maps.google.com",
  "maps.app.goo.gl",
  "goo.gl",
]);

const PLACES_API_HOSTS = new Set(["places.googleapis.com"]);

// Hosts Google actually serves place photos from. Kept explicit (no wildcard
// matching on "googleusercontent.com") so a lookalike subdomain can't sneak in.
const PHOTO_HOSTS = new Set([
  "lh3.googleusercontent.com",
  "lh4.googleusercontent.com",
  "lh5.googleusercontent.com",
  "lh6.googleusercontent.com",
  "places.googleapis.com",
  "streetviewpixels-pa.googleapis.com",
]);

export type UrlCategory = "maps" | "places_api" | "photo";

export class UnsafeUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnsafeUrlError";
  }
}

function allowlistFor(category: UrlCategory): Set<string> {
  switch (category) {
    case "maps":
      return MAPS_HOSTS;
    case "places_api":
      return PLACES_API_HOSTS;
    case "photo":
      return PHOTO_HOSTS;
  }
}

/**
 * Validates a single URL hop against scheme/credential/port/host rules.
 * Throws UnsafeUrlError with a human-readable reason on any violation.
 */
export function assertSafeUrl(rawUrl: string, category: UrlCategory): URL {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new UnsafeUrlError(`Not a valid URL: ${rawUrl}`);
  }

  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new UnsafeUrlError(`Disallowed protocol: ${url.protocol}`);
  }
  if (url.username || url.password) {
    throw new UnsafeUrlError("URLs with embedded credentials are not allowed");
  }
  if (url.port && url.port !== "443" && url.port !== "80") {
    throw new UnsafeUrlError(`Disallowed port: ${url.port}`);
  }

  const host = url.hostname.toLowerCase();
  const allowed = allowlistFor(category);
  if (!allowed.has(host)) {
    throw new UnsafeUrlError(`Host not allowed for ${category}: ${host}`);
  }

  return url;
}

export function isSafeUrl(rawUrl: string, category: UrlCategory): boolean {
  try {
    assertSafeUrl(rawUrl, category);
    return true;
  } catch {
    return false;
  }
}
