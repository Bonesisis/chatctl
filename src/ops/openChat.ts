import type { Page } from "playwright-core";
import { withConnection } from "../browser/connect.js";
import { sleep } from "../browser/endpoint.js";
import { discoverChats } from "../chats/discover.js";
import { decideOpen } from "../chats/openDecision.js";
import type { ChatTarget } from "../chats/model.js";
import { loadAllowlist } from "../config/load.js";
import { timings } from "../config/selectors.js";
import { ChatctlError, fail } from "../core/errors.js";
import { checkEndpoint, checkProfileOwnership } from "../guard/account.js";
import { checkOrigin } from "../guard/allowlist.js";
import { checkPageShape } from "../guard/page.js";
import { classifyUrl } from "../guard/url.js";
import type { ResolvedAccount } from "../accounts/registry.js";

export interface OpenChatOptions {
  account: ResolvedAccount;
  /** Conversation to open. Omitted means a fresh chat. */
  conversationId?: string;
  /** Explicit URL, still subject to the allowlist. */
  url?: string;
  /** Bring the tab to the front of its window. */
  focus?: boolean;
}

export interface OpenChatResult {
  /** True when an already-open tab was used instead of creating another. */
  reused: boolean;
  chat: ChatTarget | null;
  url: string;
  conversationId: string | null;
}

/**
 * Opens a chat, reusing a tab that already shows it.
 *
 * Idempotency is a targeting guarantee, not a convenience. Blindly creating a
 * tab per call produced duplicate tabs for one conversation, and duplicates are
 * precisely what makes `--conv` and aliases unresolvable afterwards
 * (E_DUPLICATE_CONVERSATION) -- so the naive version could quietly break the
 * very addressing it was meant to enable.
 */
export async function openChat(opts: OpenChatOptions): Promise<OpenChatResult> {
  const { account } = opts;
  const allowlist = loadAllowlist();

  const url = opts.url ?? (opts.conversationId ? `https://chatgpt.com/c/${opts.conversationId}` : "https://chatgpt.com/");

  // The allowlist applies to URLs we build ourselves just as much as to a
  // --url the user passes, so this flag can never become a way to drive an
  // arbitrary site.
  const origin = checkOrigin(url, allowlist);
  if (!origin.allowed) {
    fail("E_ORIGIN_NOT_ALLOWED", `Refusing to open ${url}: ${origin.reason}`, {
      details: [`allowed origins: ${allowlist.origins.join(", ")}`],
    });
  }
  const verdict = classifyUrl(url, allowlist);
  if (!verdict.ok) fail("E_PATH_NOT_ALLOWED", `Refusing to open ${url}: ${verdict.reason}`);

  // The conversation identity comes from the URL, so an explicit --url pointing
  // at a conversation is deduplicated exactly like --conv.
  const wantedConv = verdict.conversationId;

  // Guards G2 and G3 before touching the browser. G4-G9 do not apply: there may
  // legitimately be no target yet, which is the whole point of opening one.
  const ownership = checkProfileOwnership(account);
  if (!ownership.ok) {
    throw new ChatctlError(
      ownership.pid === null ? "E_BROWSER_NOT_RUNNING" : "E_PROFILE_NOT_OWNED",
      `Account "${account.alias}": ${ownership.reason}`,
      {
        details: [
          `expected profile: ${ownership.expectedProfileDir}`,
          `actual profile:   ${ownership.actualProfileDir ?? "<none>"}`,
        ],
        hint: ownership.pid === null ? `Start it with:  chatctl account start ${account.alias}` : undefined,
      },
    );
  }
  const endpoint = await checkEndpoint(account);
  if (!endpoint.ok) throw new ChatctlError("E_ENDPOINT_NOT_CHROME", `Account "${account.alias}": ${endpoint.reason}`);

  return withConnection(account.debugPort, async (conn) => {
    const { chats } = await discoverChats(conn, account.alias);
    const decision = decideOpen(chats, wantedConv);

    if (decision.action === "reuse") {
      if (opts.focus) await decision.chat.page.bringToFront().catch(() => {});
      return { reused: true, chat: decision.chat, url: decision.chat.url, conversationId: wantedConv };
    }

    let page: Page;
    try {
      page = await conn.context.newPage();
    } catch (e) {
      fail("E_CDP_FAILED", "Could not open a new tab.", { cause: e });
    }

    try {
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30_000 });
    } catch (e) {
      // Leave no half-loaded tab behind; it would show up in `chat list` as a
      // target nobody asked for.
      await page.close().catch(() => {});
      fail("E_TIMEOUT", `Could not load ${url} within 30s.`, { cause: e });
    }

    await verifyLanded(page, url, wantedConv);

    // Re-discover rather than constructing the target by hand, so the returned
    // ChatTarget carries the same target id and alias resolution everything
    // else in the tool uses.
    const after = await discoverChats(conn, account.alias);
    const opened = after.chats.find((c) => c.page === page) ?? null;

    if (opts.focus && opened) await opened.page.bringToFront().catch(() => {});

    return {
      reused: false,
      chat: opened,
      url: opened?.url ?? url,
      conversationId: opened?.conversationId ?? wantedConv,
    };
  });
}

/**
 * Post-condition after navigating: the tab really is on the page that was
 * asked for. A redirect to a login wall or an error page still resolves the
 * navigation successfully, so "goto returned" is not evidence of anything.
 */
async function verifyLanded(page: Page, requestedUrl: string, wantedConv: string | null): Promise<void> {
  const allowlist = loadAllowlist();
  const deadline = Date.now() + timings().domReadyMs;

  let last = classifyUrl(page.url(), allowlist);
  while (Date.now() < deadline) {
    last = classifyUrl(page.url(), allowlist);
    const convOk = wantedConv === null || last.conversationId === wantedConv;
    if (last.ok && convOk) break;
    await sleep(250);
  }

  if (!last.ok) {
    const landed = page.url();
    await page.close().catch(() => {});
    fail("E_PATH_NOT_ALLOWED", `Opening ${requestedUrl} landed on a page chatctl will not use: ${landed}`, {
      details: [last.reason ?? "url did not classify as a ChatGPT chat"],
      hint: "If this is a login wall, sign in once in that window.",
    });
  }

  if (wantedConv !== null && last.conversationId !== wantedConv) {
    const landed = page.url();
    await page.close().catch(() => {});
    fail("E_NO_TARGET", `Opened a tab, but it shows a different conversation than requested.`, {
      details: [`requested: ${wantedConv}`, `landed on: ${last.conversationId ?? "<none>"}`, `url: ${landed}`],
      hint: "The conversation may not exist on this account, or it belongs to a different one.",
    });
  }

  // Poll for the chat surface to mount rather than checking once. A single
  // check loses a race the SPA always wins: the conversation id appears in the
  // URL a moment before ProseMirror is mounted, so an immediate check sees "no
  // composer" and wrongly condemns a page that becomes usable a second later.
  // A login wall or bot check, by contrast, will not resolve by waiting, so we
  // break out the instant one is detected.
  const shapeDeadline = Date.now() + timings().domReadyMs;
  let shape = await checkPageShape(page);
  while (!shape.ok && !shape.loginWall && !shape.botCheck && Date.now() < shapeDeadline) {
    await sleep(250);
    shape = await checkPageShape(page);
  }
  if (shape.ok) return;

  // A login wall or a bot check is something the user resolves in that very
  // window, so the tab has to stay. Anything else means we created a tab that
  // is of no use to anyone -- and leaving it behind is actively harmful: it
  // shows up in `chat list` and can capture an alias pointing at a chat that
  // cannot be driven.
  const needsUserInThatWindow = shape.loginWall || shape.botCheck;
  const landed = page.url();
  if (!needsUserInThatWindow) await page.close().catch(() => {});

  fail(
    shape.botCheck ? "E_BOT_CHECK" : shape.loginWall ? "E_NOT_LOGGED_IN" : "E_PAGE_SHAPE_INVALID",
    `Opened ${landed}, but it is not a usable chat surface: ${shape.reason}`,
    {
      details: needsUserInThatWindow ? ["the tab was left open for you"] : ["the tab was closed again"],
      hint: shape.botCheck
        ? "Solve it yourself in the browser window, then try again. chatctl does not bypass these."
        : shape.loginWall
          ? "Sign in once in that window."
          : wantedConv !== null
            ? `Conversation ${wantedConv} did not render a chat. The most likely cause is that it belongs to a different account than the one signed into this profile -- check with:  chatctl status`
            : "See docs/SELECTORS.md if the ChatGPT UI changed.",
    },
  );
}
