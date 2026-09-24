import type { Page } from "playwright-core";
import { resolveChain } from "../config/selectors.js";
import { log } from "../core/logger.js";

export interface IdentityResult {
  /** null means "could not determine", which is different from "not logged in". */
  email: string | null;
  name: string | null;
  loggedIn: boolean | null;
  source: "session-endpoint" | "dom" | "none";
  error?: string;
}

/**
 * Determines WHICH ChatGPT account is logged into this page.
 *
 * Primary source is the web app's own session endpoint, read from inside the
 * page so it carries that profile's cookies. That endpoint is internal and
 * undocumented: it can change shape or disappear without notice. It is
 * therefore treated as a *confirmation*, never as the security boundary --
 * guard G2 (which process owns the profile directory) is what actually keeps
 * accounts apart.
 */
export async function readIdentity(page: Page): Promise<IdentityResult> {
  try {
    const result = await page.evaluate(async () => {
      try {
        const res = await fetch("/api/auth/session", {
          credentials: "include",
          headers: { accept: "application/json" },
        });
        if (!res.ok) return { httpStatus: res.status, body: null as unknown };
        return { httpStatus: res.status, body: (await res.json()) as unknown };
      } catch (e) {
        return { httpStatus: 0, body: null as unknown, err: String(e) };
      }
    });

    if (result.httpStatus === 200 && result.body && typeof result.body === "object") {
      const body = result.body as { user?: { email?: string; name?: string } };
      if (body.user?.email) {
        return {
          email: body.user.email.toLowerCase(),
          name: body.user.name ?? null,
          loggedIn: true,
          source: "session-endpoint",
        };
      }
      // A 200 with an empty object is how the endpoint signals "no session".
      return { email: null, name: null, loggedIn: false, source: "session-endpoint" };
    }
    if (result.httpStatus === 401 || result.httpStatus === 403) {
      return { email: null, name: null, loggedIn: false, source: "session-endpoint" };
    }
    log.warn("session endpoint gave an unexpected status", { status: result.httpStatus });
  } catch (e) {
    log.warn("session endpoint unreadable", { error: String(e) });
  }

  return domFallback(page);
}

/**
 * Fallback when the session endpoint cannot be read. It can usually tell
 * logged-in from logged-out, but rarely yields an email -- which is why an
 * account configured with identityMode "strict" fails closed here rather than
 * accepting an unverified session.
 */
async function domFallback(page: Page): Promise<IdentityResult> {
  const login = await resolveChain(page, "loginWall");
  if (login.hit !== null) {
    return { email: null, name: null, loggedIn: false, source: "dom" };
  }
  const profile = await resolveChain(page, "accountMenuButton");
  if (profile.hit !== null) {
    let label: string | null = null;
    try {
      label = await profile.locator.first().getAttribute("aria-label");
    } catch {
      /* attribute is optional */
    }
    const email = label?.match(/[\w.+-]+@[\w-]+\.[\w.-]+/)?.[0]?.toLowerCase() ?? null;
    return { email, name: null, loggedIn: true, source: "dom" };
  }
  return { email: null, name: null, loggedIn: null, source: "none", error: "no identity signal on the page" };
}
