import { existsSync, mkdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { findPortOwner } from "../browser/endpoint.js";
import type { ResolvedAccount } from "./registry.js";

export type ProfileState = "missing" | "empty" | "ready";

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

  // "Default/Cookies" is the marker that Chrome has created a real profile
  // here. Its presence does not prove a ChatGPT login -- only the live
  // identity check (guard G8) can do that.
  const cookieDb = join(dir, "Default", "Cookies");
  const hasCookies = existsSync(cookieDb) && safeSize(cookieDb) > 0;

  return {
    dir,
    state: hasCookies ? "ready" : "empty",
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
