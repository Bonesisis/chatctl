import type { Locator, Page } from "playwright-core";
import { resolveChain, timings } from "../config/selectors.js";
import { fail } from "../core/errors.js";
import { sleep } from "./endpoint.js";

export interface MessageSnapshot {
  messageId: string | null;
  role: "user" | "assistant" | "system" | "unknown";
  text: string;
}

/** True while ChatGPT is still producing a response. */
export async function isStreaming(page: Page): Promise<boolean> {
  const stop = await resolveChain(page, "stopButton");
  if (stop.hit === null) return false;
  try {
    return await stop.locator.first().isVisible({ timeout: 500 });
  } catch {
    return false;
  }
}

export async function listMessageIds(page: Page): Promise<string[]> {
  const r = await resolveChain(page, "anyMessage");
  if (r.hit === null) return [];
  return r.locator.evaluateAll((nodes) =>
    nodes.map((n) => (n as HTMLElement).getAttribute("data-message-id") ?? (n as HTMLElement).id ?? ""),
  );
}

export async function lastMessage(page: Page, role: "assistant" | "user"): Promise<MessageSnapshot | null> {
  const chain = role === "assistant" ? "assistantMessage" : "userMessage";
  const r = await resolveChain(page, chain);
  if (r.hit === null) return null;
  const count = await r.locator.count();
  if (count === 0) return null;
  const node = r.locator.nth(count - 1);
  return readMessage(node, role);
}

async function readMessage(node: Locator, role: MessageSnapshot["role"]): Promise<MessageSnapshot> {
  const messageId = await node.getAttribute("data-message-id");
  const text = await extractText(node);
  return { messageId, role, text };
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
export async function extractText(node: Locator): Promise<string> {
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
  });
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
  const { streamQuietMs, streamPollMs } = timings();
  const deadline = Date.now() + timeoutMs;
  let lastText = "";
  let quietSince = 0;

  while (Date.now() < deadline) {
    const streaming = await isStreaming(page);
    const snap = await lastMessage(page, "assistant");
    const text = snap?.text ?? "";

    if (text !== lastText) {
      lastText = text;
      quietSince = 0;
    } else if (!streaming && text.length > 0) {
      if (quietSince === 0) quietSince = Date.now();
      if (Date.now() - quietSince >= streamQuietMs) return { settled: true, snapshot: snap };
    }
    await sleep(streamPollMs);
  }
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
  return r.locator.first();
}
