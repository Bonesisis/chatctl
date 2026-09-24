import { chromium, type Browser, type BrowserContext } from "playwright-core";
import { fail } from "../core/errors.js";
import { log } from "../core/logger.js";
import { fetchVersion } from "./endpoint.js";

export interface CdpConnection {
  browser: Browser;
  context: BrowserContext;
  /** Detaches from Chrome WITHOUT closing it. */
  dispose(): Promise<void>;
}

/**
 * Attaches to a browser that someone else (us, earlier, or the user) started.
 *
 * Connecting over CDP rather than launching through Playwright is the whole
 * point: the browser is a normal Chrome the user can click around in, it
 * persists between commands, and it keeps its login. Playwright is used purely
 * as a well-tested CDP client here.
 *
 * `browser.close()` on a CDP-attached browser terminates the connection and
 * leaves Chrome running -- that is Playwright's documented behaviour for
 * connectOverCDP, and chatctl's smoke test asserts it, because getting this
 * wrong would close the user's windows.
 */
export async function connect(port: number): Promise<CdpConnection> {
  const version = await fetchVersion(port);
  if (!version) {
    fail("E_ENDPOINT_UNREACHABLE", `No DevTools endpoint on 127.0.0.1:${port}.`, {
      hint: "Start the account's browser first:  chatctl account start <alias>",
    });
  }
  if (!/^(Chrome|HeadlessChrome|Chromium|Edg)\//i.test(version.Browser)) {
    fail("E_ENDPOINT_NOT_CHROME", `Endpoint on port ${port} is not a Chromium browser (reports "${version.Browser}").`);
  }

  let browser: Browser;
  try {
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 15_000 });
  } catch (e) {
    fail("E_CDP_FAILED", `Could not attach to Chrome on port ${port}.`, { cause: e });
  }

  const context = browser.contexts()[0];
  if (!context) {
    await browser.close().catch(() => {});
    fail("E_CDP_FAILED", "Chrome exposed no browser context.");
  }

  log.debug("cdp attached", { port, browser: version.Browser });

  return {
    browser,
    context,
    async dispose() {
      try {
        await browser.close();
      } catch {
        /* detaching must never fail a command */
      }
    },
  };
}

/** Runs `fn` with a live CDP connection and always detaches afterwards. */
export async function withConnection<T>(port: number, fn: (c: CdpConnection) => Promise<T>): Promise<T> {
  const conn = await connect(port);
  try {
    return await fn(conn);
  } finally {
    await conn.dispose();
  }
}
