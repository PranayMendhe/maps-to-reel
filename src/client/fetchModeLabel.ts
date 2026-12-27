/** Human-readable label for a FetchMode, shown in the UI badge/status line instead of the raw enum value. */
export function fetchModeLabel(mode: string): string {
  switch (mode) {
    case "places_api":
      return "Places API";
    case "playwright":
      return "Zero-key browser fetch";
    default:
      return "Manual";
  }
}
