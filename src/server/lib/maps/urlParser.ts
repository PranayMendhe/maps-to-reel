import { assertSafeUrl, isSafeUrl } from "../net/ssrf.js";
import { resolveRedirects } from "../net/resolveRedirects.js";

export interface ParsedPlace {
  /** Human-readable name extracted from the URL path, if present. */
  name: string | null;
  lat: number | null;
  lng: number | null;
  /** Numeric CID (customer id), from a `cid=` query param or a `!4m...!3d..!4d` data blob. */
  cid: string | null;
  /** Google's opaque place id, e.g. "ChIJ..." or the ftid-style "0x...:0x...". */
  placeId: string | null;
  /** Free-text search query, for maps/search/... URLs. */
  searchQuery: string | null;
  resolvedUrl: string;
}

const SHORT_LINK_HOSTS = new Set(["maps.app.goo.gl", "goo.gl"]);

export function isShortLink(rawUrl: string): boolean {
  try {
    const url = new URL(rawUrl);
    return SHORT_LINK_HOSTS.has(url.hostname.toLowerCase());
  } catch {
    return false;
  }
}

/**
 * Resolves short links (maps.app.goo.gl / goo.gl) to their canonical
 * google.com/maps URL, validating every redirect hop. Long-form URLs are
 * validated and returned unchanged.
 */
export async function resolveMapsUrl(
  rawUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  if (isShortLink(rawUrl)) {
    const { finalUrl } = await resolveRedirects(rawUrl, "maps", fetchImpl);
    assertSafeUrl(finalUrl, "maps");
    return finalUrl;
  }
  assertSafeUrl(rawUrl, "maps");
  return rawUrl;
}

function extractLatLng(url: URL): { lat: number | null; lng: number | null } {
  // .../@12.9494158,77.5821056,17z/...
  const atMatch = url.pathname.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
  if (atMatch && atMatch[1] && atMatch[2]) {
    return { lat: Number(atMatch[1]), lng: Number(atMatch[2]) };
  }
  // !3d<lat>!4d<lng> inside the data blob
  const dataMatch = url.pathname.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/);
  if (dataMatch && dataMatch[1] && dataMatch[2]) {
    return { lat: Number(dataMatch[1]), lng: Number(dataMatch[2]) };
  }
  const qLat = url.searchParams.get("q");
  if (qLat) {
    const m = qLat.match(/^(-?\d+\.\d+),(-?\d+\.\d+)$/);
    if (m && m[1] && m[2]) return { lat: Number(m[1]), lng: Number(m[2]) };
  }
  return { lat: null, lng: null };
}

function extractCid(url: URL): string | null {
  const cidParam = url.searchParams.get("cid");
  if (cidParam && /^\d+$/.test(cidParam)) return cidParam;

  // !4m...!3m5!1s0x...:0x8e110b99df2fbe22! -> the second hex number after the
  // colon in the "1s" segment is the CID in hex; convert to decimal string.
  const hexMatch = url.pathname.match(/!1s0x[0-9a-f]+:0x([0-9a-f]+)/i);
  if (hexMatch && hexMatch[1]) {
    try {
      return BigInt(`0x${hexMatch[1]}`).toString(10);
    } catch {
      return null;
    }
  }
  return null;
}

function extractPlaceId(url: URL): string | null {
  const direct = url.searchParams.get("place_id") ?? url.searchParams.get("query_place_id");
  if (direct) return direct;

  const ftidMatch = url.pathname.match(/!1s(0x[0-9a-f]+:0x[0-9a-f]+)/i);
  if (ftidMatch && ftidMatch[1]) return ftidMatch[1];

  return null;
}

function extractName(url: URL): string | null {
  const placeMatch = url.pathname.match(/\/maps\/place\/([^/]+)/);
  if (placeMatch && placeMatch[1]) {
    return decodeURIComponent(placeMatch[1].replace(/\+/g, " "));
  }
  return null;
}

function extractSearchQuery(url: URL): string | null {
  const searchMatch = url.pathname.match(/\/maps\/search\/([^/]+)/);
  if (searchMatch && searchMatch[1]) {
    return decodeURIComponent(searchMatch[1].replace(/\+/g, " "));
  }
  const q = url.searchParams.get("q");
  if (q && !/^-?\d+\.\d+,-?\d+\.\d+$/.test(q)) return q;
  return null;
}

/** Parses an already-resolved (long-form) Google Maps URL. Pure, no I/O. */
export function parseMapsUrl(resolvedUrl: string): ParsedPlace {
  if (!isSafeUrl(resolvedUrl, "maps")) {
    throw new Error(`Refusing to parse unsafe/non-maps URL: ${resolvedUrl}`);
  }
  const url = new URL(resolvedUrl);
  const { lat, lng } = extractLatLng(url);

  return {
    name: extractName(url),
    lat,
    lng,
    cid: extractCid(url),
    placeId: extractPlaceId(url),
    searchQuery: extractSearchQuery(url),
    resolvedUrl,
  };
}

/** Convenience: resolve + parse in one call. */
export async function resolveAndParseMapsUrl(
  rawUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<ParsedPlace> {
  const resolved = await resolveMapsUrl(rawUrl, fetchImpl);
  return parseMapsUrl(resolved);
}
