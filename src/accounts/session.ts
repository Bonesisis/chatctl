import { fail } from "../core/errors.js";
import { loadState, saveState } from "../config/load.js";
import { requireAccount, type ResolvedAccount } from "./registry.js";

export function activeAccountAlias(): string | null {
  return loadState().activeAccount;
}

export function setActiveAccount(alias: string): ResolvedAccount {
  const account = requireAccount(alias);
  const state = loadState();
  state.activeAccount = alias;
  saveState(state);
  return account;
}

/**
 * Resolves which account a command targets: the explicit --account flag, else
 * the one selected by `chatctl account use`.
 *
 * There is intentionally no "just take the only account" convenience when none
 * is selected -- a command that guesses its account is the exact failure mode
 * this tool exists to prevent.
 */
export function resolveAccount(explicit?: string): ResolvedAccount {
  if (explicit) return requireAccount(explicit);
  const active = activeAccountAlias();
  if (!active) {
    fail("E_NO_ACTIVE_ACCOUNT", "No account selected.", {
      hint: "Pick one with:  chatctl account use <alias>    or pass  --account <alias>",
    });
  }
  return requireAccount(active);
}

export function activeChatAlias(accountAlias: string): string | null {
  return loadState().activeChatByAccount[accountAlias] ?? null;
}

export function setActiveChat(accountAlias: string, chatAlias: string): void {
  const state = loadState();
  state.activeChatByAccount[accountAlias] = chatAlias;
  saveState(state);
}

export function clearActiveChat(accountAlias: string): void {
  const state = loadState();
  delete state.activeChatByAccount[accountAlias];
  saveState(state);
}
