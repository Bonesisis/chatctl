import type { Locator, Page } from "playwright-core";
import { loadSelectors } from "./load.js";
import type { Selectors } from "./schema.js";
import { log } from "../core/logger.js";

export type ChainName = string;

export interface ChainHit {
  chain: ChainName;
  selector: string;
  /** 0 = the primary selector still works; >0 = the UI moved and we fell back. */
  index: number;
  drift: boolean;
  count: number;
}

export interface ChainMiss {
  chain: ChainName;
  tried: string[];
}

export type ChainResult = { hit: ChainHit; locator: Locator } | { hit: null; miss: ChainMiss };

function chainOf(sel: Selectors, name: ChainName): string[] {
  const chain = sel.chains[name];
  if (!chain) throw new Error(`Unknown selector chain "${name}". Check config/default.selectors.json.`);
  return chain;
}

/**
 * Tries each selector of a chain in order and returns the first that matches
 * anything.
 *
 * Reporting *which* entry won is the point. When a fallback wins, the primary
 * selector has stopped matching, which means ChatGPT's UI changed and the
 * config needs updating. Surfacing that as SELECTOR_DRIFT in `chatctl inspect`
 * turns a future silent breakage into a visible warning.
 */
export async function resolveChain(
  page: Page,
  name: ChainName,
  opts: { root?: Locator; timeoutMs?: number } = {},
): Promise<ChainResult> {
  const sel = loadSelectors();
  const selectors = chainOf(sel, name);
  const tried: string[] = [];

  for (let i = 0; i < selectors.length; i++) {
    const selector = selectors[i] as string;
    tried.push(selector);
    try {
      const locator = opts.root ? opts.root.locator(selector) : page.locator(selector);
      const count = await locator.count();
      if (count > 0) {
        const hit: ChainHit = { chain: name, selector, index: i, drift: i > 0, count };
        if (hit.drift) {
          log.warn("selector drift", { chain: name, selector, index: i, primary: selectors[0] });
        }
        return { hit, locator };
      }
    } catch {
      // An invalid selector in a user override must not abort the whole chain.
      continue;
    }
  }
  return { hit: null, miss: { chain: name, tried } };
}

/** Convenience: does anything in this chain match right now? */
export async function chainMatches(page: Page, name: ChainName, opts: { root?: Locator } = {}): Promise<boolean> {
  const r = await resolveChain(page, name, opts);
  return r.hit !== null;
}

export function timings() {
  return loadSelectors().timings;
}
