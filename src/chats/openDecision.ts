import { ChatctlError } from "../core/errors.js";
import type { ChatTarget } from "./model.js";

export type OpenDecision =
  | { action: "reuse"; chat: ChatTarget }
  | { action: "create"; reason: "no-match" | "new-chat" };

/**
 * Decides whether opening a chat means reusing an existing tab or creating one.
 *
 * Pure on purpose: every branch that matters here is a targeting decision, and
 * targeting decisions are what this tool must never get wrong. Keeping them out
 * of the IO path makes them exhaustively testable without a browser.
 *
 * `conversationId === null` means "a new chat", which is by definition not
 * something that can already be open -- so it always creates.
 */
export function decideOpen(chats: ChatTarget[], conversationId: string | null): OpenDecision {
  if (conversationId === null) return { action: "create", reason: "new-chat" };

  const wanted = conversationId.toLowerCase();
  const matches = chats.filter((c) => c.conversationId?.toLowerCase() === wanted);

  if (matches.length === 0) return { action: "create", reason: "no-match" };
  if (matches.length === 1) return { action: "reuse", chat: matches[0] as ChatTarget };

  // Already open more than once. Opening yet another tab would make the
  // ambiguity worse, and picking one of them is the guess this tool refuses to
  // make -- so it stops and hands the decision back.
  throw new ChatctlError(
    "E_DUPLICATE_CONVERSATION",
    `Conversation ${wanted} is already open in ${matches.length} tabs.`,
    {
      details: matches.map(
        (c) => `target=${c.targetId.slice(0, 12)}  ${c.alias ? `alias=${c.alias}  ` : ""}${c.title}`,
      ),
      hint:
        "Close the duplicates, or address one directly with --target <target-id>.\n" +
        "chatctl will not open a third tab for a conversation that is already ambiguous.",
    },
  );
}
