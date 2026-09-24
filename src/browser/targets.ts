import type { Page } from "playwright-core";
import type { CdpConnection } from "./connect.js";
import { log } from "../core/logger.js";

export interface RawTarget {
  page: Page;
  /** CDP target id: unique per tab, but NOT stable across close/reopen. */
  targetId: string;
  url: string;
  title: string;
}

/**
 * Inventories every open tab with its CDP target id.
 *
 * The target id comes from `Target.getTargetInfo` over a per-page CDP session,
 * which is the only reliable way to get it: Playwright's public Page API does
 * not expose it, and correlating by URL breaks the moment two tabs show the
 * same conversation -- exactly the case we must be able to tell apart.
 */
export async function inventory(conn: CdpConnection): Promise<RawTarget[]> {
  const pages = conn.context.pages();
  const out: RawTarget[] = [];

  for (const page of pages) {
    if (page.isClosed()) continue;
    let targetId: string;
    try {
      const session = await conn.context.newCDPSession(page);
      const info = (await session.send("Target.getTargetInfo")) as { targetInfo: { targetId: string } };
      targetId = info.targetInfo.targetId;
      await session.detach().catch(() => {});
    } catch (e) {
      log.warn("could not read target id; skipping tab", { url: safeUrl(page), error: String(e) });
      continue;
    }

    let title = "";
    try {
      title = await page.title();
    } catch {
      /* a tab mid-navigation has no title yet; not fatal */
    }

    out.push({ page, targetId, url: safeUrl(page), title });
  }

  // Stable ordering so index-based output is reproducible between runs.
  out.sort((a, b) => a.targetId.localeCompare(b.targetId));
  return out;
}

function safeUrl(page: Page): string {
  try {
    return page.url();
  } catch {
    return "";
  }
}

export function shortId(targetId: string, n = 12): string {
  return targetId.length <= n ? targetId : targetId.slice(0, n);
}
