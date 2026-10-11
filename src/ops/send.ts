import type { Page } from "playwright-core";
import { composer, firstVisible, lastMessage, listMessageIds, waitForSettled, type MessageSnapshot } from "../browser/dom.js";
import { withConnection } from "../browser/connect.js";
import { resolveChain, timings } from "../config/selectors.js";
import { fail } from "../core/errors.js";
import { withLock } from "../core/lock.js";
import { paths } from "../config/paths.js";
import { preflight, type PreflightResult } from "../guard/preflight.js";
import { classifyUrl } from "../guard/url.js";
import { loadAllowlist } from "../config/load.js";
import type { ResolvedAccount } from "../accounts/registry.js";
import type { TargetSelector } from "../chats/resolve.js";
import { sleep } from "../browser/endpoint.js";
import { log } from "../core/logger.js";

export interface SendOptions {
  account: ResolvedAccount;
  selector: TargetSelector;
  message: string;
  /** Wait for the answer and return it. */
  wait?: boolean;
  timeoutMs?: number;
}

export interface SendResult {
  preflight: PreflightResult;
  userMessageId: string | null;
  /** Set when the chat was unsaved and got a conversation id by sending. */
  newConversationId: string | null;
  answer: MessageSnapshot | null;
  settled: boolean;
}

export async function send(opts: SendOptions): Promise<SendResult> {
  const { account } = opts;
  if (!opts.message.trim()) {
    fail("E_USAGE", "Refusing to send an empty message.");
  }

  return withLock(paths.run(), account.alias, async () =>
    withConnection(account.debugPort, async (conn) => {
      const pre = await preflight(conn, account, { selector: opts.selector, requireIdle: true });
      const page = pre.chat.page;

      const before = new Set(await listMessageIds(page));
      const urlBefore = page.url();

      await typeIntoComposer(page, opts.message);
      await clickSend(page);

      const confirmed = await confirmUserMessage(page, opts.message, before);

      // An unsaved chat gets its conversation id only once the first message
      // lands, so this is the moment an alias can be bound to something durable.
      let newConversationId: string | null = null;
      if (pre.chat.conversationId === null) {
        newConversationId = await waitForConversationId(page, urlBefore);
      }

      let answer: MessageSnapshot | null = null;
      let settled = false;
      if (opts.wait) {
        const r = await waitForSettled(page, opts.timeoutMs ?? timings().defaultReadTimeoutMs);
        answer = r.snapshot;
        settled = r.settled;
      }

      return { preflight: pre, userMessageId: confirmed, newConversationId, answer, settled };
    }),
  );
}

/**
 * Puts text into the composer and then verifies what actually landed there.
 *
 * `Input.insertText` (what `insertText` maps to) delivers the whole string as a
 * single input event. Typing key-by-key would be slower and, worse, a stray
 * Enter in a multi-line message would submit it half-written.
 *
 * The read-back is the important part: if what sits in the composer is not what
 * the user asked to send, we stop BEFORE submitting. A truncated or mangled
 * message is not recoverable once it is in the conversation.
 */
async function typeIntoComposer(page: Page, message: string): Promise<void> {
  const box = await composer(page);
  await box.click({ timeout: 5000 });

  // Clear whatever draft is there, so we never append to it.
  await page.keyboard.press(process.platform === "darwin" ? "Meta+A" : "Control+A");
  await page.keyboard.press("Backspace");

  // Type per character rather than inserting the whole string at once.
  //
  // ChatGPT's composer only reveals its send control once it registers input,
  // and on some account variants a single bulk insertText does NOT trigger that
  // React state update -- the send button never appears and the message can't
  // be sent. Per-character typing fires the keydown/input events the editor
  // actually listens for, so the send button materialises on every variant.
  //
  // The catch: Enter submits in this editor, so a raw newline mid-message would
  // fire the message off half-written. Newlines are therefore entered as
  // Shift+Enter (a soft line break), and only the explicit send step presses
  // the button. This is why the message is typed line by line.
  const lines = message.split("\n");
  for (let i = 0; i < lines.length; i++) {
    if (i > 0) await page.keyboard.press("Shift+Enter");
    if (lines[i]) await page.keyboard.type(lines[i] as string, { delay: 12 });
  }
  await sleep(150);

  const actual = (await box.innerText().catch(() => "")).trim();
  const expected = message.trim();
  // Verify what landed in the composer -- but the composer is markdown-aware
  // (data-composer-markdown), so an exact match is impossible: a line like
  // "- x" renders as a bullet and "1. x" as a numbered item, and innerText then
  // omits those markers. An exact (or even whitespace-normalised) comparison
  // rejects every structured message.
  //
  // What this check must actually catch is truncation or wholesale corruption
  // -- the message typed only halfway, or not at all. So compare alphanumeric
  // skeletons and require that the message's head AND tail both survived and
  // that little was lost overall. Dropped list markers cost a character or two;
  // a truncated message loses its head or tail or a large fraction of its body.
  const exp = skeleton(expected);
  const act = skeleton(actual);
  const sample = Math.min(24, exp.length);
  const head = exp.slice(0, sample);
  const tail = exp.slice(exp.length - sample);
  const intact =
    exp.length === 0 ||
    (act.length > 0 && act.includes(head) && act.includes(tail) && act.length >= Math.floor(exp.length * 0.8));
  if (!intact) {
    fail("E_COMPOSER_MISMATCH", "The composer does not contain the message that was about to be sent. Nothing was sent.", {
      details: [`expected (${expected.length} chars): ${preview(expected)}`, `actual   (${actual.length} chars): ${preview(actual)}`],
      hint: "This usually means the editor dropped or truncated the input. Try a simpler message, or report the case.",
    });
  }
}

/**
 * Clicks the send button rather than pressing Enter.
 *
 * Enter is context-dependent in ChatGPT's editor (it submits, Shift+Enter adds
 * a newline) and its behaviour has changed across releases. An explicit click
 * on the submit control is unambiguous.
 */
async function clickSend(page: Page): Promise<void> {
  // Prefer an explicit send button: it is unambiguous. But ChatGPT ships
  // different composer variants per account (A/B), and some render no locatable
  // send control at all -- only an icon button with no stable selector. On
  // those, pressing Enter in the ProseMirror composer submits (Shift+Enter is
  // newline). Enter was avoided as the primary path because its meaning is
  // context-dependent, but as a FALLBACK it is safe here precisely because the
  // caller verifies afterwards that the message actually appeared in the
  // thread -- a stray newline fails loudly rather than sending the wrong thing.
  const deadline = Date.now() + 5000;
  let r = await resolveChain(page, "sendButton");
  while (r.hit === null && Date.now() < deadline) {
    await sleep(200);
    r = await resolveChain(page, "sendButton");
  }

  if (r.hit !== null) {
    try {
      await (await firstVisible(r.locator)).click({ timeout: 5000 });
      return;
    } catch (e) {
      fail("E_SEND_UNCONFIRMED", "Could not click the send button; the message may still be sitting in the composer.", {
        cause: e,
      });
    }
  }

  // No send button in this variant -- fall back to Enter. The post-send check
  // in confirmUserMessage is what makes this safe.
  log.warn("no send button located; submitting with Enter", {});
  await page.keyboard.press("Enter");
}

/** Post-condition: the message really is in the thread as a user turn. */
async function confirmUserMessage(page: Page, message: string, before: Set<string>): Promise<string | null> {
  const deadline = Date.now() + 15_000;
  // Head/tail skeleton match, for the same reason as the composer read-back:
  // the sent user message is rendered with markdown applied, so its text no
  // longer matches the raw input character for character. Requiring the sent
  // message's head and tail to both appear in the newest user bubble confirms
  // the right message landed without demanding exact fidelity.
  const exp = skeleton(message.trim());
  const sample = Math.min(24, exp.length);
  const head = exp.slice(0, sample);
  const tail = exp.slice(exp.length - sample);

  while (Date.now() < deadline) {
    const snap = await lastMessage(page, "user");
    if (snap) {
      const act = skeleton(snap.text);
      if (exp.length === 0 || (act.includes(head) && act.includes(tail))) {
        if (!snap.messageId || !before.has(snap.messageId)) return snap.messageId;
      }
    }
    await sleep(250);
  }

  fail("E_SEND_UNCONFIRMED", "The message did not appear in the conversation within 15s.", {
    hint: "Check the browser window: it may have been rejected, rate-limited, or still be in flight.",
  });
}

async function waitForConversationId(page: Page, urlBefore: string): Promise<string | null> {
  const allowlist = loadAllowlist();
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const url = page.url();
    if (url !== urlBefore) {
      const id = classifyUrl(url, allowlist).conversationId;
      if (id) return id;
    }
    await sleep(300);
  }
  return null;
}

/**
 * The alphanumeric skeleton of a string: lower-cased letters and digits only,
 * every space, punctuation and markdown marker removed. Used to compare what
 * was typed against what the markdown-aware composer rendered -- it ignores
 * cosmetic reformatting (bullets, soft breaks) but still changes when words go
 * missing, which is the corruption the comparison must catch.
 */
function skeleton(s: string): string {
  return s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
}

function preview(s: string, n = 120): string {
  const one = s.replace(/\s+/g, " ");
  return one.length > n ? one.slice(0, n) + "…" : one;
}
