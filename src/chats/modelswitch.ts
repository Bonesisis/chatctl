import type { Page } from "playwright-core";
import { resolveChain } from "../config/selectors.js";
import { fail } from "../core/errors.js";
import { loadSettings } from "../config/load.js";

/**
 * Model handling.
 *
 * Reading the currently shown model is safe: it is one attribute of one
 * element, and a miss simply yields null.
 *
 * CHANGING the model is not implemented yet, and that is a deliberate MVP
 * boundary rather than an oversight. Two mechanisms exist, with very different
 * stability, both documented in docs/SELECTORS.md:
 *
 *   1. `?model=<slug>` on a NEW chat. Reasonably stable, but only works before
 *      the first message, and the slugs change with OpenAI's lineup.
 *   2. The in-page model dropdown. Fragile: it is a headless-UI menu whose
 *      test ids and structure have changed repeatedly, the available entries
 *      depend on the account's plan, and a misclick silently picks a DIFFERENT
 *      model -- a failure the user would only notice in the answer quality.
 *
 * Shipping (2) as if it were reliable would undermine the point of the rest of
 * this tool, so it stays behind features.modelSwitch until it has been verified
 * against a stable set of selectors.
 */
export async function readCurrentModel(page: Page): Promise<string | null> {
  const r = await resolveChain(page, "modelSwitcherButton");
  if (r.hit === null) return null;
  try {
    const text = (await r.locator.first().innerText()).trim();
    return text.replace(/\s+/g, " ") || null;
  } catch {
    return null;
  }
}

export async function setModel(_page: Page, model: string): Promise<never> {
  const settings = loadSettings();
  if (!settings.features.modelSwitch) {
    fail("E_FEATURE_DISABLED", `Model switching is disabled (would have selected "${model}").`, {
      hint:
        'Enable it with  features.modelSwitch: true  in ~/.chatctl/config.json.\n' +
        "Note it is not implemented yet -- see docs/ROADMAP.md (M6) and docs/SELECTORS.md.",
    });
  }
  fail("E_NOT_IMPLEMENTED", `Model switching is not implemented yet (requested "${model}").`, {
    hint: "Tracked as milestone M6. The contract and both candidate mechanisms are described in docs/SELECTORS.md.",
  });
}
