export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Greedily wraps text into lines of at most `maxChars` characters, breaking
 * on word boundaries. Used as a defensive fallback alongside CSS wrapping so
 * long place names never render as a single clipped line.
 */
export function wrapTextLines(text: string, maxChars: number, maxLines = 3): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = "";

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length > maxChars && current) {
      lines.push(current);
      current = word;
    } else {
      current = candidate;
    }
    if (lines.length === maxLines - 1 && current.length >= maxChars) {
      break;
    }
  }
  if (current) lines.push(current);

  if (lines.length > maxLines) {
    const truncated = lines.slice(0, maxLines);
    const last = truncated[maxLines - 1]!;
    truncated[maxLines - 1] = last.replace(/.{0,3}$/, "...");
    return truncated;
  }
  return lines;
}

export function formatRatingBadge(rating: number | null, reviewCount: number | null): string | null {
  if (rating === null) return null;
  const stars = `★ ${rating.toFixed(1)}`;
  if (reviewCount === null) return stars;
  return `${stars} (${reviewCount.toLocaleString("en-US")})`;
}

export interface LowerThirdOptions {
  width: number;
  height: number;
  showName: boolean;
  showRatingBadge: boolean;
  showCategory: boolean;
  showAddress: boolean;
  name: string;
  category: string;
  address: string;
  rating: number | null;
  reviewCount: number | null;
}

const FONT_STACK =
  "'Helvetica Neue', Helvetica, Arial, 'Segoe UI', 'DejaVu Sans', sans-serif";

/** Renders a transparent-background lower-third overlay (place info card). */
export function buildLowerThirdHtml(opts: LowerThirdOptions): string {
  const isVertical = opts.height > opts.width;
  const pad = Math.round(opts.width * (isVertical ? 0.07 : 0.045));
  const nameSize = Math.round(opts.width * (isVertical ? 0.062 : 0.034));
  const metaSize = Math.round(opts.width * (isVertical ? 0.032 : 0.018));
  const maxCharsPerLine = isVertical ? 18 : 38;

  const nameLines = opts.showName ? wrapTextLines(opts.name, maxCharsPerLine, 2) : [];
  const badge = opts.showRatingBadge ? formatRatingBadge(opts.rating, opts.reviewCount) : null;

  const metaParts: string[] = [];
  if (badge) metaParts.push(escapeHtml(badge));
  if (opts.showCategory && opts.category) metaParts.push(escapeHtml(opts.category));

  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  html, body { width: ${opts.width}px; height: ${opts.height}px; background: transparent; overflow: hidden; }
  .scrim {
    position: absolute; left: 0; right: 0; bottom: 0; width: 100%;
    height: ${Math.round(opts.height * 0.38)}px;
    background: linear-gradient(to bottom, rgba(0,0,0,0) 0%, rgba(0,0,0,0.78) 65%, rgba(0,0,0,0.88) 100%);
  }
  .content {
    position: absolute; left: 0; right: 0; bottom: ${pad}px; padding: 0 ${pad}px;
    display: flex; flex-direction: column; gap: ${Math.round(nameSize * 0.22)}px;
    font-family: ${FONT_STACK}; color: #ffffff;
  }
  .name { font-size: ${nameSize}px; font-weight: 800; line-height: 1.12; text-shadow: 0 2px 10px rgba(0,0,0,0.55); }
  .meta { display: flex; align-items: center; gap: ${Math.round(metaSize * 0.8)}px; font-size: ${metaSize}px; font-weight: 600; color: #f0f0f0; flex-wrap: wrap; }
  .meta span.sep { opacity: 0.6; }
  .address { font-size: ${Math.round(metaSize * 0.88)}px; font-weight: 500; color: #d8d8d8; }
</style>
</head>
<body>
  <div class="scrim"></div>
  <div class="content">
    ${nameLines.length ? `<div class="name">${nameLines.map(escapeHtml).join("<br/>")}</div>` : ""}
    ${metaParts.length ? `<div class="meta">${metaParts.join("<span class=\"sep\">&nbsp;&middot;&nbsp;</span>")}</div>` : ""}
    ${opts.showAddress && opts.address ? `<div class="address">${escapeHtml(opts.address)}</div>` : ""}
  </div>
</body>
</html>`;
}

export interface CaptionSlideOptions {
  width: number;
  height: number;
  text: string;
}

/** Renders a full-bleed opaque intro/outro caption slide. */
export function buildCaptionSlideHtml(opts: CaptionSlideOptions): string {
  const isVertical = opts.height > opts.width;
  const fontSize = Math.round(opts.width * (isVertical ? 0.085 : 0.05));
  const maxCharsPerLine = isVertical ? 16 : 32;
  const lines = wrapTextLines(opts.text, maxCharsPerLine, 4);

  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  html, body { width: ${opts.width}px; height: ${opts.height}px; overflow: hidden; }
  body {
    display: flex; align-items: center; justify-content: center;
    background: radial-gradient(circle at 50% 40%, #202733 0%, #0b0e14 75%);
    font-family: ${FONT_STACK};
  }
  .text {
    color: #ffffff; font-size: ${fontSize}px; font-weight: 800; text-align: center;
    line-height: 1.25; padding: 0 8%; text-shadow: 0 2px 14px rgba(0,0,0,0.5);
  }
</style>
</head>
<body>
  <div class="text">${lines.map(escapeHtml).join("<br/>")}</div>
</body>
</html>`;
}
