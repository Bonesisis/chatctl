import { fail } from "../core/errors.js";
import { activeChatAlias } from "../accounts/session.js";
import { requireAlias, type AliasBinding } from "./aliases.js";
import type { ChatTarget } from "./model.js";

export interface TargetSelector {
  /** Exact CDP target id (or a unique prefix of one). */
  target?: string;
  /** Conversation id from the URL. */
  conv?: string;
  /** User-assigned chat alias. */
  tab?: string;
}

export interface ResolutionTrace {
  via: "target" | "conversation" | "alias" | "active-chat";
  input: string;
}

export interface Resolution {
  chat: ChatTarget;
  trace: ResolutionTrace;
}

/**
 * Picks exactly one chat, or refuses.
 *
 * The rule the whole tool is built around: there is NO fallback to "the active
 * tab" and no tie-breaking heuristic. If the selector does not narrow the set
 * to exactly one chat, the command stops and prints the candidates. Picking for
 * the user here would mean sending a message into the wrong conversation, which
 * is not recoverable.
 */
export function resolveTarget(
  chats: ChatTarget[],
  accountAlias: string,
  selector: TargetSelector,
): Resolution {
  if (selector.target) return byTargetId(chats, selector.target);
  if (selector.conv) return byConversation(chats, selector.conv, "conversation", selector.conv);
  if (selector.tab) return byAlias(chats, accountAlias, selector.tab);

  const active = activeChatAlias(accountAlias);
  if (active) {
    const r = byAlias(chats, accountAlias, active);
    return { chat: r.chat, trace: { via: "active-chat", input: active } };
  }

  fail("E_NO_ACTIVE_CHAT", `No chat selected for account "${accountAlias}".`, {
    details: chats.length ? summarize(chats) : ["no ChatGPT chats are open in this browser"],
    hint:
      "Choose one explicitly:  --tab <alias>  |  --conv <conversation-id>  |  --target <target-id>\n" +
      "Or set a default:  chatctl chat use <alias>",
  });
}

function byTargetId(chats: ChatTarget[], wanted: string): Resolution {
  const exact = chats.filter((c) => c.targetId === wanted);
  const matches = exact.length ? exact : chats.filter((c) => c.targetId.startsWith(wanted));

  if (matches.length === 0) {
    fail("E_NO_TARGET", `No open tab with target id "${wanted}".`, {
      details: summarize(chats),
      hint: "Target ids change when a tab is closed and reopened. Run:  chatctl chat list",
    });
  }
  if (matches.length > 1) {
    fail("E_AMBIGUOUS_TARGET", `Target id prefix "${wanted}" matches ${matches.length} tabs.`, {
      details: summarize(matches),
      hint: "Use the full target id.",
    });
  }
  return { chat: matches[0] as ChatTarget, trace: { via: "target", input: wanted } };
}

function byConversation(chats: ChatTarget[], conv: string, via: ResolutionTrace["via"], input: string): Resolution {
  const wanted = conv.toLowerCase();
  const matches = chats.filter((c) => c.conversationId === wanted);

  if (matches.length === 0) {
    fail("E_NO_TARGET", `Conversation ${wanted} is not open in this browser.`, {
      details: summarize(chats),
      hint: "Open it first:  chatctl chat open --conv " + wanted,
    });
  }
  if (matches.length > 1) {
    // The same conversation open in two tabs. There is no defensible way to
    // choose one, so name both and make the user decide.
    fail("E_DUPLICATE_CONVERSATION", `Conversation ${wanted} is open in ${matches.length} tabs at once.`, {
      details: summarize(matches),
      hint: "Address one directly with  --target <target-id>, or close the duplicate tab.",
    });
  }
  return { chat: matches[0] as ChatTarget, trace: { via, input } };
}

function byAlias(chats: ChatTarget[], accountAlias: string, chatAlias: string): Resolution {
  const binding: AliasBinding = requireAlias(accountAlias, chatAlias);
  if (binding.kind === "target") {
    const r = byTargetId(chats, binding.targetId);
    return { chat: r.chat, trace: { via: "alias", input: chatAlias } };
  }
  const r = byConversation(chats, binding.conversationId, "alias", chatAlias);
  return { chat: r.chat, trace: { via: "alias", input: chatAlias } };
}

function summarize(chats: ChatTarget[]): string[] {
  if (!chats.length) return ["(no ChatGPT chats open)"];
  return chats.map((c) => {
    const alias = c.alias ? `[${c.alias}] ` : "";
    const conv = c.conversationId ?? "<unsaved>";
    return `${alias}target=${c.targetId.slice(0, 12)}  conv=${conv}  ${truncate(c.title, 40)}`;
  });
}

function truncate(s: string, n: number): string {
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
}
