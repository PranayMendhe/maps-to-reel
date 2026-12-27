import { assertSafeUrl, UnsafeUrlError, type UrlCategory } from "./ssrf.js";

const MAX_HOPS = 10;

export interface ResolveResult {
  finalUrl: string;
  hops: string[];
}

/**
 * Follows HTTP redirects one hop at a time, validating every hop (including
 * the starting URL and every Location target) against the SSRF allowlist
 * before it is ever requested. Never relies on fetch's automatic redirect
 * handling, since that would request the Location before we've vetted it.
 */
export async function resolveRedirects(
  startUrl: string,
  category: UrlCategory,
  fetchImpl: typeof fetch = fetch,
): Promise<ResolveResult> {
  let current = assertSafeUrl(startUrl, category).toString();
  const hops: string[] = [current];

  for (let i = 0; i < MAX_HOPS; i++) {
    const res = await fetchImpl(current, {
      method: "GET",
      redirect: "manual",
      headers: {
        "User-Agent":
          "Mozilla/5.0 (compatible; maps-to-reel/1.0; local research tool)",
      },
    });

    const isRedirect = res.status >= 300 && res.status < 400;
    if (!isRedirect) {
      return { finalUrl: current, hops };
    }

    const location = res.headers.get("location");
    if (!location) {
      throw new UnsafeUrlError(
        `Redirect response ${res.status} had no Location header`,
      );
    }

    const next = new URL(location, current).toString();
    assertSafeUrl(next, category);
    current = next;
    hops.push(current);
  }

  throw new UnsafeUrlError(`Too many redirects (> ${MAX_HOPS}) resolving ${startUrl}`);
}

/**
 * Like resolveRedirects, but for downloading content (photos): follows
 * redirects one hop at a time with the same per-hop SSRF validation, but
 * returns the live, unconsumed Response from the FINAL hop instead of
 * discarding its body. Using `redirect: "follow"` here would skip validating
 * intermediate Location headers; doing a separate resolve-then-fetch pass
 * would double-download the (potentially multi-MB) image body. This does
 * one fetch per hop, body intact.
 */
export async function fetchFollowingSafeRedirects(
  startUrl: string,
  category: UrlCategory,
  init: RequestInit,
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  let current = assertSafeUrl(startUrl, category).toString();

  for (let i = 0; i < MAX_HOPS; i++) {
    const res = await fetchImpl(current, { ...init, redirect: "manual" });

    const isRedirect = res.status >= 300 && res.status < 400;
    if (!isRedirect) return res;

    const location = res.headers.get("location");
    if (!location) {
      throw new UnsafeUrlError(`Redirect response ${res.status} had no Location header`);
    }

    const next = new URL(location, current).toString();
    assertSafeUrl(next, category);
    current = next;
  }

  throw new UnsafeUrlError(`Too many redirects (> ${MAX_HOPS}) resolving ${startUrl}`);
}
