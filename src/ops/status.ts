import { withConnection } from "../browser/connect.js";
import { fetchVersion } from "../browser/endpoint.js";
import { discoverChats } from "../chats/discover.js";
import { inspectProfile, type ProfileState } from "../accounts/profile.js";
import { readIdentity } from "../accounts/identity.js";
import { listAccounts, type ResolvedAccount } from "../accounts/registry.js";
import { activeAccountAlias, activeChatAlias } from "../accounts/session.js";
import { checkProfileOwnership } from "../guard/account.js";

export interface AccountStatus {
  alias: string;
  active: boolean;
  profileDir: string;
  profileState: ProfileState;
  debugPort: number;
  running: boolean;
  pid: number | null;
  portHijacked: boolean;
  browser: string | null;
  loggedIn: boolean | null;
  email: string | null;
  expectedEmail: string | null;
  identityMode: string;
  identityOk: boolean | null;
  chatCount: number | null;
  activeChat: string | null;
  note: string | null;
  problem: string | null;
}

/**
 * Wide, read-only overview. Every account is probed independently and a failure
 * on one is reported in its row rather than aborting the whole command --
 * status is the thing you run *because* something is wrong.
 */
export async function status(): Promise<AccountStatus[]> {
  const active = activeAccountAlias();
  const accounts = listAccounts();
  return Promise.all(accounts.map((a) => statusFor(a, a.alias === active)));
}

async function statusFor(account: ResolvedAccount, isActive: boolean): Promise<AccountStatus> {
  const profile = inspectProfile(account);
  const base: AccountStatus = {
    alias: account.alias,
    active: isActive,
    profileDir: account.profileDir,
    profileState: profile.state,
    debugPort: account.debugPort,
    running: profile.running,
    pid: profile.pid,
    portHijacked: profile.portHijacked,
    browser: null,
    loggedIn: null,
    email: null,
    expectedEmail: account.expectedEmail,
    identityMode: account.identityMode,
    identityOk: null,
    chatCount: null,
    activeChat: activeChatAlias(account.alias),
    note: account.note,
    problem: null,
  };

  if (profile.portHijacked) {
    return { ...base, problem: `port ${account.debugPort} is held by a browser with a different profile` };
  }
  if (!profile.running) {
    return { ...base, problem: profile.state === "missing" ? "profile not created yet" : "browser not running" };
  }

  const ownership = checkProfileOwnership(account);
  if (!ownership.ok) return { ...base, problem: ownership.reason ?? "profile ownership check failed" };

  const version = await fetchVersion(account.debugPort);
  const withBrowser = { ...base, browser: version?.Browser ?? null };

  try {
    return await withConnection(account.debugPort, async (conn) => {
      const { chats } = await discoverChats(conn, account.alias);
      const probe = chats[0];
      if (!probe) {
        return { ...withBrowser, chatCount: 0, problem: "no ChatGPT tab open, so login state is unknown" };
      }
      const identity = await readIdentity(probe.page);
      // null means "nothing to verify against" -- an account without an
      // expectedEmail has made no claim, so there is nothing to contradict.
      // Being logged out is reported separately, as a problem, not a mismatch.
      const identityOk =
        account.expectedEmail === null || identity.email === null
          ? null
          : identity.email === account.expectedEmail.toLowerCase();
      return {
        ...withBrowser,
        chatCount: chats.length,
        loggedIn: identity.loggedIn,
        email: identity.email,
        identityOk,
        problem:
          identity.loggedIn === false
            ? "not logged in"
            : identityOk === false
              ? `signed in as ${identity.email}, expected ${account.expectedEmail}`
              : null,
      };
    });
  } catch (e) {
    return { ...withBrowser, problem: e instanceof Error ? e.message : String(e) };
  }
}
