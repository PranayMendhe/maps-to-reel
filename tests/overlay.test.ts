import { describe, it, expect } from "vitest";
import {
  escapeHtml,
  wrapTextLines,
  formatRatingBadge,
  buildLowerThirdHtml,
  buildCaptionSlideHtml,
} from "../src/server/lib/render/overlay.js";

describe("escapeHtml", () => {
  it("escapes all five HTML-significant characters", () => {
    expect(escapeHtml(`<script>alert("x")</script> & 'q'`)).toBe(
      "&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;q&#39;",
    );
  });

  it("leaves plain text untouched", () => {
    expect(escapeHtml("Lalbagh Botanical Garden")).toBe("Lalbagh Botanical Garden");
  });
});

describe("wrapTextLines", () => {
  it("wraps on word boundaries without splitting words", () => {
    const lines = wrapTextLines("Lalbagh Botanical Garden Main Entrance", 15, 4);
    for (const line of lines) expect(line.length).toBeLessThanOrEqual(18); // allows one overflow word
    expect(lines.join(" ")).toContain("Lalbagh");
  });

  it("never exceeds maxLines, truncating with an ellipsis", () => {
    const longText = "Word ".repeat(100).trim();
    const lines = wrapTextLines(longText, 10, 2);
    expect(lines.length).toBeLessThanOrEqual(2);
    expect(lines[lines.length - 1]).toMatch(/\.\.\.$/);
  });

  it("handles short text as a single line", () => {
    expect(wrapTextLines("Short Name", 40, 3)).toEqual(["Short Name"]);
  });

  it("handles empty input gracefully", () => {
    expect(wrapTextLines("", 20, 3)).toEqual([]);
  });
});

describe("formatRatingBadge", () => {
  it("formats rating with review count and thousands separators", () => {
    expect(formatRatingBadge(4.7, 1240)).toBe("★ 4.7 (1,240)");
  });

  it("formats rating alone when review count is missing", () => {
    expect(formatRatingBadge(4.7, null)).toBe("★ 4.7");
  });

  it("returns null when rating is missing", () => {
    expect(formatRatingBadge(null, 1240)).toBeNull();
  });
});

describe("buildLowerThirdHtml", () => {
  const base = {
    width: 1080,
    height: 1920,
    showName: true,
    showRatingBadge: true,
    showCategory: true,
    showAddress: true,
    name: "Lalbagh Botanical Garden",
    category: "Botanical garden",
    address: "Lalbagh Rd, Bengaluru",
    rating: 4.6,
    reviewCount: 54213,
  };

  it("escapes a maliciously-crafted place name instead of injecting raw HTML", () => {
    const html = buildLowerThirdHtml({ ...base, name: `<img src=x onerror=alert(1)>` });
    expect(html).not.toContain("<img src=x onerror=alert(1)>");
    expect(html).toContain("&lt;img");
    expect(html).toContain("onerror=alert(1)&gt;");
  });

  it("includes the rating badge and category when toggled on", () => {
    const html = buildLowerThirdHtml(base);
    expect(html).toContain("★ 4.6");
    expect(html).toContain("54,213");
    expect(html).toContain("Botanical garden");
    expect(html).toContain("Lalbagh Rd, Bengaluru");
  });

  it("omits fields whose toggle is false", () => {
    const html = buildLowerThirdHtml({ ...base, showCategory: false, showAddress: false, showRatingBadge: false });
    expect(html).not.toContain("Botanical garden");
    expect(html).not.toContain("Lalbagh Rd, Bengaluru");
    expect(html).not.toContain("★");
  });

  it("sets a transparent background so the overlay composites cleanly", () => {
    const html = buildLowerThirdHtml(base);
    expect(html).toContain("background: transparent");
  });
});

describe("buildCaptionSlideHtml", () => {
  it("escapes injected text", () => {
    const html = buildCaptionSlideHtml({ width: 1080, height: 1920, text: "<b>hi</b>" });
    expect(html).not.toContain("<b>hi</b>");
    expect(html).toContain("&lt;b&gt;hi&lt;/b&gt;");
  });

  it("renders an opaque background (not transparent) for standalone slides", () => {
    const html = buildCaptionSlideHtml({ width: 1920, height: 1080, text: "Welcome" });
    expect(html).toContain("background: radial-gradient");
  });
});
