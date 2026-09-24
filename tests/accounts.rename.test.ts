import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, existsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isChatctlError } from "../src/core/errors.js";
import { addAccount, findAccount, renameAccount } from "../src/accounts/registry.js";
import { loadAliases, loadState, saveAliases, saveState } from "../src/config/load.js";

// chatctlHome() reads CHATCTL_HOME on every call rather than caching it at
// import time, so pointing the env var at a temp dir per test is enough --
// no module reloading needed.

let home: string;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "chatctl-rename-"));
  process.env.CHATCTL_HOME = home;
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
  delete process.env.CHATCTL_HOME;
});

function codeOf(fn: () => unknown): string {
  try {
    fn();
    return "NO_ERROR";
  } catch (e) {
    return isChatctlError(e) ? e.code : "NOT_CHATCTL_ERROR";
  }
}

describe("renameAccount", () => {
  it("moves the profile directory and the registry entry", () => {
    addAccount({ alias: "test", port: 9333 });
    mkdirSync(join(home, "profiles", "test"), { recursive: true });
    writeFileSync(join(home, "profiles", "test", "marker"), "session");

    const r = renameAccount("test", "WGonzo1");

    expect(r.to).toBe("WGonzo1");
    expect(existsSync(join(home, "profiles", "WGonzo1", "marker"))).toBe(true);
    expect(existsSync(join(home, "profiles", "test"))).toBe(false);
    expect(findAccount("test")).toBeNull();
    expect(findAccount("WGonzo1")?.debugPort).toBe(9333);
  });

  it("carries chat aliases and the active-chat pointer across", () => {
    addAccount({ alias: "test", port: 9333 });
    mkdirSync(join(home, "profiles", "test"), { recursive: true });

    const aliases = loadAliases();
    aliases.byAccount["test"] = { probe: "aaaaaaaa-1111-2222-3333-444444444444" };
    saveAliases(aliases);

    const state = loadState();
    state.activeAccount = "test";
    state.activeChatByAccount["test"] = "probe";
    saveState(state);

    const r = renameAccount("test", "WGonzo1");

    expect(r.chatAliasesMoved).toBe(1);
    expect(r.wasActive).toBe(true);
    const after = loadAliases();
    expect(after.byAccount["WGonzo1"]?.probe).toBe("aaaaaaaa-1111-2222-3333-444444444444");
    expect(after.byAccount["test"]).toBeUndefined();
    const s2 = loadState();
    expect(s2.activeAccount).toBe("WGonzo1");
    expect(s2.activeChatByAccount["WGonzo1"]).toBe("probe");
    expect(s2.activeChatByAccount["test"]).toBeUndefined();
  });

  it("refuses to overwrite an existing account", () => {
    addAccount({ alias: "one", port: 9333 });
    addAccount({ alias: "two", port: 9334 });
    expect(codeOf(() => renameAccount("one", "two"))).toBe("E_ACCOUNT_EXISTS");
  });

  it("rejects an alias that would escape the profiles directory", () => {
    addAccount({ alias: "one", port: 9333 });
    for (const bad of ["../evil", "with space", "sub/dir", "-leading"]) {
      expect(codeOf(() => renameAccount("one", bad)), bad).toBe("E_CONFIG_INVALID");
    }
  });

  it("reports an unknown account", () => {
    expect(codeOf(() => renameAccount("nope", "other"))).toBe("E_ACCOUNT_UNKNOWN");
  });
});
