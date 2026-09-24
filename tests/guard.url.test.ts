import { describe, expect, it } from "vitest";
import { classifyUrl, extractConversationId } from "../src/guard/url.js";
import { allowlistSchema } from "../src/config/schema.js";
import { readFileSync } from "node:fs";

const allowlist = allowlistSchema.parse(JSON.parse(readFileSync("config/default.allowlist.json", "utf8")));
const CONV = "0f9a1b2c-3d4e-5f60-7182-93a4b5c6d7e8";

describe("classifyUrl", () => {
  it("recognises a saved conversation and extracts its id", () => {
    const r = classifyUrl(`https://chatgpt.com/c/${CONV}`, allowlist);
    expect(r.ok).toBe(true);
    expect(r.kind).toBe("conversation");
    expect(r.conversationId).toBe(CONV);
  });

  it("recognises a new chat as having no conversation id", () => {
    const r = classifyUrl("https://chatgpt.com/", allowlist);
    expect(r.ok).toBe(true);
    expect(r.kind).toBe("new-chat");
    expect(r.conversationId).toBeNull();
  });

  it("recognises a custom GPT conversation", () => {
    const r = classifyUrl(`https://chatgpt.com/g/g-abc123XYZ/c/${CONV}`, allowlist);
    expect(r.ok).toBe(true);
    expect(r.kind).toBe("gpt");
    expect(r.conversationId).toBe(CONV);
  });

  it("recognises a project chat", () => {
    const r = classifyUrl(`https://chatgpt.com/g/g-p-proj01/c/${CONV}`, allowlist);
    expect(r.ok).toBe(true);
    expect(r.kind).toBe("project");
    expect(r.conversationId).toBe(CONV);
  });

  it("normalises conversation ids to lower case so aliases match either form", () => {
    const upper = CONV.toUpperCase();
    expect(classifyUrl(`https://chatgpt.com/c/${upper}`, allowlist).conversationId).toBe(CONV);
  });

  // Deny rules must win over allow patterns, so an overlap added later
  // still resolves to "deny".
  it.each([
    ["settings", "https://chatgpt.com/settings/general"],
    ["auth", "https://chatgpt.com/auth/login"],
    ["api", "https://chatgpt.com/api/auth/session"],
    ["share", "https://chatgpt.com/share/abc"],
    ["gpt store", "https://chatgpt.com/gpts"],
    ["pricing", "https://chatgpt.com/pricing"],
  ])("denies %s", (_label, url) => {
    const r = classifyUrl(url, allowlist);
    expect(r.ok).toBe(false);
  });

  it("rejects a conversation-looking path on a lookalike host", () => {
    const r = classifyUrl(`https://chatgpt.com.evil.tld/c/${CONV}`, allowlist);
    expect(r.ok).toBe(false);
    expect(r.conversationId).toBeNull();
  });

  it("rejects a malformed conversation id", () => {
    expect(classifyUrl("https://chatgpt.com/c/not-a-uuid", allowlist).ok).toBe(false);
  });

  it("reports an unknown but same-origin path as not ok", () => {
    const r = classifyUrl("https://chatgpt.com/some/unknown/page", allowlist);
    expect(r.ok).toBe(false);
    expect(r.origin).toBe("https://chatgpt.com");
  });
});

describe("extractConversationId", () => {
  it("returns null when the path carries no conversation", () => {
    expect(extractConversationId("/", allowlist)).toBeNull();
    expect(extractConversationId("/g/g-abc/", allowlist)).toBeNull();
  });
});
