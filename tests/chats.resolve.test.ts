import { describe, expect, it, vi, beforeEach } from "vitest";
import type { ChatTarget } from "../src/chats/model.js";
import { isChatctlError } from "../src/core/errors.js";

// The resolver reads aliases and the active chat from ~/.chatctl. Stubbing
// those keeps these tests pure -- they are about the decision logic only.
vi.mock("../src/chats/aliases.js", () => ({
  requireAlias: (_account: string, alias: string) => {
    if (alias === "projekt1") return { kind: "conversation", conversationId: CONV_A };
    if (alias === "unsaved") return { kind: "target", targetId: "TGT-C" };
    const err: Error & { code?: string } = new Error(`no alias ${alias}`);
    err.code = "E_ALIAS_UNKNOWN";
    throw err;
  },
}));

let activeChat: string | null = null;
vi.mock("../src/accounts/session.js", () => ({
  activeChatAlias: () => activeChat,
}));

const { resolveTarget } = await import("../src/chats/resolve.js");

const CONV_A = "aaaaaaaa-1111-2222-3333-444444444444";
const CONV_B = "bbbbbbbb-1111-2222-3333-444444444444";

function chat(targetId: string, conversationId: string | null, title = "t"): ChatTarget {
  return {
    accountAlias: "work",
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

beforeEach(() => {
  activeChat = null;
});

describe("resolveTarget", () => {
  const chats = [chat("TGT-A", CONV_A, "Projekt 1"), chat("TGT-B", CONV_B, "Projekt 2"), chat("TGT-C", null, "New chat")];

  it("resolves by exact target id", () => {
    expect(resolveTarget(chats, "work", { target: "TGT-B" }).chat.conversationId).toBe(CONV_B);
  });

  it("resolves by unique target id prefix", () => {
    expect(resolveTarget(chats, "work", { target: "TGT-A" }).chat.targetId).toBe("TGT-A");
  });

  it("resolves by conversation id, case-insensitively", () => {
    expect(resolveTarget(chats, "work", { conv: CONV_A.toUpperCase() }).chat.targetId).toBe("TGT-A");
  });

  it("resolves by alias", () => {
    const r = resolveTarget(chats, "work", { tab: "projekt1" });
    expect(r.chat.targetId).toBe("TGT-A");
    expect(r.trace.via).toBe("alias");
  });

  it("resolves an unsaved chat through a target-bound alias", () => {
    expect(resolveTarget(chats, "work", { tab: "unsaved" }).chat.targetId).toBe("TGT-C");
  });

  it("falls back to the active chat only when one was explicitly set", () => {
    activeChat = "projekt1";
    const r = resolveTarget(chats, "work", {});
    expect(r.chat.targetId).toBe("TGT-A");
    expect(r.trace.via).toBe("active-chat");
  });

  // The core promise of the tool: no selector means no action, even when
  // there is exactly one obvious candidate.
  it("refuses to guess when nothing is selected", () => {
    expect(codeOf(() => resolveTarget(chats, "work", {}))).toBe("E_NO_ACTIVE_CHAT");
  });

  it("refuses to guess even when only one chat is open", () => {
    expect(codeOf(() => resolveTarget([chat("TGT-A", CONV_A)], "work", {}))).toBe("E_NO_ACTIVE_CHAT");
  });

  it("reports a missing conversation instead of picking a neighbour", () => {
    expect(codeOf(() => resolveTarget(chats, "work", { conv: "cccccccc-1111-2222-3333-444444444444" }))).toBe("E_NO_TARGET");
  });

  it("reports an unknown target id", () => {
    expect(codeOf(() => resolveTarget(chats, "work", { target: "NOPE" }))).toBe("E_NO_TARGET");
  });

  // Two tabs showing the same conversation cannot be told apart by --conv,
  // and choosing one would send a message into an arbitrary window.
  it("refuses when the same conversation is open twice", () => {
    const dupes = [chat("TGT-A", CONV_A, "Projekt 1"), chat("TGT-D", CONV_A, "Projekt 1")];
    expect(codeOf(() => resolveTarget(dupes, "work", { conv: CONV_A }))).toBe("E_DUPLICATE_CONVERSATION");
  });

  it("refuses an alias that resolves to a duplicated conversation", () => {
    const dupes = [chat("TGT-A", CONV_A), chat("TGT-D", CONV_A)];
    expect(codeOf(() => resolveTarget(dupes, "work", { tab: "projekt1" }))).toBe("E_DUPLICATE_CONVERSATION");
  });

  it("refuses an ambiguous target id prefix", () => {
    const similar = [chat("ABC123", CONV_A), chat("ABC456", CONV_B)];
    expect(codeOf(() => resolveTarget(similar, "work", { target: "ABC" }))).toBe("E_AMBIGUOUS_TARGET");
  });

  it("prefers an exact target id over a prefix collision", () => {
    const similar = [chat("ABC", CONV_A), chat("ABC456", CONV_B)];
    expect(resolveTarget(similar, "work", { target: "ABC" }).chat.conversationId).toBe(CONV_A);
  });

  it("lists the candidates when it refuses, so the user can disambiguate", () => {
    try {
      resolveTarget(chats, "work", {});
      expect.unreachable();
    } catch (e) {
      if (!isChatctlError(e)) throw e;
      expect(e.details.join("\n")).toContain("TGT-A");
      expect(e.details.join("\n")).toContain("TGT-B");
    }
  });
});
