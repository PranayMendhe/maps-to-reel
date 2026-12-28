import { describe, it, expect } from "vitest";
import { mapPlacesApiPlace } from "../src/server/lib/places/mapPlacesResponse.js";

describe("mapPlacesApiPlace", () => {
  it("maps a full Places API (New) response", () => {
    const mapped = mapPlacesApiPlace(
      {
        id: "ChIJabc123",
        displayName: { text: "Lalbagh Botanical Garden" },
        rating: 4.6,
        userRatingCount: 54213,
        primaryTypeDisplayName: { text: "Botanical garden" },
        formattedAddress: "Lalbagh Rd, Bengaluru, Karnataka, India",
        location: { latitude: 12.9494158, longitude: 77.5846805 },
        photos: [
          { name: "places/ChIJabc123/photos/p1", widthPx: 4032, heightPx: 3024 },
          { name: "places/ChIJabc123/photos/p2", widthPx: 3000, heightPx: 2000 },
        ],
      },
      "fallback",
    );

    expect(mapped.name).toBe("Lalbagh Botanical Garden");
    expect(mapped.rating).toBe(4.6);
    expect(mapped.reviewCount).toBe(54213);
    expect(mapped.category).toBe("Botanical garden");
    expect(mapped.address).toBe("Lalbagh Rd, Bengaluru, Karnataka, India");
    expect(mapped.lat).toBeCloseTo(12.9494158);
    expect(mapped.lng).toBeCloseTo(77.5846805);
    expect(mapped.placeId).toBe("ChIJabc123");
    expect(mapped.photoResourceNames).toEqual([
      "places/ChIJabc123/photos/p1",
      "places/ChIJabc123/photos/p2",
    ]);
  });

  it("falls back to the search hint name when displayName is missing", () => {
    const mapped = mapPlacesApiPlace({}, "Search Query Name");
    expect(mapped.name).toBe("Search Query Name");
  });

  it("caps photos at 10 and tolerates missing fields", () => {
    const photos = Array.from({ length: 15 }, (_, i) => ({ name: `places/x/photos/p${i}` }));
    const mapped = mapPlacesApiPlace({ photos }, "x");
    expect(mapped.photoResourceNames).toHaveLength(10);
  });

  it("returns nulls for absent rating/review/category/address", () => {
    const mapped = mapPlacesApiPlace({ displayName: { text: "Bare Place" } }, "x");
    expect(mapped.rating).toBeNull();
    expect(mapped.reviewCount).toBeNull();
    expect(mapped.category).toBeNull();
    expect(mapped.address).toBeNull();
    expect(mapped.lat).toBeNull();
    expect(mapped.lng).toBeNull();
  });
});
