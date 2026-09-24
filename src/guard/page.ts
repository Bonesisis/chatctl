import type { Page } from "playwright-core";
import { resolveChain } from "../config/selectors.js";

export interface PageShape {
  ok: boolean;
  hasComposer: boolean;
  hasThread: boolean;
  loginWall: boolean;
  botCheck: boolean;
  /** Chains whose primary selector no longer matched. */
  drift: string[];
  reason?: string;
}

/**
 * Guard G7: is this actually a usable ChatGPT chat surface right now?
 *
 * A URL can be perfectly valid while the page shows a login wall, an
 * interstitial bot check, or an error. Acting on such a page would either do
 * nothing or type a message into the void, so the DOM has to agree with the URL
 * before any command proceeds.
 *
 * On a bot check, chatctl stops and asks the user to solve it in the browser
 * window. It deliberately does not attempt to detect-and-bypass such a check;
 * working around an anti-automation measure is out of scope for this project.
 */
export async function checkPageShape(page: Page): Promise<PageShape> {
  const drift: string[] = [];

  const bot = await resolveChain(page, "botCheck");
  if (bot.hit) {
    return {
      ok: false,
      hasComposer: false,
      hasThread: false,
      loginWall: false,
      botCheck: true,
      drift,
      reason: "an anti-bot interstitial is showing",
    };
  }

  const login = await resolveChain(page, "loginWall");
  if (login.hit) {
    return {
      ok: false,
      hasComposer: false,
      hasThread: false,
      loginWall: true,
      botCheck: false,
      drift,
      reason: "the page is showing a login wall",
    };
  }

  const composer = await resolveChain(page, "composer");
  if (composer.hit?.drift) drift.push("composer");
  const thread = await resolveChain(page, "threadRoot");
  if (thread.hit?.drift) drift.push("threadRoot");

  const hasComposer = composer.hit !== null;
  const hasThread = thread.hit !== null;

  return {
    ok: hasComposer && hasThread,
    hasComposer,
    hasThread,
    loginWall: false,
    botCheck: false,
    drift,
    reason: hasComposer && hasThread ? undefined : buildReason(hasComposer, hasThread),
  };
}

function buildReason(hasComposer: boolean, hasThread: boolean): string {
  const missing: string[] = [];
  if (!hasComposer) missing.push("message composer");
  if (!hasThread) missing.push("conversation thread");
  return `page is missing: ${missing.join(", ")}`;
}
