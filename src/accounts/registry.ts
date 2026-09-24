import { fail } from "../core/errors.js";
import {
  loadAccountsFile,
  loadAliases,
  loadSettings,
  loadState,
  saveAccountsFile,
  saveAliases,
  saveState,
} from "../config/load.js";
import { expandTilde, paths } from "../config/paths.js";
import { existsSync, renameSync } from "node:fs";
import { inspectProfile } from "./profile.js";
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
    //
    // Stored as the resolved absolute path rather than "~/.chatctl/...":
    // a literal tilde is expanded against the real home directory, which
    // silently ignores CHATCTL_HOME and would scatter profiles outside the
    // state directory everything else uses. A hand-written "~/..." in the file
    // still works on read.
    profileDir: defaultProfileDir(input.alias),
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

export interface RenameResult {
  from: string;
  to: string;
  oldProfileDir: string;
  newProfileDir: string;
  chatAliasesMoved: number;
  wasActive: boolean;
}

/**
 * Renames an account, moving its profile directory and migrating everything
 * keyed by the old alias: chat aliases, the active-account pointer and the
 * per-account active chat.
 *
 * Refuses while the browser is running. Moving a user-data-dir out from under a
 * live Chrome corrupts the profile, and a corrupted profile means a lost login
 * -- which is exactly the thing a rename must not cost.
 *
 * The session itself survives the move: Chrome's profile encryption key lives
 * in the login Keychain per application, not per profile path, so a directory
 * moved on the same machine stays usable.
 */
export function renameAccount(from: string, to: string): RenameResult {
  const account = requireAccount(from);

  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(to)) {
    fail("E_CONFIG_INVALID", `"${to}" is not a valid alias.`, {
      hint: "Use letters, digits, - and _, starting with a letter or digit.",
    });
  }
  if (from === to) fail("E_USAGE", "The new alias is the same as the old one.");
  if (findAccount(to)) fail("E_ACCOUNT_EXISTS", `An account named "${to}" already exists.`);

  const profile = inspectProfile(account);
  if (profile.running) {
    fail("E_BROWSER_NOT_RUNNING", `Account "${from}" has a running browser (pid ${profile.pid}).`, {
      hint: `Stop it first:  chatctl account stop ${from}`,
    });
  }

  const newProfileDir = paths.profileFor(to);
  if (existsSync(newProfileDir)) {
    fail("E_CONFIG_INVALID", `A profile directory already exists at ${newProfileDir}.`, {
      hint: "Move or delete it before reusing this alias.",
    });
  }

  if (existsSync(account.profileDir)) {
    try {
      renameSync(account.profileDir, newProfileDir);
    } catch (e) {
      fail("E_CONFIG_INVALID", `Could not move the profile directory: ${String(e)}`, { cause: e });
    }
  }

  // Registry entry. Written before the rest so a later failure leaves the
  // account findable under its new name rather than lost between the two.
  const file = loadAccountsFile();
  const idx = file.accounts.findIndex((a) => a.alias === from);
  const current = file.accounts[idx] as AccountConfig;
  file.accounts[idx] = { ...current, alias: to, profileDir: newProfileDir };
  saveAccountsFile(file);

  const aliases = loadAliases();
  const chatAliases = aliases.byAccount[from];
  let chatAliasesMoved = 0;
  if (chatAliases) {
    chatAliasesMoved = Object.keys(chatAliases).length;
    aliases.byAccount[to] = chatAliases;
    delete aliases.byAccount[from];
    saveAliases(aliases);
  }

  const state = loadState();
  const wasActive = state.activeAccount === from;
  if (wasActive) state.activeAccount = to;
  const activeChat = state.activeChatByAccount[from];
  if (activeChat !== undefined) {
    state.activeChatByAccount[to] = activeChat;
    delete state.activeChatByAccount[from];
  }
  saveState(state);

  return {
    from,
    to,
    oldProfileDir: account.profileDir,
    newProfileDir,
    chatAliasesMoved,
    wasActive,
  };
}
