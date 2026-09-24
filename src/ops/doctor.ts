import { accessSync, constants, existsSync } from "node:fs";
import { join } from "node:path";
import { arch, platform, release } from "node:os";
import { listBrowsers } from "../browser/locate.js";
import { isPortFree } from "../browser/endpoint.js";
import { listAccounts } from "../accounts/registry.js";
import { chatctlHome, ensureHome, packagedConfigDir } from "../config/paths.js";
import { loadAllowlist, loadSelectors } from "../config/load.js";

export interface CheckRow {
  name: string;
  status: "ok" | "warn" | "fail";
  detail: string;
}

/**
 * Portability check. This is the first thing to run on a new machine: it
 * reports exactly what is missing instead of letting a later command fail with
 * something indirect.
 */
export function doctor(): CheckRow[] {
  const rows: CheckRow[] = [];

  rows.push({ name: "platform", status: "ok", detail: `${platform()} ${release()} (${arch()})` });
  // Keep in sync with package.json "engines". Node 20 reached end of life in
  // April 2026 and its bundled undici breaks jsdom, which the test suite uses.
  const MIN_NODE = 22;
  rows.push({
    name: "node",
    status: majorVersion() >= MIN_NODE ? "ok" : "fail",
    detail: `${process.version}${majorVersion() >= MIN_NODE ? "" : ` -- chatctl needs Node ${MIN_NODE} or newer`}`,
  });

  for (const tool of ["lsof", "ps"]) {
    const found = which(tool);
    rows.push({
      name: `tool: ${tool}`,
      status: found ? "ok" : "fail",
      detail: found ?? `not found -- guard G2 (profile ownership) cannot run without ${tool}`,
    });
  }

  const browsers = listBrowsers();
  if (browsers.length === 0) {
    rows.push({
      name: "browser",
      status: "fail",
      detail: "no Chromium-based browser found. Install Google Chrome, or run:  npx playwright install chromium",
    });
  } else {
    const first = browsers[0];
    rows.push({
      name: "browser",
      status: "ok",
      detail: `${first?.version ?? first?.label} -- ${first?.appBundle ?? first?.binary}`,
    });
    for (const b of browsers.slice(1)) {
      rows.push({ name: "browser (also found)", status: "ok", detail: `${b.version ?? b.label} -- ${b.appBundle ?? b.binary}` });
    }
  }

  try {
    ensureHome();
    const home = chatctlHome();
    accessSync(home, constants.R_OK | constants.W_OK);
    rows.push({ name: "state dir", status: "ok", detail: home });
  } catch (e) {
    rows.push({ name: "state dir", status: "fail", detail: `${chatctlHome()} is not writable: ${String(e)}` });
  }

  try {
    const dir = packagedConfigDir();
    const allow = loadAllowlist();
    const sel = loadSelectors();
    rows.push({
      name: "config",
      status: existsSync(dir) ? "ok" : "fail",
      detail: `allowlist v${allow.version} (${allow.origins.length} origins), selectors v${sel.version} verified ${sel.verifiedAt ?? "?"}`,
    });
  } catch (e) {
    rows.push({ name: "config", status: "fail", detail: String(e) });
  }

  const accounts = listAccounts();
  if (accounts.length === 0) {
    rows.push({ name: "accounts", status: "warn", detail: "none configured yet -- run:  chatctl account add <alias>" });
  } else {
    for (const a of accounts) {
      const free = isPortFree(a.debugPort);
      rows.push({
        name: `account: ${a.alias}`,
        status: "ok",
        detail: `port ${a.debugPort} ${free ? "free (browser not running)" : "in use"}, profile ${a.profileDir}`,
      });
    }
  }

  return rows;
}

function majorVersion(): number {
  return Number.parseInt(process.version.replace(/^v/, "").split(".")[0] ?? "0", 10);
}

/** PATH lookup without invoking a shell, so no argument ever gets concatenated into one. */
function which(cmd: string): string | null {
  const dirs = (process.env.PATH ?? "").split(":").filter(Boolean);
  // lsof lives in /usr/sbin on macOS, which is not always on a non-login PATH.
  for (const dir of [...dirs, "/usr/bin", "/bin", "/usr/sbin", "/sbin"]) {
    const candidate = join(dir, cmd);
    try {
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {
      continue;
    }
  }
  return null;
}
