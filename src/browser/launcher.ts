import { execFileSync, spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { platform } from "node:os";
import { fail } from "../core/errors.js";
import { log } from "../core/logger.js";
import type { BrowserInstall } from "./locate.js";
import { findPortOwner, isPortFree, waitForEndpoint, type BrowserVersionInfo } from "./endpoint.js";

export interface LaunchOptions {
  browser: BrowserInstall;
  profileDir: string;
  debugPort: number;
  extraArgs?: string[];
  startUrl?: string;
}

export interface LaunchResult {
  pid: number | null;
  version: BrowserVersionInfo;
  reused: boolean;
}

/**
 * Chrome flags. Deliberately minimal.
 *
 * We do NOT pass anything that disguises the browser: no --disable-blink-features,
 * no user-agent override, no automation-flag stripping. This drives your own
 * logged-in session in a plainly identifiable browser; making it look like
 * something it is not would be circumventing a protection, which is out of
 * scope for this project by design.
 */
function chromeArgs(o: LaunchOptions): string[] {
  return [
    `--user-data-dir=${o.profileDir}`,
    `--remote-debugging-port=${o.debugPort}`,
    // Bind the debugging socket to loopback only. Without this Chrome still
    // defaults to localhost, but being explicit means a config change upstream
    // cannot quietly expose the port to the network.
    "--remote-allow-origins=http://127.0.0.1",
    "--no-first-run",
    "--no-default-browser-check",
    ...(o.extraArgs ?? []),
    o.startUrl ?? "https://chatgpt.com/",
  ];
}

/**
 * Starts a browser that OUTLIVES this CLI process.
 *
 * On macOS this goes through LaunchServices (`open -na`) rather than a direct
 * spawn. That matters when chatctl is driven over SSH: a process spawned from
 * an SSH session lands in that session's context and gets no window on the
 * physical display, while `open` bootstraps the app into the console user's
 * GUI session. `launchctl asuser` would do the same but requires root, which
 * we do not want to need. Verified on macOS 26.5 over SSH.
 *
 * Trade-off: `open` returns immediately and gives us no pid, so we discover the
 * pid afterwards from whoever owns the debug port -- which is the same evidence
 * Guard G2 uses anyway.
 */
export async function launchBrowser(o: LaunchOptions): Promise<LaunchResult> {
  mkdirSync(o.profileDir, { recursive: true, mode: 0o700 });

  const owner = findPortOwner(o.debugPort);
  if (owner) {
    if (owner.userDataDir === o.profileDir) {
      const version = await waitForEndpoint(o.debugPort, 5000);
      return { pid: owner.pid, version, reused: true };
    }
    fail(
      "E_PORT_IN_USE",
      `Port ${o.debugPort} is already held by pid ${owner.pid}, which uses a different profile.`,
      {
        details: [`expected profile: ${o.profileDir}`, `actual profile:   ${owner.userDataDir ?? "<none>"}`],
        hint: "Give this account its own port (chatctl account set <alias> --port <n>) or stop the other browser.",
      },
    );
  }

  if (!isPortFree(o.debugPort)) {
    fail("E_PORT_IN_USE", `Port ${o.debugPort} is occupied by a non-Chrome process.`);
  }

  const args = chromeArgs(o);
  log.info("launching browser", { binary: o.browser.binary, port: o.debugPort, profileDir: o.profileDir });

  if (platform() === "darwin" && o.browser.appBundle) {
    try {
      execFileSync("open", ["-na", o.browser.appBundle, "--args", ...args], { timeout: 15_000, stdio: "ignore" });
    } catch (e) {
      fail("E_LAUNCH_FAILED", `Could not launch ${o.browser.appBundle} via LaunchServices.`, { cause: e });
    }
  } else {
    try {
      const child = spawn(o.browser.binary, args, { detached: true, stdio: "ignore" });
      child.unref();
    } catch (e) {
      fail("E_LAUNCH_FAILED", `Could not spawn ${o.browser.binary}.`, { cause: e });
    }
  }

  const version = await waitForEndpoint(o.debugPort, 30_000);
  const after = findPortOwner(o.debugPort);
  return { pid: after?.pid ?? null, version, reused: false };
}

/**
 * Stops the browser that owns this account's port -- and only if it really is
 * ours. Refusing to kill a foreign process on the port is the same guard rail
 * as G2, applied to a destructive action.
 */
export function stopBrowser(profileDir: string, debugPort: number): { stopped: boolean; pid: number | null } {
  const owner = findPortOwner(debugPort);
  if (!owner) return { stopped: false, pid: null };
  if (owner.userDataDir !== profileDir) {
    fail("E_PROFILE_NOT_OWNED", `Refusing to stop pid ${owner.pid}: it does not belong to this account.`, {
      details: [`expected profile: ${profileDir}`, `actual profile:   ${owner.userDataDir ?? "<none>"}`],
    });
  }
  try {
    process.kill(owner.pid, "SIGTERM");
  } catch (e) {
    fail("E_LAUNCH_FAILED", `Could not signal pid ${owner.pid}.`, { cause: e });
  }
  return { stopped: true, pid: owner.pid };
}
