import type { Allowlist } from "../config/schema.js";

export type OriginVerdict =
  | { allowed: true; origin: string }
  | { allowed: false; reason: string; origin: string | null };

/**
 * Decides whether a URL's origin is one we are permitted to drive.
 *
 * The comparison is an exact match on `URL.origin` -- never a substring, a
 * suffix, or a regex over the hostname. That single choice is what defeats the
 * whole family of lookalikes at once:
 *
 *   https://chatgpt.com.evil.tld/c/...   -> origin is https://chatgpt.com.evil.tld
 *   https://evil.com/?r=https://chatgpt.com -> origin is https://evil.com
 *   http://chatgpt.com/c/...             -> origin carries the http: scheme
 *   https://chatgpt.com:8443/c/...       -> origin carries the port
 *   https://chatgpt.com@evil.tld/        -> host is evil.tld (userinfo is not the host)
 *   https://chatgpt.cоm/  (Cyrillic о)   -> URL normalises to xn--chatgpt-x6e.com
 *
 * None of those can equal an allowlisted origin string, so none of them pass.
 */
export function checkOrigin(rawUrl: string, allowlist: Allowlist): OriginVerdict {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return { allowed: false, reason: `not a parsable URL: ${truncate(rawUrl)}`, origin: null };
  }

  if (url.protocol !== "https:") {
    return { allowed: false, reason: `scheme must be https, got ${url.protocol}`, origin: url.origin };
  }
  // A null origin (data:, blob:, file:) can never match an https allowlist entry,
  // but reject it by name so the error message is useful.
  if (url.origin === "null") {
    return { allowed: false, reason: "opaque origin", origin: null };
  }
  if (!allowlist.origins.includes(url.origin)) {
    return {
      allowed: false,
      reason: `origin ${url.origin} is not allowlisted`,
      origin: url.origin,
    };
  }
  return { allowed: true, origin: url.origin };
}

function truncate(s: string, n = 80): string {
  return s.length > n ? s.slice(0, n) + "..." : s;
}
