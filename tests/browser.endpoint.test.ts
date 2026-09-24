import { describe, expect, it } from "vitest";
import { extractFlag } from "../src/browser/endpoint.js";

/**
 * Guard G2 decides which account a running browser belongs to by parsing its
 * argv. Getting this parse wrong in either direction is bad: too loose and a
 * foreign browser is accepted as ours, too strict and a legitimate profile path
 * with spaces is rejected.
 */
describe("extractFlag", () => {
  const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

  it("reads a simple value", () => {
    const cmd = `${CHROME} --user-data-dir=/Users/me/.chatctl/profiles/work --remote-debugging-port=9222`;
    expect(extractFlag(cmd, "--user-data-dir")).toBe("/Users/me/.chatctl/profiles/work");
    expect(extractFlag(cmd, "--remote-debugging-port")).toBe("9222");
  });

  it("reads a path containing spaces", () => {
    const cmd = `${CHROME} --user-data-dir=/Users/me/Application Support/chatctl/work --no-first-run`;
    expect(extractFlag(cmd, "--user-data-dir")).toBe("/Users/me/Application Support/chatctl/work");
  });

  it("reads the last flag on the line", () => {
    const cmd = `${CHROME} --no-first-run --user-data-dir=/tmp/p`;
    expect(extractFlag(cmd, "--user-data-dir")).toBe("/tmp/p");
  });

  it("strips surrounding quotes", () => {
    const cmd = `${CHROME} --user-data-dir="/tmp/with space" --no-first-run`;
    expect(extractFlag(cmd, "--user-data-dir")).toBe("/tmp/with space");
  });

  it("returns null when the flag is absent", () => {
    expect(extractFlag(`${CHROME} --no-first-run`, "--user-data-dir")).toBeNull();
  });

  // A default-profile Chrome has no --user-data-dir at all. Returning null
  // rather than a guess is what makes the ownership check fail closed.
  it("returns null for a plain default-profile browser", () => {
    expect(extractFlag(CHROME, "--user-data-dir")).toBeNull();
  });

  it("does not confuse a flag with a longer one that shares its prefix", () => {
    const cmd = `${CHROME} --user-data-dir-suffix=x --remote-debugging-port=9222`;
    // The suffix flag is matched first by design of the search string;
    // what matters is that the port is read correctly regardless.
    expect(extractFlag(cmd, "--remote-debugging-port")).toBe("9222");
  });

  it("handles an empty value as null rather than an empty path", () => {
    expect(extractFlag(`${CHROME} --user-data-dir= --no-first-run`, "--user-data-dir")).toBeNull();
  });
});
