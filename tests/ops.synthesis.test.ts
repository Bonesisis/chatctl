import { describe, expect, it } from "vitest";
import { buildSynthesisPrompt, synthesisGate, type SplitPartResult } from "../src/ops/split.js";

function part(
  id: string,
  response: string | null,
  status: "completed" | "failed" = "completed",
  truncated = false,
): SplitPartResult {
  return {
    id,
    account: "W" + id,
    target: null,
    prompt: `Frage ${id}`,
    status,
    response,
    truncated,
    error: null,
    startedAt: null,
    finishedAt: null,
  };
}

describe("buildSynthesisPrompt", () => {
  it("includes every usable analysis with its original question", () => {
    const p = buildSynthesisPrompt("Hauptfrage?", [part("a", "Antwort A"), part("b", "Antwort B")], []);
    expect(p).toContain("Hauptfrage?");
    expect(p).toContain("ANALYSE A");
    expect(p).toContain("Antwort A");
    expect(p).toContain("ANALYSE B");
    expect(p).toContain("Antwort B");
    expect(p).toContain("Frage a");
  });

  it("forbids inventing content and demands contradictions be named", () => {
    const p = buildSynthesisPrompt(null, [part("a", "x")], []);
    expect(p).toContain("Erfinde nichts");
    expect(p).toContain("Widersprüche");
  });

  /**
   * The load-bearing case. A synthesis of one of two analyses reads exactly
   * like a complete answer, so the prompt must force the answer itself to
   * declare the gap -- the reader cannot see the job summary.
   */
  it("tells the model to declare an incomplete basis, naming the missing parts", () => {
    const p = buildSynthesisPrompt("Hauptfrage?", [part("a", "Antwort A")], ["b"]);
    expect(p).toContain("fehlen");
    expect(p).toContain("(b)");
    expect(p).toContain("unvollständiger Grundlage");
  });

  it("says nothing about missing parts when none are missing", () => {
    const p = buildSynthesisPrompt("Hauptfrage?", [part("a", "A"), part("b", "B")], []);
    expect(p).not.toContain("unvollständiger Grundlage");
  });

  it("numbers the structure to match the number of analyses", () => {
    const two = buildSynthesisPrompt(null, [part("a", "A"), part("b", "B")], []);
    expect(two).toContain("4. Übereinstimmungen");
    const one = buildSynthesisPrompt(null, [part("a", "A")], ["b"]);
    expect(one).toContain("3. Übereinstimmungen");
  });

  it("does not leak a failed part's empty response into the prompt", () => {
    const p = buildSynthesisPrompt(null, [part("a", "A")], ["b"]);
    expect(p).not.toContain("ANALYSE B");
  });
});

describe("synthesisGate", () => {
  const two = [part("a", "A"), part("b", "B")];

  it("runs when every part produced an answer", () => {
    expect(synthesisGate(two, 2, [], false)).toEqual({ run: true });
  });

  /**
   * The default that matters. A merge of one of two analyses reads exactly like
   * a complete answer, so refusing is the safe behaviour and the caller has to
   * opt in to the risk.
   */
  it("refuses by default when a part is missing", () => {
    const g = synthesisGate(two, 1, ["b"], false);
    expect(g.run).toBe(false);
    if (!g.run) {
      expect(g.code).toBe("E_USAGE");
      expect(g.message).toContain("b");
      expect(g.message).toContain("--allow-partial-synthesis");
    }
  });

  it("runs on a partial basis once that is explicitly allowed", () => {
    expect(synthesisGate(two, 1, ["b"], true)).toEqual({ run: true });
  });

  it("refuses with nothing to synthesise, even when partial is allowed", () => {
    const g = synthesisGate(two, 0, ["a", "b"], true);
    expect(g.run).toBe(false);
    if (!g.run) expect(g.code).toBe("E_NO_TARGET");
  });
});

describe("truncated analyses", () => {
  it("are flagged both up front and at the analysis itself", () => {
    const p = buildSynthesisPrompt("Frage?", [part("a", "halber Satz", "completed", true)], []);
    expect(p).toContain("abgeschnitten");
    // Once as a global instruction, once inline at the analysis, so neither a
    // skimming model nor a truncating context window loses the caveat.
    expect(p.match(/abgeschnitten/g)?.length).toBeGreaterThanOrEqual(2);
  });

  it("says nothing about truncation when nothing was truncated", () => {
    const p = buildSynthesisPrompt("Frage?", [part("a", "ganz")], []);
    expect(p).not.toContain("abgeschnitten");
  });
});
