import type { ResolvedAccount } from "../accounts/registry.js";
import { readIdentity, type IdentityResult } from "../accounts/identity.js";
import { isStreaming } from "../browser/dom.js";
import type { CdpConnection } from "../browser/connect.js";
import { loadAllowlist } from "../config/load.js";
import { ChatctlError, fail } from "../core/errors.js";
import { discoverChats } from "../chats/discover.js";
import { resolveTarget, type Resolution, type TargetSelector } from "../chats/resolve.js";
import type { ChatTarget } from "../chats/model.js";
import { checkEndpoint, checkProfileOwnership } from "./account.js";
import { checkPageShape, type PageShape } from "./page.js";
import { classifyUrl } from "./url.js";

export type GuardId = "G1" | "G2" | "G3" | "G4" | "G5" | "G6" | "G7" | "G8" | "G9";

export interface GuardStep {
  id: GuardId;
  name: string;
  status: "pass" | "fail" | "warn" | "skip";
  detail: string;
}

export interface PreflightOptions {
  selector: TargetSelector;
  /** G9 (no response in flight) only matters before writing. */
  requireIdle?: boolean;
  /** Collect all steps instead of throwing on the first failure (used by `inspect`). */
  collectOnly?: boolean;
}

export interface PreflightResult {
  account: ResolvedAccount;
  resolution: Resolution;
  chat: ChatTarget;
  shape: PageShape;
  identity: IdentityResult | null;
  steps: GuardStep[];
  /** Selector chains whose primary entry stopped matching. */
  drift: string[];
  /** PID of the browser proven to own this account's profile (guard G2). */
  pid: number | null;
  /**
   * Populated only in collectOnly mode (`chatctl inspect`): the checks that
   * would have aborted a real action. Empty means every gate passed.
   */
  failures: ChatctlError[];
}

/**
 * The single gate every action passes through.
 *
 * Order is not arbitrary: cheap, local, and most-trusted checks run first, so a
 * misconfigured account fails before we ever touch a page, and the identity
 * check -- the one that costs a round trip into the browser -- only runs once
 * the target is known to be the right kind of page.
 */
export async function preflight(
  conn: CdpConnection,
  account: ResolvedAccount,
  opts: PreflightOptions,
): Promise<PreflightResult> {
  const steps: GuardStep[] = [];
  const failures: ChatctlError[] = [];

  const record = (step: GuardStep) => steps.push(step);
  const abort = (err: ChatctlError): never | void => {
    if (opts.collectOnly) {
      failures.push(err);
      return;
    }
    throw err;
  };

  // G1 -- the account exists and is fully resolved. Reaching this function at
  // all means the registry lookup already succeeded.
  record({ id: "G1", name: "ACCOUNT_BOUND", status: "pass", detail: `account "${account.alias}"` });

  // G2 -- hard boundary: the process on this port owns this profile directory.
  const ownership = checkProfileOwnership(account);
  record({
    id: "G2",
    name: "PROFILE_OWNED",
    status: ownership.ok ? "pass" : "fail",
    detail: ownership.ok
      ? `pid ${ownership.pid} uses ${ownership.expectedProfileDir}`
      : (ownership.reason ?? "profile ownership could not be established"),
  });
  if (!ownership.ok) {
    abort(
      new ChatctlError(
        ownership.pid === null ? "E_BROWSER_NOT_RUNNING" : "E_PROFILE_NOT_OWNED",
        `Account "${account.alias}": ${ownership.reason}`,
        {
          details: [
            `expected profile: ${ownership.expectedProfileDir}`,
            `actual profile:   ${ownership.actualProfileDir ?? "<none>"}`,
          ],
          hint:
            ownership.pid === null
              ? `Start it with:  chatctl account start ${account.alias}`
              : "chatctl will not drive a browser it cannot prove belongs to this account.",
        },
      ),
    );
  }

  // G3 -- the endpoint really is a Chromium DevTools endpoint.
  const endpoint = await checkEndpoint(account);
  record({
    id: "G3",
    name: "ENDPOINT_SANE",
    status: endpoint.ok ? "pass" : "fail",
    detail: endpoint.ok ? (endpoint.browser ?? "chromium") : (endpoint.reason ?? "endpoint unusable"),
  });
  if (!endpoint.ok) {
    abort(new ChatctlError("E_ENDPOINT_NOT_CHROME", `Account "${account.alias}": ${endpoint.reason}`));
  }

  // G4 -- exactly one chat, or nothing happens.
  const { chats } = await discoverChats(conn, account.alias);
  let resolution: Resolution;
  try {
    resolution = resolveTarget(chats, account.alias, opts.selector);
    record({
      id: "G4",
      name: "TARGET_UNIQUE",
      status: "pass",
      detail: `via ${resolution.trace.via}="${resolution.trace.input}" -> target ${resolution.chat.targetId.slice(0, 12)}`,
    });
  } catch (e) {
    const err = e instanceof ChatctlError ? e : new ChatctlError("E_NO_TARGET", String(e));
    record({ id: "G4", name: "TARGET_UNIQUE", status: "fail", detail: err.message });
    throw err; // Without a target there is nothing left to check.
  }

  const chat = resolution.chat;

  // G5 + G6 -- re-verify the live URL. The tab may have navigated between the
  // inventory scan and now, so this is not redundant with discovery.
  const liveUrl = chat.page.url();
  const allowlist = loadAllowlist();
  const verdict = classifyUrl(liveUrl, allowlist);
  const originOk = verdict.origin !== null && allowlist.origins.includes(verdict.origin);
  record({
    id: "G5",
    name: "ORIGIN_ALLOWED",
    status: originOk ? "pass" : "fail",
    detail: originOk ? (verdict.origin as string) : `not an allowed origin: ${liveUrl}`,
  });
  record({
    id: "G6",
    name: "PATH_VALID",
    status: verdict.ok ? "pass" : "fail",
    detail: verdict.ok ? `${verdict.pattern} (${verdict.path})` : (verdict.reason ?? "path not allowed"),
  });
  if (!verdict.ok) {
    abort(
      new ChatctlError(
        originOk ? "E_PATH_NOT_ALLOWED" : "E_ORIGIN_NOT_ALLOWED",
        `Target tab is not an allowed ChatGPT page: ${verdict.reason}`,
        { details: [`url: ${liveUrl}`] },
      ),
    );
  }

  // G7 -- the DOM agrees it is a usable chat surface.
  const shape = await checkPageShape(chat.page);
  record({
    id: "G7",
    name: "PAGE_SHAPE",
    status: shape.ok ? (shape.drift.length ? "warn" : "pass") : "fail",
    detail: shape.ok
      ? shape.drift.length
        ? `usable, but selector drift in: ${shape.drift.join(", ")}`
        : "composer and thread present"
      : (shape.reason ?? "page shape invalid"),
  });
  if (!shape.ok) {
    abort(
      new ChatctlError(
        shape.botCheck ? "E_BOT_CHECK" : shape.loginWall ? "E_NOT_LOGGED_IN" : "E_PAGE_SHAPE_INVALID",
        shape.botCheck
          ? "The page is showing an anti-bot check."
          : shape.loginWall
            ? `Account "${account.alias}" is not logged in on this page.`
            : `Target page is not a usable chat surface: ${shape.reason}`,
        {
          hint: shape.botCheck
            ? "Solve it yourself in the browser window, then run the command again. chatctl does not bypass these."
            : shape.loginWall
              ? `Log in once in the account's own window:  chatctl account login ${account.alias}`
              : "See docs/SELECTORS.md if the ChatGPT UI changed.",
        },
      ),
    );
  }

  // G8 -- which account is actually logged in here.
  let identity: IdentityResult | null = null;
  if (account.identityMode === "off") {
    record({ id: "G8", name: "IDENTITY", status: "skip", detail: "identityMode=off" });
  } else {
    identity = await readIdentity(chat.page);
    const outcome = judgeIdentity(account, identity);
    record({ id: "G8", name: "IDENTITY", status: outcome.status, detail: outcome.detail });
    if (outcome.status === "fail") {
      abort(new ChatctlError(outcome.code, outcome.detail, { hint: outcome.hint }));
    }
  }

  // G9 -- nothing is streaming (write actions only).
  if (opts.requireIdle) {
    const busy = await isStreaming(chat.page);
    record({
      id: "G9",
      name: "NOT_BUSY",
      status: busy ? "fail" : "pass",
      detail: busy ? "a response is still streaming in this chat" : "chat is idle",
    });
    if (busy) {
      abort(
        new ChatctlError("E_BUSY", "This chat is still generating a response.", {
          hint: "Wait for it to finish, or read it with:  chatctl read --wait",
        }),
      );
    }
  } else {
    record({ id: "G9", name: "NOT_BUSY", status: "skip", detail: "not required for this action" });
  }

  return {
    account,
    resolution,
    chat,
    shape,
    identity,
    steps,
    drift: shape.drift,
    pid: ownership.pid,
    failures,
  };
}

function judgeIdentity(
  account: ResolvedAccount,
  identity: IdentityResult,
): { status: "pass" | "warn" | "fail"; detail: string; code: "E_IDENTITY_MISMATCH" | "E_IDENTITY_UNVERIFIABLE"; hint?: string } {
  const strict = account.identityMode === "strict";

  if (identity.loggedIn === false) {
    return {
      status: "fail",
      detail: `account "${account.alias}" is not logged in`,
      code: "E_IDENTITY_UNVERIFIABLE",
      hint: `Log in once:  chatctl account login ${account.alias}`,
    };
  }

  if (!account.expectedEmail) {
    const who = identity.email ?? "unknown";
    return {
      status: identity.email ? "pass" : "warn",
      detail: identity.email
        ? `logged in as ${who} (no expectedEmail configured, so not enforced)`
        : "logged in, but the signed-in identity could not be read",
      code: "E_IDENTITY_UNVERIFIABLE",
    };
  }

  if (identity.email === null) {
    return strict
      ? {
          status: "fail",
          detail: `cannot verify the signed-in identity, and account "${account.alias}" requires a match with ${account.expectedEmail}`,
          code: "E_IDENTITY_UNVERIFIABLE",
          hint: "Set identityMode to \"warn\" to proceed without verification, accepting that risk.",
        }
      : {
          status: "warn",
          detail: `identity unverifiable (expected ${account.expectedEmail}); continuing because identityMode=warn`,
          code: "E_IDENTITY_UNVERIFIABLE",
        };
  }

  if (identity.email !== account.expectedEmail.toLowerCase()) {
    return {
      status: strict ? "fail" : "warn",
      detail: `signed in as ${identity.email}, but account "${account.alias}" expects ${account.expectedEmail}`,
      code: "E_IDENTITY_MISMATCH",
      hint: strict ? "chatctl will not act on an account other than the one you asked for." : undefined,
    };
  }

  return { status: "pass", detail: `signed in as ${identity.email}`, code: "E_IDENTITY_MISMATCH" };
}
