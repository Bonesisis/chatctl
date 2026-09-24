import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { existsSync, mkdirSync } from "node:fs";

/** Root for all runtime state. Never inside the repo -- it holds cookies. */
export function chatctlHome(): string {
  const override = process.env.CHATCTL_HOME;
  return override ? expandTilde(override) : join(homedir(), ".chatctl");
}

export const paths = {
  home: chatctlHome,
  config: () => join(chatctlHome(), "config.json"),
  accounts: () => join(chatctlHome(), "accounts.json"),
  aliases: () => join(chatctlHome(), "aliases.json"),
  state: () => join(chatctlHome(), "state.json"),
  profiles: () => join(chatctlHome(), "profiles"),
  profileFor: (alias: string) => join(chatctlHome(), "profiles", alias),
  run: () => join(chatctlHome(), "run"),
  logFile: () => join(chatctlHome(), "logs", "chatctl.log"),
};

export function expandTilde(p: string): string {
  if (p === "~") return homedir();
  if (p.startsWith("~/")) return join(homedir(), p.slice(2));
  return p;
}

/** Turns an absolute path back into ~/... form for readable output. */
export function contractTilde(p: string): string {
  const h = homedir();
  return p === h ? "~" : p.startsWith(h + "/") ? "~" + p.slice(h.length) : p;
}

/**
 * Creates ~/.chatctl with 0700. The mode matters: profile directories below it
 * contain live session cookies for every configured account.
 */
export function ensureHome(): string {
  const h = chatctlHome();
  mkdirSync(h, { recursive: true, mode: 0o700 });
  mkdirSync(paths.profiles(), { recursive: true, mode: 0o700 });
  mkdirSync(paths.run(), { recursive: true, mode: 0o700 });
  mkdirSync(join(h, "logs"), { recursive: true, mode: 0o700 });
  return h;
}

/**
 * Locates the packaged `config/` directory in both the built layout
 * (dist/bin/chatctl.js -> ../../config) and when running from source.
 */
export function packagedConfigDir(): string {
  const here = fileURLToPath(new URL(".", import.meta.url));
  for (const candidate of [
    resolve(here, "../../config"),
    resolve(here, "../../../config"),
    resolve(here, "../config"),
  ]) {
    if (existsSync(join(candidate, "default.allowlist.json"))) return candidate;
  }
  throw new Error("Packaged config/ directory not found (looked relative to " + here + ")");
}
