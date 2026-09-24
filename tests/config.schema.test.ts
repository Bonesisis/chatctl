import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { accountSchema, allowlistSchema, selectorsSchema, settingsSchema } from "../src/config/schema.js";

const allowlist = allowlistSchema.parse(JSON.parse(readFileSync("config/default.allowlist.json", "utf8")));
const selectors = selectorsSchema.parse(JSON.parse(readFileSync("config/default.selectors.json", "utf8")));

describe("packaged config", () => {
  it("ships a valid allowlist", () => {
    expect(allowlist.origins.length).toBeGreaterThan(0);
    for (const o of allowlist.origins) expect(o.startsWith("https://")).toBe(true);
  });

  it("ships only compilable regexes", () => {
    for (const [name, pattern] of Object.entries(allowlist.pathPatterns)) {
      expect(() => new RegExp(pattern), name).not.toThrow();
    }
    for (const pattern of [...allowlist.denyPaths, ...allowlist.conversationIdFrom]) {
      expect(() => new RegExp(pattern), pattern).not.toThrow();
    }
  });

  /**
   * Regression guard. Path patterns used to overlap: a project chat
   * (/g/g-p-.../c/<id>) also matched the generic GPT pattern, so which kind a
   * URL got classified as depended on JSON key order. Patterns must be
   * mutually exclusive so that ordering cannot matter.
   */
  it("keeps path patterns mutually exclusive", () => {
    const samples = [
      "/",
      "/c/aaaaaaaa-1111-2222-3333-444444444444",
      "/g/g-abc123/c/aaaaaaaa-1111-2222-3333-444444444444",
      "/g/g-abc123",
      "/g/g-p-proj01",
      "/g/g-p-proj01/c/aaaaaaaa-1111-2222-3333-444444444444",
      "/codex",
    ];
    for (const path of samples) {
      const matched = Object.entries(allowlist.pathPatterns)
        .filter(([, p]) => new RegExp(p).test(path))
        .map(([name]) => name);
      expect(matched.length, `${path} matched: ${matched.join(", ")}`).toBeLessThanOrEqual(1);
    }
  });

  it("gives every selector chain at least one fallback for the load-bearing ones", () => {
    for (const chain of ["composer", "sendButton", "stopButton", "threadRoot"]) {
      expect(selectors.chains[chain]?.length, chain).toBeGreaterThan(1);
    }
  });

  it("ships only valid CSS selectors", () => {
    for (const [name, chain] of Object.entries(selectors.chains)) {
      for (const sel of chain) {
        // :scope is valid CSS but not standalone-parsable in every engine.
        if (sel === ":scope") continue;
        expect(() => document.querySelector(sel), `${name}: ${sel}`).not.toThrow();
      }
    }
  });
});

describe("account schema", () => {
  it("accepts a minimal account", () => {
    expect(accountSchema.safeParse({ alias: "work", profileDir: "~/.chatctl/profiles/work", debugPort: 9222 }).success).toBe(true);
  });

  it("rejects an alias that would break a file path", () => {
    for (const alias of ["../evil", "with space", "sub/dir", ""]) {
      expect(accountSchema.safeParse({ alias, profileDir: "~/x", debugPort: 9222 }).success, alias).toBe(false);
    }
  });

  it("rejects a privileged or invalid port", () => {
    for (const debugPort of [80, 443, 0, 70000, -1]) {
      expect(accountSchema.safeParse({ alias: "a", profileDir: "~/x", debugPort }).success, String(debugPort)).toBe(false);
    }
  });

  it("rejects a malformed expected email", () => {
    expect(accountSchema.safeParse({ alias: "a", profileDir: "~/x", debugPort: 9222, expectedEmail: "nope" }).success).toBe(false);
  });
});

describe("settings schema", () => {
  it("defaults the fragile features to off", () => {
    const s = settingsSchema.parse({});
    expect(s.features.modelSwitch).toBe(false);
    expect(s.features.daemon).toBe(false);
  });
});
