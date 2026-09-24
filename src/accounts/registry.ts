import { fail } from "../core/errors.js";
import { loadAccountsFile, loadSettings, saveAccountsFile } from "../config/load.js";
import { expandTilde, paths } from "../config/paths.js";
import type { AccountConfig, IdentityMode } from "../config/schema.js";

/** An account with every optional field resolved to a concrete value. */
export interface ResolvedAccount {
  alias: string;
  profileDir: string;
  debugPort: number;
  expectedEmail: string | null;
  browserPath: string | null;
  identityMode: IdentityMode;
  note: string | null;
}

const FIRST_PORT = 9222;

export function listAccounts(): ResolvedAccount[] {
  const { accounts } = loadAccountsFile();
  return accounts.map(resolve);
}

export function findAccount(alias: string): ResolvedAccount | null {
  return listAccounts().find((a) => a.alias === alias) ?? null;
}

export function requireAccount(alias: string): ResolvedAccount {
  const a = findAccount(alias);
  if (!a) {
    const known = listAccounts().map((x) => x.alias);
    fail("E_ACCOUNT_UNKNOWN", `No account named "${alias}".`, {
      details: known.length ? [`known accounts: ${known.join(", ")}`] : ["no accounts configured yet"],
      hint: "Create it with:  chatctl account add " + alias,
    });
  }
  return a;
}

function resolve(a: AccountConfig): ResolvedAccount {
  const settings = loadSettings();
  return {
    alias: a.alias,
    profileDir: expandTilde(a.profileDir),
    debugPort: a.debugPort,
    expectedEmail: a.expectedEmail ?? null,
    browserPath: a.browserPath ? expandTilde(a.browserPath) : null,
    // An account that declares which identity it expects defaults to enforcing
    // it. Opting *down* to "warn" has to be a deliberate act, not the default.
    identityMode: a.identityMode ?? (a.expectedEmail ? "strict" : settings.defaults.identityMode),
    note: a.note ?? null,
  };
}

export function nextFreePort(): number {
  const used = new Set(listAccounts().map((a) => a.debugPort));
  let port = FIRST_PORT;
  while (used.has(port)) port++;
  return port;
}

export interface AddAccountInput {
  alias: string;
  email?: string;
  port?: number;
  browserPath?: string;
  identityMode?: IdentityMode;
  note?: string;
}

export function addAccount(input: AddAccountInput): ResolvedAccount {
  const file = loadAccountsFile();
  if (file.accounts.some((a) => a.alias === input.alias)) {
    fail("E_ACCOUNT_EXISTS", `An account named "${input.alias}" already exists.`);
  }
  const port = input.port ?? nextFreePort();
  if (file.accounts.some((a) => a.debugPort === port)) {
    fail("E_PORT_IN_USE", `Port ${port} is already assigned to another account.`, {
      hint: `Free ports start at ${nextFreePort()}.`,
    });
  }

  const entry: AccountConfig = {
    alias: input.alias,
    // Each account gets its own user-data-dir. One Chrome process per profile
    // directory is what makes the separation a process boundary rather than a
    // convention -- see docs/ARCHITECTURE.md.
    profileDir: `~/.chatctl/profiles/${input.alias}`,
    debugPort: port,
    ...(input.email ? { expectedEmail: input.email } : {}),
    ...(input.browserPath ? { browserPath: input.browserPath } : {}),
    ...(input.identityMode ? { identityMode: input.identityMode } : {}),
    ...(input.note ? { note: input.note } : {}),
  };
  file.accounts.push(entry);
  saveAccountsFile(file);
  return resolve(entry);
}

export function updateAccount(alias: string, patch: Partial<AddAccountInput>): ResolvedAccount {
  const file = loadAccountsFile();
  const idx = file.accounts.findIndex((a) => a.alias === alias);
  if (idx === -1) fail("E_ACCOUNT_UNKNOWN", `No account named "${alias}".`);
  const current = file.accounts[idx] as AccountConfig;

  if (patch.port !== undefined && file.accounts.some((a) => a.alias !== alias && a.debugPort === patch.port)) {
    fail("E_PORT_IN_USE", `Port ${patch.port} is already assigned to another account.`);
  }

  const next: AccountConfig = {
    ...current,
    ...(patch.port !== undefined ? { debugPort: patch.port } : {}),
    ...(patch.email !== undefined ? { expectedEmail: patch.email } : {}),
    ...(patch.browserPath !== undefined ? { browserPath: patch.browserPath } : {}),
    ...(patch.identityMode !== undefined ? { identityMode: patch.identityMode } : {}),
    ...(patch.note !== undefined ? { note: patch.note } : {}),
  };
  file.accounts[idx] = next;
  saveAccountsFile(file);
  return resolve(next);
}

/**
 * Removes the registry entry only. The profile directory is left on disk on
 * purpose: it holds a real logged-in session, and deleting it silently would
 * destroy something the user cannot get back with a command.
 */
export function removeAccount(alias: string): { profileDir: string } {
  const file = loadAccountsFile();
  const idx = file.accounts.findIndex((a) => a.alias === alias);
  if (idx === -1) fail("E_ACCOUNT_UNKNOWN", `No account named "${alias}".`);
  const [removed] = file.accounts.splice(idx, 1);
  saveAccountsFile(file);
  return { profileDir: expandTilde((removed as AccountConfig).profileDir) };
}

export function defaultProfileDir(alias: string): string {
  return paths.profileFor(alias);
}
