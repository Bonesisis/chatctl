import { existsSync, mkdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { findPortOwner } from "../browser/endpoint.js";
import type { ResolvedAccount } from "./registry.js";

/**
 * What is on disk, and nothing more.
 *
 * "initialized" deliberately does NOT mean "logged in" or "ready to use": it
 * only means Chrome has written a profile here. Whether a ChatGPT account is
 * signed in can only be answered by the live identity check (guard G8), which
 * `chatctl status` performs. An earlier "ready" read as a green light it could
 * not actually give.
 */
export type ProfileState = "missing" | "empty" | "initialized";

export interface ProfileInfo {
  dir: string;
  state: ProfileState;
  /** Chrome writes these once a profile has actually been used. */
  hasCookies: boolean;
  running: boolean;
  pid: number | null;
  /** True when some OTHER process holds this account's port. */
  portHijacked: boolean;
}

export function ensureProfileDir(dir: string): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
}

export function inspectProfile(account: ResolvedAccount): ProfileInfo {
  const dir = account.profileDir;
  const owner = findPortOwner(account.debugPort);
  const running = owner !== null && owner.userDataDir === dir;
  const portHijacked = owner !== null && owner.userDataDir !== dir;

  if (!existsSync(dir)) {
    return { dir, state: "missing", hasCookies: false, running: false, pid: null, portHijacked };
  }

  // "Default/Cookies" only marks that Chrome has created a profile here. It
  // says nothing about a ChatGPT login -- Chrome writes it on first launch,
  // before any site is visited. Only guard G8 can answer the login question.
  const cookieDb = join(dir, "Default", "Cookies");
  const hasCookies = existsSync(cookieDb) && safeSize(cookieDb) > 0;

  return {
    dir,
    state: hasCookies ? "initialized" : "empty",
    hasCookies,
    running,
    pid: running ? owner?.pid ?? null : null,
    portHijacked,
  };
}

function safeSize(p: string): number {
  try {
    return statSync(p).size;
  } catch {
    return 0;
  }
}
