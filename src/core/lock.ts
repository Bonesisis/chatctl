import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fail } from "./errors.js";

/**
 * Per-account advisory lock so two concurrent commands never drive the same
 * Chrome at once (two overlapping `send`s would interleave keystrokes).
 *
 * mkdir is atomic on every POSIX filesystem, which is why the lock is a
 * directory rather than a file. A lock whose owning PID is gone is stale and
 * gets reclaimed -- otherwise a crashed command would wedge the account
 * forever.
 */
export interface LockHandle {
  release(): void;
}

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export function acquireLock(lockDir: string, label: string, opts: { staleMs?: number } = {}): LockHandle {
  const staleMs = opts.staleMs ?? 120_000;
  const dir = join(lockDir, `${label}.lock`);
  const pidFile = join(dir, "pid");

  const tryOnce = (): boolean => {
    try {
      mkdirSync(dirname(dir), { recursive: true });
      mkdirSync(dir);
      writeFileSync(pidFile, String(process.pid), { mode: 0o600 });
      return true;
    } catch {
      return false;
    }
  };

  if (tryOnce()) return makeHandle(dir);

  // Lock exists. Decide whether it is live or stale.
  let ownerPid = 0;
  let ageMs = Number.POSITIVE_INFINITY;
  try {
    ownerPid = Number.parseInt(readFileSync(pidFile, "utf8").trim(), 10);
    const { mtimeMs } = statSync(pidFile);
    ageMs = Date.now() - mtimeMs;
  } catch {
    /* treat unreadable lock as stale */
  }

  const stale = !ownerPid || !pidAlive(ownerPid) || ageMs > staleMs;
  if (!stale) {
    fail("E_LOCKED", `Account "${label}" is busy: another chatctl command (pid ${ownerPid}) holds the lock.`, {
      hint: "Wait for it to finish, or remove the lock directory if you are sure it crashed: " + dir,
    });
  }

  rmSync(dir, { recursive: true, force: true });
  if (!tryOnce()) {
    fail("E_LOCKED", `Could not acquire lock for account "${label}".`, { hint: `Check permissions on ${dir}` });
  }
  return makeHandle(dir);
}

function makeHandle(dir: string): LockHandle {
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      /* best effort */
    }
  };
  return { release };
}

/** Runs `fn` while holding the account lock, releasing it on every path. */
export async function withLock<T>(lockDir: string, label: string, fn: () => Promise<T>): Promise<T> {
  const handle = acquireLock(lockDir, label);
  try {
    return await fn();
  } finally {
    handle.release();
  }
}
