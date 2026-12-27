import { Router } from "express";
import type { AppDeps } from "../app.js";
import { resolveAndParseMapsUrl } from "../lib/maps/urlParser.js";
import { fetchPlaceViaPlacesApi, PlacesApiError } from "../lib/places/placesApiClient.js";
import { fetchPlaceViaBrowser, BotWallError } from "../lib/places/playwrightFetcher.js";
import { GOOGLE_MAPS_API_KEY } from "../config.js";
import type { FetchedPlace } from "../lib/places/types.js";
import type { FetchMode, PlaceData, PhotoItem } from "../../shared/types.js";

export function createPlaceRouter(deps: AppDeps): Router {
  const router = Router();

  router.post("/resolve", async (req, res) => {
    const url = req.body?.url;
    if (typeof url !== "string" || !url.trim()) {
      res.status(400).json({ error: "Missing 'url' in request body" });
      return;
    }

    let parsed;
    try {
      parsed = await resolveAndParseMapsUrl(url.trim());
    } catch (e) {
      res.status(400).json({ error: `Could not resolve this Google Maps URL: ${(e as Error).message}` });
      return;
    }

    const sessionId = await deps.sessionStore.createSession();
    const destDir = deps.sessionStore.photosDir(sessionId);
    const hint = { name: parsed.name, searchQuery: parsed.searchQuery, lat: parsed.lat, lng: parsed.lng };

    let fetchMode: FetchMode;
    let fetched: FetchedPlace;
    const warnings: string[] = [];

    if (GOOGLE_MAPS_API_KEY) {
      try {
        fetched = await fetchPlaceViaPlacesApi({
          apiKey: GOOGLE_MAPS_API_KEY,
          destDir,
          hint,
          placeId: parsed.placeId,
        });
        fetchMode = "places_api";
      } catch (e) {
        warnings.push(
          e instanceof PlacesApiError
            ? `Places API failed (${e.message}); falling back to browser fetch.`
            : `Places API failed unexpectedly; falling back to browser fetch.`,
        );
        fetched = await tryBrowserFetch(parsed.resolvedUrl, destDir, warnings);
        fetchMode = "playwright";
      }
    } else {
      fetched = await tryBrowserFetch(parsed.resolvedUrl, destDir, warnings);
      fetchMode = "playwright";
    }

    const photoFiles = await deps.sessionStore.listPhotoFiles(sessionId);
    const photos: PhotoItem[] = photoFiles.map((fileName) => ({
      id: fileName,
      url: `/session/${sessionId}/photos/${fileName}`,
      selected: true,
      source: "fetched",
    }));

    const combinedWarning = [...warnings, fetched.warning].filter(Boolean).join(" ") || null;

    const response: PlaceData = {
      name: fetched.name || parsed.name || parsed.searchQuery || "Unknown place",
      rating: fetched.rating,
      reviewCount: fetched.reviewCount,
      category: fetched.category,
      address: fetched.address,
      lat: fetched.lat ?? parsed.lat,
      lng: fetched.lng ?? parsed.lng,
      placeId: fetched.placeId ?? parsed.placeId,
      cid: parsed.cid,
      fetchMode,
      warning: combinedWarning,
      photos,
      sessionId,
    };
    res.json(response);
  });

  router.post("/manual", async (_req, res) => {
    const sessionId = await deps.sessionStore.createSession();
    const response: PlaceData = {
      name: "",
      rating: null,
      reviewCount: null,
      category: null,
      address: null,
      lat: null,
      lng: null,
      placeId: null,
      cid: null,
      fetchMode: "manual",
      warning: null,
      photos: [],
      sessionId,
    };
    res.json(response);
  });

  return router;
}

async function tryBrowserFetch(url: string, destDir: string, warnings: string[]): Promise<FetchedPlace> {
  try {
    return await fetchPlaceViaBrowser({ url, destDir });
  } catch (e) {
    warnings.push(
      e instanceof BotWallError
        ? `Browser fetch blocked: ${e.message} Use Manual Upload to add photos.`
        : `Browser fetch failed unexpectedly: ${(e as Error).message} Use Manual Upload to add photos.`,
    );
    return {
      name: "",
      rating: null,
      reviewCount: null,
      category: null,
      address: null,
      lat: null,
      lng: null,
      placeId: null,
      photos: [],
      warning: null,
    };
  }
}
