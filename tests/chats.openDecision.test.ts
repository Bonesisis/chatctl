import { describe, expect, it } from "vitest";
import { decideOpen } from "../src/chats/openDecision.js";
import type { ChatTarget } from "../src/chats/model.js";
import { isChatctlError } from "../src/core/errors.js";

const CONV_A = "aaaaaaaa-1111-2222-3333-444444444444";
const CONV_B = "bbbbbbbb-1111-2222-3333-444444444444";

function chat(targetId: string, conversationId: string | null, title = "t"): ChatTarget {
  return {
    accountAlias: "WGonzo1",
    targetId,
    conversationId,
    kind: conversationId ? "conversation" : "new-chat",
    url: conversationId ? `https://chatgpt.com/c/${conversationId}` : "https://chatgpt.com/",
    title,
    alias: null,
    page: {} as ChatTarget["page"],
  };
}

function codeOf(fn: () => unknown): string {
  try {
    fn();
    return "NO_ERROR";
  } catch (e) {
    return isChatctlError(e) ? e.code : "NOT_CHATCTL_ERROR";
  }
}

describe("decideOpen", () => {
  it("reuses the tab when the conversation is already open", () => {
    const d = decideOpen([chat("T1", CONV_A), chat("T2", CONV_B)], CONV_A);
    expect(d.action).toBe("reuse");
    if (d.action === "reuse") expect(d.chat.targetId).toBe("T1");
  });

  it("matches the conversation id case-insensitively", () => {
    const d = decideOpen([chat("T1", CONV_A)], CONV_A.toUpperCase());
    expect(d.action).toBe("reuse");
  });

  it("creates a tab when the conversation is not open", () => {
    const d = decideOpen([chat("T1", CONV_B)], CONV_A);
    expect(d).toEqual({ action: "create", reason: "no-match" });
  });

  it("creates a tab when nothing is open at all", () => {
    expect(decideOpen([], CONV_A)).toEqual({ action: "create", reason: "no-match" });
  });

  // A new chat has no identity yet, so it can never be "already open".
  it("always creates for a new chat", () => {
    const d = decideOpen([chat("T1", null), chat("T2", CONV_A)], null);
    expect(d).toEqual({ action: "create", reason: "new-chat" });
  });

  // The key regression: opening a third tab for an already-ambiguous
  // conversation would make the problem worse rather than better.
  it("refuses when the conversation is already open twice", () => {
    const dupes = [chat("T1", CONV_A, "Erste"), chat("T2", CONV_A, "Zweite")];
    expect(codeOf(() => decideOpen(dupes, CONV_A))).toBe("E_DUPLICATE_CONVERSATION");
  });

  it("names every duplicate so the user can resolve it", () => {
    const dupes = [chat("T1", CONV_A, "Erste"), chat("T2", CONV_A, "Zweite"), chat("T3", CONV_A, "Dritte")];
    try {
      decideOpen(dupes, CONV_A);
      expect.unreachable();
    } catch (e) {
      if (!isChatctlError(e)) throw e;
      const text = e.details.join("\n");
      for (const t of ["T1", "T2", "T3"]) expect(text).toContain(t);
    }
  });

  it("ignores unsaved chats when matching a conversation", () => {
    const d = decideOpen([chat("T1", null), chat("T2", null)], CONV_A);
    expect(d).toEqual({ action: "create", reason: "no-match" });
  });
});
