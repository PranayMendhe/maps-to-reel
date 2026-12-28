import type { PlacesApiPlace } from "./types.js";

export interface MappedPlace {
  name: string;
  rating: number | null;
  reviewCount: number | null;
  category: string | null;
  address: string | null;
  lat: number | null;
  lng: number | null;
  placeId: string | null;
  photoResourceNames: string[];
}

/** Pure mapping from a Places API (New) Place resource to our internal shape. */
export function mapPlacesApiPlace(place: PlacesApiPlace, fallbackName: string): MappedPlace {
  return {
    name: place.displayName?.text?.trim() || fallbackName,
    rating: typeof place.rating === "number" ? place.rating : null,
    reviewCount: typeof place.userRatingCount === "number" ? place.userRatingCount : null,
    category: place.primaryTypeDisplayName?.text?.trim() || null,
    address: place.formattedAddress?.trim() || null,
    lat: place.location?.latitude ?? null,
    lng: place.location?.longitude ?? null,
    placeId: place.id ?? null,
    photoResourceNames: (place.photos ?? [])
      .map((p) => p.name)
      .filter((n): n is string => Boolean(n))
      .slice(0, 10),
  };
}
