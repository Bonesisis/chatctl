import { describe, expect, it } from "vitest";
import { checkOrigin } from "../src/guard/allowlist.js";
import { allowlistSchema } from "../src/config/schema.js";
import { readFileSync } from "node:fs";

const allowlist = allowlistSchema.parse(JSON.parse(readFileSync("config/default.allowlist.json", "utf8")));

describe("checkOrigin", () => {
  it("accepts the real ChatGPT origins", () => {
    for (const u of [
      "https://chatgpt.com/",
      "https://chatgpt.com/c/0f9a1b2c-3d4e-5f60-7182-93a4b5c6d7e8",
      "https://chat.openai.com/c/0f9a1b2c-3d4e-5f60-7182-93a4b5c6d7e8",
    ]) {
      expect(checkOrigin(u, allowlist).allowed, u).toBe(true);
    }
  });

  // Each of these is a real-world way to make a URL *look* like chatgpt.com.
  // Exact origin comparison has to reject every one of them.
  it.each([
    ["subdomain-suffix attack", "https://chatgpt.com.evil.tld/c/abc"],
    ["prefix attack", "https://notchatgpt.com/c/abc"],
    ["chatgpt as subdomain of attacker", "https://chatgpt.com.attacker.io/"],
    ["allowlisted host in the query string", "https://evil.com/?next=https://chatgpt.com/c/abc"],
    ["allowlisted host in the path", "https://evil.com/https://chatgpt.com/c/abc"],
    ["allowlisted host in the fragment", "https://evil.com/#https://chatgpt.com"],
    ["userinfo trick", "https://chatgpt.com@evil.tld/c/abc"],
    ["plain http", "http://chatgpt.com/c/abc"],
    ["non-standard port", "https://chatgpt.com:8443/c/abc"],
    ["cyrillic homograph", "https://chatgpt.cоm/"],
    ["punycode form of the homograph", "https://xn--chatgpt-x6e.com/"],
    ["hyphen lookalike", "https://chat-gpt.com/"],
    ["data url", "data:text/html,<h1>chatgpt.com</h1>"],
    ["about:blank", "about:blank"],
    ["file url", "file:///tmp/chatgpt.com/index.html"],
    ["garbage", "not a url at all"],
  ])("rejects %s", (_label, url) => {
    expect(checkOrigin(url, allowlist).allowed).toBe(false);
  });

  it("explains why it rejected", () => {
    const v = checkOrigin("https://chatgpt.com.evil.tld/", allowlist);
    expect(v.allowed).toBe(false);
    if (!v.allowed) expect(v.reason).toContain("not allowlisted");
  });
});
