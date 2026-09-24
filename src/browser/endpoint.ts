import { execFileSync } from "node:child_process";
import { fail } from "../core/errors.js";

export interface BrowserVersionInfo {
  Browser: string;
  "Protocol-Version": string;
  "User-Agent": string;
  webSocketDebuggerUrl: string;
}

export interface ProcessOwner {
  pid: number;
  command: string;
  userDataDir: string | null;
  debugPort: number | null;
}

const base = (port: number) => `http://127.0.0.1:${port}`;

export async function fetchVersion(port: number, timeoutMs = 3000): Promise<BrowserVersionInfo | null> {
  try {
    const res = await fetch(`${base(port)}/json/version`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return null;
    return (await res.json()) as BrowserVersionInfo;
  } catch {
    return null;
  }
}

export async function isEndpointUp(port: number): Promise<boolean> {
  return (await fetchVersion(port, 1500)) !== null;
}

export async function waitForEndpoint(port: number, timeoutMs = 25_000): Promise<BrowserVersionInfo> {
  const deadline = Date.now() + timeoutMs;
  let last: BrowserVersionInfo | null = null;
  while (Date.now() < deadline) {
    last = await fetchVersion(port, 1500);
    if (last) return last;
    await sleep(400);
  }
  fail("E_ENDPOINT_UNREACHABLE", `Chrome did not expose a DevTools endpoint on port ${port} within ${timeoutMs}ms.`, {
    hint: "Check whether the browser window opened. If a profile is already running elsewhere, Chrome silently reuses it.",
  });
}

/**
 * Guard G2's evidence gatherer: which process actually owns the debug port, and
 * which --user-data-dir was it started with.
 *
 * This is the hard account boundary. Everything else (page DOM, the session
 * endpoint) can be spoofed or can drift; the kernel's view of who holds the
 * listening socket cannot.
 */
export function findPortOwner(port: number): ProcessOwner | null {
  const pid = lsofPid(port);
  if (pid === null) return null;
  let command: string;
  try {
    command = execFileSync("ps", ["-o", "command=", "-p", String(pid)], { encoding: "utf8", timeout: 5000 }).trim();
  } catch {
    return { pid, command: "", userDataDir: null, debugPort: null };
  }
  return {
    pid,
    command,
    userDataDir: extractFlag(command, "--user-data-dir"),
    debugPort: toInt(extractFlag(command, "--remote-debugging-port")),
  };
}

function lsofPid(port: number): number | null {
  try {
    const out = execFileSync("lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-t"], {
      encoding: "utf8",
      timeout: 5000,
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    const first = out.split(/\s+/)[0];
    const pid = first ? Number.parseInt(first, 10) : Number.NaN;
    return Number.isFinite(pid) ? pid : null;
  } catch {
    // lsof exits non-zero when nothing listens on the port.
    return null;
  }
}

/**
 * Chrome's own argv is the source of truth. Values may be quoted or contain
 * spaces (macOS home paths often do), so we accept `--flag=value` up to the
 * next ` --`, which is how Chrome separates its switches.
 */
export function extractFlag(command: string, flag: string): string | null {
  const idx = command.indexOf(`${flag}=`);
  if (idx === -1) return null;
  const rest = command.slice(idx + flag.length + 1);
  const next = rest.indexOf(" --");
  const value = (next === -1 ? rest : rest.slice(0, next)).trim();
  return value.replace(/^["']|["']$/g, "") || null;
}

function toInt(v: string | null): number | null {
  if (v === null) return null;
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) ? n : null;
}

export function isPortFree(port: number): boolean {
  return lsofPid(port) === null;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
