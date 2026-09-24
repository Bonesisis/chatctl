import type { Allowlist } from "../config/schema.js";
import { checkOrigin } from "./allowlist.js";

export type PageKind = "conversation" | "new-chat" | "gpt" | "project" | "unknown";

export interface UrlClassification {
  ok: boolean;
  kind: PageKind;
  /** Which named pattern matched, for diagnostics. */
  pattern: string | null;
  conversationId: string | null;
  origin: string | null;
  path: string | null;
  reason?: string;
}

const KIND_BY_PATTERN: Record<string, PageKind> = {
  conversation: "conversation",
  gptConversation: "gpt",
  gptRoot: "gpt",
  projectChat: "project",
  newChat: "new-chat",
  codex: "unknown",
};

/**
 * Full URL verdict: origin (G5) plus path shape (G6), plus the conversation id
 * that chat aliases are bound to.
 *
 * Deny patterns are checked before allow patterns so that an accidental overlap
 * in a future config always resolves to "deny".
 */
export function classifyUrl(rawUrl: string, allowlist: Allowlist): UrlClassification {
  const originVerdict = checkOrigin(rawUrl, allowlist);
  if (!originVerdict.allowed) {
    return {
      ok: false,
      kind: "unknown",
      pattern: null,
      conversationId: null,
      origin: originVerdict.origin,
      path: safePath(rawUrl),
      reason: originVerdict.reason,
    };
  }

  const url = new URL(rawUrl);
  const path = url.pathname;

  for (const deny of allowlist.denyPaths) {
    if (new RegExp(deny).test(path)) {
      return {
        ok: false,
        kind: "unknown",
        pattern: null,
        conversationId: null,
        origin: url.origin,
        path,
        reason: `path ${path} matches deny rule ${deny}`,
      };
    }
  }

  for (const [name, pattern] of Object.entries(allowlist.pathPatterns)) {
    if (new RegExp(pattern).test(path)) {
      return {
        ok: true,
        kind: KIND_BY_PATTERN[name] ?? "unknown",
        pattern: name,
        conversationId: extractConversationId(path, allowlist),
        origin: url.origin,
        path,
      };
    }
  }

  return {
    ok: false,
    kind: "unknown",
    pattern: null,
    conversationId: null,
    origin: url.origin,
    path,
    reason: `path ${path} matches no allowed pattern`,
  };
}

/** The durable chat identity. Null for a brand-new chat that has not been saved yet. */
export function extractConversationId(path: string, allowlist: Allowlist): string | null {
  for (const pattern of allowlist.conversationIdFrom) {
    const m = new RegExp(pattern).exec(path);
    if (m?.[1]) return m[1].toLowerCase();
  }
  return null;
}

function safePath(rawUrl: string): string | null {
  try {
    return new URL(rawUrl).pathname;
  } catch {
    return null;
  }
}
