import type { Page } from "playwright-core";
import type { PageKind } from "../guard/url.js";

export interface ChatTarget {
  accountAlias: string;
  /** CDP target id. Unique right now, but a new one after close/reopen. */
  targetId: string;
  /** Durable identity. Null for a new chat that has not been saved yet. */
  conversationId: string | null;
  kind: PageKind;
  url: string;
  title: string;
  /** User-assigned alias, bound to conversationId (or to a target id for unsaved chats). */
  alias: string | null;
  page: Page;
}

/** A tab that exists but is not a usable ChatGPT chat, kept for `tabs list`. */
export interface BlockedTarget {
  targetId: string;
  url: string;
  title: string;
  reason: string;
}

export interface ChatInventory {
  chats: ChatTarget[];
  blocked: BlockedTarget[];
}

export function describeTarget(t: ChatTarget): string {
  const bits = [
    t.alias ? `alias=${t.alias}` : null,
    t.conversationId ? `conv=${t.conversationId}` : "conv=<unsaved>",
    `target=${t.targetId.slice(0, 12)}`,
    `kind=${t.kind}`,
  ].filter(Boolean);
  return bits.join("  ");
}
