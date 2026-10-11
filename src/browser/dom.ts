import type { Locator, Page } from "playwright-core";
import { resolveChain, timings } from "../config/selectors.js";
import { fail } from "../core/errors.js";
import { sleep } from "./endpoint.js";
import { log } from "../core/logger.js";

export interface MessageSnapshot {
  messageId: string | null;
  role: "user" | "assistant" | "system" | "unknown";
  text: string;
}

export interface StreamingState {
  streaming: boolean;
  /** Which selector of the chain decided this, for diagnostics. */
  via: string | null;
  matches: number;
}

/**
 * Whether ChatGPT is still producing a response.
 *
 * Reports *which* selector decided it, because a stuck "still streaming" is
 * invisible from outside: the command simply hangs until its read timeout, and
 * without this there is no way to tell a genuinely slow answer from a selector
 * matching something that never goes away.
 */
export async function streamingState(page: Page): Promise<StreamingState> {
  const stop = await resolveChain(page, "stopButton");
  if (stop.hit === null) return { streaming: false, via: null, matches: 0 };
  try {
    const visible = await stop.locator.first().isVisible({ timeout: 500 });
    return { streaming: visible, via: stop.hit.selector, matches: stop.hit.count };
  } catch {
    return { streaming: false, via: stop.hit.selector, matches: stop.hit.count };
  }
}

/** True while ChatGPT is still producing a response. */
export async function isStreaming(page: Page): Promise<boolean> {
  return (await streamingState(page)).streaming;
}

export async function listMessageIds(page: Page): Promise<string[]> {
  const r = await resolveChain(page, "anyMessage");
  if (r.hit === null) return [];
  // Since the late-2026 redesign a turn is identified by data-turn-key (a UUID),
  // not data-message-id. Read whichever is present so the before/after snapshot
  // that send-confirmation relies on keeps working across UI versions.
  return r.locator.evaluateAll((nodes) =>
    nodes.map((n) => {
      const e = n as HTMLElement;
      return (
        e.getAttribute("data-turn-key") ??
        e.getAttribute("data-message-id") ??
        e.getAttribute("data-chatgpt-selection-message-id") ??
        e.id ??
        ""
      );
    }),
  );
}

/** Short enough that a stale read fails fast inside a poll loop. */
const READ_TIMEOUT_MS = 2500;

/**
 * Reads the newest message of a role, or null if it cannot be read right now.
 *
 * Two things here are load-bearing, and both were learned the hard way:
 *
 * `.last()` rather than `.nth(count - 1)`. Resolving an index from a separate
 * `count()` call is a race: ChatGPT re-renders the thread while a response
 * streams, so by the time the index is used the node may be gone. Playwright
 * then waits out its full 30s default timeout on an element that will never
 * appear. `.last()` resolves at action time instead.
 *
 * Returning null instead of throwing. Every caller polls, so "not readable at
 * this instant" is an ordinary intermediate state, not a failure. Throwing
 * turned a transient re-render into a failed `send` that had, in fact,
 * already delivered its message.
 */
export async function lastMessage(page: Page, role: "assistant" | "user"): Promise<MessageSnapshot | null> {
  const chain = role === "assistant" ? "assistantMessage" : "userMessage";
  const r = await resolveChain(page, chain);
  if (r.hit === null) return null;

  const node = r.locator.last();
  try {
    // The content node (markdown body / user bubble) carries no id itself; the
    // stable id sits on the enclosing [data-turn-key]. Fall back to the old
    // data-message-id for older ChatGPT builds.
    const messageId = await node.evaluate(
      (el) => {
        const e = el as HTMLElement;
        const turn = e.closest("[data-turn-key]") as HTMLElement | null;
        return (
          turn?.getAttribute("data-turn-key") ??
          e.getAttribute("data-message-id") ??
          e.closest("[data-message-id]")?.getAttribute("data-message-id") ??
          null
        );
      },
      undefined,
      { timeout: READ_TIMEOUT_MS },
    );
    const text = await extractText(node, READ_TIMEOUT_MS);
    return { messageId, role, text };
  } catch {
    return null;
  }
}

/**
 * Turns a message node into text, reconstructing fenced code blocks.
 *
 * This is deliberately best-effort. `innerText` alone destroys code block
 * boundaries, which is the one structure people actually need back when they
 * pipe output into a file, so code blocks get proper fences with their language.
 * Richer structure (nested lists, tables) is NOT faithfully reproduced --
 * use `--raw-html` if you need to parse it yourself.
 */
export async function extractText(node: Locator, timeoutMs?: number): Promise<string> {
  return node.evaluate((el) => {
    const root = el as HTMLElement;
    const parts: string[] = [];

    const walk = (n: Node): void => {
      if (n.nodeType === Node.TEXT_NODE) {
        parts.push(n.textContent ?? "");
        return;
      }
      if (n.nodeType !== Node.ELEMENT_NODE) return;
      const e = n as HTMLElement;
      const tag = e.tagName.toLowerCase();

      if (tag === "pre") {
        const code = e.querySelector("code");
        // ChatGPT renders code blocks with CodeMirror as of 2026-09, and those
        // carry NO language marker anywhere in the DOM -- no language- class,
        // no data attribute, no visible label (verified by walking every
        // attribute of a message). So the fence usually comes out bare. The
        // lookup stays because it costs nothing and still works for renderers
        // that do expose it.
        const langClass = code?.className.match(/language-([A-Za-z0-9+#_-]+)/);
        const lang = langClass?.[1] ?? "";
        const body = (code?.textContent ?? e.textContent ?? "").replace(/\n+$/, "");
        // An empty <pre> appears while a code block is still rendering. Emitting
        // a bare fence for it turns "nothing yet" into something that looks like
        // content -- a truncated read then reports 8 characters of answer.
        if (body.trim() === "") return;
        parts.push(`\n\`\`\`${lang}\n${body}\n\`\`\`\n`);
        return;
      }
      // Chrome renders a "Copy code" affordance inside code headers; it is UI,
      // not content, and would otherwise leak into the text.
      if (e.getAttribute("aria-hidden") === "true") return;
      if (tag === "button") return;

      for (const child of Array.from(e.childNodes)) walk(child);

      if (["p", "div", "li", "h1", "h2", "h3", "h4", "h5", "h6", "tr"].includes(tag)) parts.push("\n");
      if (tag === "br") parts.push("\n");
    };

    walk(root);
    return parts
      .join("")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }, undefined, timeoutMs !== undefined ? { timeout: timeoutMs } : undefined);
}

export async function rawHtml(node: Locator): Promise<string> {
  return node.evaluate((el) => (el as HTMLElement).outerHTML);
}

/**
 * Waits until the response has settled: the stop button is gone AND the text
 * has not changed for `streamQuietMs`.
 *
 * Both conditions are needed. The stop button can disappear a beat before the
 * last tokens land, and text can pause mid-stream on a slow connection.
 */
export async function waitForSettled(
  page: Page,
  timeoutMs: number,
): Promise<{ settled: boolean; snapshot: MessageSnapshot | null }> {
  const { streamQuietMs, streamPollMs, stuckIndicatorMs } = timings();
  const deadline = Date.now() + timeoutMs;
  let lastText = "";
  let quietSince = 0;

  let lastGood: MessageSnapshot | null = null;

  let polls = 0;
  let nullReads = 0;
  let textChanges = 0;

  while (Date.now() < deadline) {
    polls++;
    const stream = await streamingState(page);
    const streaming = stream.streaming;
    const snap = await lastMessage(page, "assistant");

    // Every poll is logged at debug level. Settling is the one place where a
    // wrong answer is invisible -- the command simply hangs until its timeout --
    // so being able to see WHY it did not settle is worth the log volume.
    log.debug("settle poll", {
      poll: polls,
      streaming,
      via: stream.via,
      matches: stream.matches,
      read: snap === null ? "null" : "ok",
      len: snap?.text.length ?? -1,
      quietMs: quietSince ? Date.now() - quietSince : 0,
    });

    // A null read means the thread re-rendered mid-poll, not that the answer
    // changed. Treating it as a change would restart the quiet timer on every
    // transient hiccup and make settling needlessly slow and flaky.
    if (snap === null) {
      nullReads++;
      await sleep(streamPollMs);
      continue;
    }
    lastGood = snap;
    const text = snap.text;

    if (text !== lastText) {
      textChanges++;
      lastText = text;
      quietSince = 0;
    } else if (text.length > 0) {
      if (quietSince === 0) quietSince = Date.now();
      const quietFor = Date.now() - quietSince;

      if (!streaming && quietFor >= streamQuietMs) {
        log.debug("settled", { polls, nullReads, textChanges, via: "stop-button-gone" });
        return { settled: true, snapshot: snap };
      }

      // Safety net. The stop button is a hint; unchanged text is the evidence.
      // A single indicator that never clears must not be able to hang a command
      // for the full read timeout -- that turns a cosmetic UI quirk into a
      // three-minute stall with no explanation. Observed in practice: runs where
      // the answer had long since stabilised and streaming still read true for
      // 641 consecutive polls.
      if (streaming && quietFor >= stuckIndicatorMs) {
        log.warn("settled on text stability; the streaming indicator never cleared", {
          polls,
          textChanges,
          quietForMs: quietFor,
          stuckOn: stream.via,
        });
        return { settled: true, snapshot: snap };
      }
    }
    await sleep(streamPollMs);
  }

  // Timing out here is the failure mode that looks like a hang, so say exactly
  // what the loop saw rather than leaving it to be reconstructed later.
  log.warn("settle timed out", {
    polls,
    nullReads,
    textChanges,
    lastLen: lastText.length,
    stuckOn: (await streamingState(page)).via,
    timeoutMs,
  });
  if (lastGood) return { settled: false, snapshot: lastGood };
  return { settled: false, snapshot: await lastMessage(page, "assistant") };
}

/** Focuses the composer and returns its locator, or fails loudly. */
export async function composer(page: Page): Promise<Locator> {
  const r = await resolveChain(page, "composer");
  if (r.hit === null) {
    fail("E_PAGE_SHAPE_INVALID", "No message composer found on this page.", {
      details: r.miss.tried.map((s) => `tried: ${s}`),
      hint: "The ChatGPT UI may have changed. See docs/SELECTORS.md for how to update the selector chain.",
    });
  }
  // The page can hold more than one .ProseMirror: the main composer plus a
  // hidden "find in thread" one. Blindly taking .first() can land on the hidden
  // one, and then nothing gets typed and no send button appears. Return the
  // first VISIBLE match instead. Visibility is resolved here rather than with a
  // `:visible` selector because the config selectors are also validated with
  // querySelector in tests, which does not understand that pseudo-class.
  return firstVisible(r.locator);
}

/** First visible match of a locator, falling back to the first if none report visible. */
export async function firstVisible(locator: Locator): Promise<Locator> {
  const count = await locator.count();
  for (let i = 0; i < count; i++) {
    const nth = locator.nth(i);
    if (await nth.isVisible().catch(() => false)) return nth;
  }
  return locator.first();
}
