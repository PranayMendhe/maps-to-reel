import { writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { assertSafeUrl } from "../net/ssrf.js";
import { fetchFollowingSafeRedirects } from "../net/resolveRedirects.js";
import { sniffImageFormat } from "../upload/validateUpload.js";
import { mapPlacesApiPlace } from "./mapPlacesResponse.js";
import type { FetchedPhoto, FetchedPlace, PlacesApiSearchResponse, PlacesApiPlace } from "./types.js";

const PLACES_BASE = "https://places.googleapis.com/v1";
const DETAILS_FIELD_MASK = [
  "id",
  "displayName",
  "rating",
  "userRatingCount",
  "primaryTypeDisplayName",
  "formattedAddress",
  "location",
  "photos",
].join(",");

export class PlacesApiError extends Error {}

interface SearchHint {
  name?: string | null;
  searchQuery?: string | null;
  lat?: number | null;
  lng?: number | null;
}

async function textSearch(hint: SearchHint, apiKey: string, fetchImpl: typeof fetch): Promise<PlacesApiPlace | null> {
  const textQuery = hint.name || hint.searchQuery;
  if (!textQuery) return null;

  const url = assertSafeUrl(`${PLACES_BASE}/places:searchText`, "places_api");
  const body: Record<string, unknown> = { textQuery, pageSize: 1 };
  if (typeof hint.lat === "number" && typeof hint.lng === "number") {
    body.locationBias = {
      circle: { center: { latitude: hint.lat, longitude: hint.lng }, radius: 500 },
    };
  }

  const res = await fetchImpl(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": apiKey,
      "X-Goog-FieldMask": "places.id",
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    throw new PlacesApiError(`Places text search failed: HTTP ${res.status}`);
  }
  const data = (await res.json()) as PlacesApiSearchResponse;
  return data.places?.[0] ?? null;
}

async function getDetails(placeId: string, apiKey: string, fetchImpl: typeof fetch): Promise<PlacesApiPlace> {
  const url = assertSafeUrl(`${PLACES_BASE}/places/${encodeURIComponent(placeId)}`, "places_api");
  const res = await fetchImpl(url, {
    headers: {
      "X-Goog-Api-Key": apiKey,
      "X-Goog-FieldMask": DETAILS_FIELD_MASK,
    },
  });
  if (!res.ok) {
    throw new PlacesApiError(`Places details failed: HTTP ${res.status}`);
  }
  return (await res.json()) as PlacesApiPlace;
}

async function downloadPhoto(
  resourceName: string,
  destDir: string,
  index: number,
  apiKey: string,
  fetchImpl: typeof fetch,
): Promise<FetchedPhoto | null> {
  // The media endpoint itself lives on places.googleapis.com (in the "photo"
  // allowlist) and typically 302s to the actual CDN bytes; fetchFollowingSafeRedirects
  // validates every hop instead of blindly trusting `redirect: "follow"`.
  // Auth travels via the X-Goog-Api-Key header (not a `key=` query param) so
  // it never appears in a URL that could be logged or echoed in a redirect.
  const mediaUrl = `${PLACES_BASE}/${resourceName}/media?maxWidthPx=1600`;
  const res = await fetchFollowingSafeRedirects(
    mediaUrl,
    "photo",
    { headers: { "X-Goog-Api-Key": apiKey } },
    fetchImpl,
  );
  if (!res.ok || !res.body) return null;

  const buf = Buffer.from(await res.arrayBuffer());
  const format = sniffImageFormat(buf);
  if (!format) return null; // not a recognizable image; skip rather than save garbage

  // Zero-padded, extension-matches-actual-content filename: servable by
  // SessionStore (see SAFE_FILENAME there) and sorts in fetch order.
  const destPath = path.join(destDir, `places-${String(index).padStart(2, "0")}.${format}`);
  await writeFile(destPath, buf);
  return { filePath: destPath, width: null, height: null };
}

export interface PlacesApiFetchParams {
  apiKey: string;
  destDir: string;
  hint: SearchHint;
  placeId?: string | null;
  fetchImpl?: typeof fetch;
}

/**
 * Tier 1 fetcher: Places API (New). The API key only ever travels in
 * server -> Google requests; it is never written to logs or returned to
 * the client. Throws PlacesApiError on any API failure so callers can fall
 * back to the Playwright tier.
 */
export async function fetchPlaceViaPlacesApi(params: PlacesApiFetchParams): Promise<FetchedPlace> {
  const fetchImpl = params.fetchImpl ?? fetch;
  await mkdir(params.destDir, { recursive: true });

  let place: PlacesApiPlace | null = null;
  if (params.placeId && /^ChIJ/.test(params.placeId)) {
    place = await getDetails(params.placeId, params.apiKey, fetchImpl);
  } else {
    const found = await textSearch(params.hint, params.apiKey, fetchImpl);
    if (!found?.id) {
      throw new PlacesApiError("No matching place found via Places API text search");
    }
    place = await getDetails(found.id, params.apiKey, fetchImpl);
  }

  const mapped = mapPlacesApiPlace(place, params.hint.name || params.hint.searchQuery || "Unknown place");

  const photos: FetchedPhoto[] = [];
  for (let i = 0; i < mapped.photoResourceNames.length; i++) {
    const resourceName = mapped.photoResourceNames[i];
    if (!resourceName) continue;
    try {
      const photo = await downloadPhoto(resourceName, params.destDir, i, params.apiKey, fetchImpl);
      if (photo) photos.push(photo);
    } catch {
      // Skip individual photo failures; a partial gallery is still useful.
    }
  }

  return {
    name: mapped.name,
    rating: mapped.rating,
    reviewCount: mapped.reviewCount,
    category: mapped.category,
    address: mapped.address,
    lat: mapped.lat,
    lng: mapped.lng,
    placeId: mapped.placeId,
    photos,
    warning: photos.length === 0 ? "Places API returned no photos for this place." : null,
  };
}
