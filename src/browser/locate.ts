import { execFileSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { fail } from "../core/errors.js";

export interface BrowserInstall {
  /** macOS .app bundle, when there is one. Preferred for launching. */
  appBundle: string | null;
  /** Executable inside the bundle (or a bare binary on Linux). */
  binary: string;
  label: string;
  version: string | null;
}

interface Candidate {
  label: string;
  appBundle?: string;
  binary: string;
}

/**
 * Candidates in priority order. Real Google Chrome first because it is the
 * closest match to what a person actually logs into; Chrome for Testing next
 * because Playwright ships it and it needs no separate install.
 */
function candidates(): Candidate[] {
  const home = homedir();
  const out: Candidate[] = [];

  const macApps: Array<[string, string]> = [
    ["Google Chrome", "/Applications/Google Chrome.app"],
    ["Google Chrome", join(home, "Applications/Google Chrome.app")],
    ["Chromium", "/Applications/Chromium.app"],
    ["Google Chrome Beta", "/Applications/Google Chrome Beta.app"],
    ["Google Chrome Canary", "/Applications/Google Chrome Canary.app"],
    ["Microsoft Edge", "/Applications/Microsoft Edge.app"],
    ["Brave Browser", "/Applications/Brave Browser.app"],
  ];
  for (const [label, app] of macApps) {
    out.push({ label, appBundle: app, binary: join(app, "Contents/MacOS", basename(app, ".app")) });
  }

  // Playwright's browser registry (Chrome for Testing). No download is ever
  // triggered here -- we only use a build that is already on disk.
  const pwRoot = process.env.PLAYWRIGHT_BROWSERS_PATH || join(home, "Library/Caches/ms-playwright");
  for (const arch of ["chrome-mac-arm64", "chrome-mac"]) {
    for (const name of ["Google Chrome for Testing.app", "Chromium.app"]) {
      out.push({
        label: "Chrome for Testing (Playwright)",
        appBundle: join(pwRoot, "*", arch, name),
        binary: join(pwRoot, "*", arch, name, "Contents/MacOS", basename(name, ".app")),
      });
    }
  }

  for (const bin of [
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ]) {
    out.push({ label: basename(bin), binary: bin });
  }

  return out;
}

/** Expands a single `*` segment by picking the highest-sorting match. */
function resolveGlob(p: string): string | null {
  if (!p.includes("*")) return existsSync(p) ? p : null;
  const [head, tail] = p.split("*");
  if (head === undefined || tail === undefined) return null;
  const dir = head.replace(/\/$/, "");
  if (!existsSync(dir)) return null;
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return null;
  }
  const matches = entries
    .map((e) => join(dir, e) + tail)
    .filter((c) => existsSync(c))
    .sort();
  return matches.length ? (matches[matches.length - 1] as string) : null;
}

function versionOf(binary: string): string | null {
  try {
    return execFileSync(binary, ["--version"], { encoding: "utf8", timeout: 5000 }).trim() || null;
  } catch {
    return null;
  }
}

/**
 * Resolution order: explicit override -> account setting -> disk scan.
 * A miss is a hard error with an actionable install hint, never a silent
 * fallback to some other browser.
 */
export function locateBrowser(explicitPath?: string): BrowserInstall {
  const explicit = explicitPath ?? process.env.CHATCTL_BROWSER;
  if (explicit) {
    const p = explicit.replace(/\/$/, "");
    if (p.endsWith(".app")) {
      const binary = join(p, "Contents/MacOS", basename(p, ".app"));
      if (!existsSync(binary)) {
        fail("E_BROWSER_NOT_FOUND", `Configured browser app bundle has no executable: ${binary}`);
      }
      return { appBundle: p, binary, label: basename(p, ".app"), version: versionOf(binary) };
    }
    if (!existsSync(p)) {
      fail("E_BROWSER_NOT_FOUND", `Configured browser binary does not exist: ${p}`);
    }
    return { appBundle: null, binary: p, label: basename(p), version: versionOf(p) };
  }

  for (const c of candidates()) {
    const binary = resolveGlob(c.binary);
    if (!binary) continue;
    const appBundle = c.appBundle ? resolveGlob(c.appBundle) : null;
    return { appBundle, binary, label: c.label, version: versionOf(binary) };
  }

  fail("E_BROWSER_NOT_FOUND", "No Chromium-based browser found on this machine.", {
    hint:
      "Install Google Chrome, or fetch Chrome for Testing with:  npx playwright install chromium\n" +
      "You can also point chatctl at a specific build:  export CHATCTL_BROWSER='/Applications/Google Chrome.app'",
  });
}

/** All installs found, for `chatctl doctor`. */
export function listBrowsers(): BrowserInstall[] {
  const seen = new Set<string>();
  const out: BrowserInstall[] = [];
  for (const c of candidates()) {
    const binary = resolveGlob(c.binary);
    if (!binary || seen.has(binary)) continue;
    seen.add(binary);
    out.push({
      appBundle: c.appBundle ? resolveGlob(c.appBundle) : null,
      binary,
      label: c.label,
      version: versionOf(binary),
    });
  }
  return out;
}
