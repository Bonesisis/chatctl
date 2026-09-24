import { findPortOwner, fetchVersion } from "../browser/endpoint.js";
import type { ResolvedAccount } from "../accounts/registry.js";

export interface OwnershipVerdict {
  ok: boolean;
  pid: number | null;
  actualProfileDir: string | null;
  expectedProfileDir: string;
  reason?: string;
}

/**
 * Guard G2: prove that the browser answering on this account's debug port was
 * really started with this account's profile directory.
 *
 * This is the hard account boundary, and it is deliberately the *only* check
 * that carries that weight. Page DOM can drift, the session endpoint is
 * undocumented and can change -- but which process holds a listening socket,
 * and what argv it was started with, comes from the kernel. If this check
 * passes, the cookie jar being driven is physically the one belonging to this
 * account, because Chrome keeps one process per user-data-dir.
 */
export function checkProfileOwnership(account: ResolvedAccount): OwnershipVerdict {
  const owner = findPortOwner(account.debugPort);
  if (!owner) {
    return {
      ok: false,
      pid: null,
      actualProfileDir: null,
      expectedProfileDir: account.profileDir,
      reason: `nothing is listening on port ${account.debugPort}`,
    };
  }
  if (owner.userDataDir === null) {
    return {
      ok: false,
      pid: owner.pid,
      actualProfileDir: null,
      expectedProfileDir: account.profileDir,
      reason: `pid ${owner.pid} holds the port but was not started with --user-data-dir`,
    };
  }
  if (normalize(owner.userDataDir) !== normalize(account.profileDir)) {
    return {
      ok: false,
      pid: owner.pid,
      actualProfileDir: owner.userDataDir,
      expectedProfileDir: account.profileDir,
      reason: `port ${account.debugPort} is owned by a browser using a different profile`,
    };
  }
  return { ok: true, pid: owner.pid, actualProfileDir: owner.userDataDir, expectedProfileDir: account.profileDir };
}

/** Guard G3: the endpoint answers and identifies as a Chromium browser. */
export async function checkEndpoint(account: ResolvedAccount): Promise<{ ok: boolean; browser: string | null; reason?: string }> {
  const v = await fetchVersion(account.debugPort);
  if (!v) return { ok: false, browser: null, reason: `no DevTools endpoint on port ${account.debugPort}` };
  if (!/^(Chrome|HeadlessChrome|Chromium|Edg)\//i.test(v.Browser)) {
    return { ok: false, browser: v.Browser, reason: `endpoint is not a Chromium browser (${v.Browser})` };
  }
  return { ok: true, browser: v.Browser };
}

function normalize(p: string): string {
  return p.replace(/\/+$/, "");
}
