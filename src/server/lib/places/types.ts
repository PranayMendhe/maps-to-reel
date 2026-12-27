export interface FetchedPhoto {
  /** Local absolute path on disk, already downloaded into the session dir. */
  filePath: string;
  width: number | null;
  height: number | null;
}

export interface FetchedPlace {
  name: string;
  rating: number | null;
  reviewCount: number | null;
  category: string | null;
  address: string | null;
  lat: number | null;
  lng: number | null;
  placeId: string | null;
  photos: FetchedPhoto[];
  warning: string | null;
}

/** Raw shape of a Places API (New) Place resource, fields we actually use. */
export interface PlacesApiPlace {
  id?: string;
  displayName?: { text?: string };
  rating?: number;
  userRatingCount?: number;
  primaryTypeDisplayName?: { text?: string };
  formattedAddress?: string;
  location?: { latitude?: number; longitude?: number };
  photos?: Array<{ name?: string; widthPx?: number; heightPx?: number }>;
}

export interface PlacesApiSearchResponse {
  places?: PlacesApiPlace[];
}
