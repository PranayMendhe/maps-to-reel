import { describe, it, expect } from "vitest";
import { fetchModeLabel } from "../src/client/fetchModeLabel.js";

describe("fetchModeLabel", () => {
  it("maps places_api to a readable label", () => {
    expect(fetchModeLabel("places_api")).toBe("Places API");
  });

  it("maps playwright to a readable label", () => {
    expect(fetchModeLabel("playwright")).toBe("Zero-key browser fetch");
  });

  it("maps manual (and any unrecognized value) to 'Manual'", () => {
    expect(fetchModeLabel("manual")).toBe("Manual");
    expect(fetchModeLabel("something-unexpected")).toBe("Manual");
  });
});
