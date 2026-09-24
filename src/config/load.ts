import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ZodType, ZodTypeDef } from "zod";
import { fail } from "../core/errors.js";
import {
  aliasesFileSchema,
  accountsFileSchema,
  allowlistSchema,
  selectorsSchema,
  settingsSchema,
  stateSchema,
  type AliasesFile,
  type AccountsFile,
  type Allowlist,
  type Selectors,
  type Settings,
  type State,
} from "./schema.js";
import { ensureHome, packagedConfigDir, paths } from "./paths.js";

// The third type parameter decouples the schema INPUT type (pre-defaults) from
// the parsed OUTPUT type, so schemas using .default() still satisfy this signature.
function readJson<T>(file: string, schema: ZodType<T, ZodTypeDef, any>, fallback: () => T, label: string): T {
  let raw: string;
  try {
    raw = readFileSync(file, "utf8");
  } catch (e) {
    const err = e as NodeJS.ErrnoException;
    if (err.code === "ENOENT") return fallback();
    fail("E_CONFIG_INVALID", `Cannot read ${label} (${file}): ${err.message}`, { cause: e });
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (e) {
    fail("E_CONFIG_INVALID", `${label} is not valid JSON: ${file}`, {
      hint: "Fix the syntax or delete the file to regenerate defaults.",
      cause: e,
    });
  }
  const result = schema.safeParse(parsed);
  if (!result.success) {
    fail("E_CONFIG_INVALID", `${label} failed validation: ${file}`, {
      details: result.error.issues.map((i) => `${i.path.join(".") || "<root>"}: ${i.message}`),
      hint: "See config/accounts.example.json for the expected shape.",
    });
  }
  return result.data;
}

function writeJson(file: string, value: unknown): void {
  ensureHome();
  writeFileSync(file, JSON.stringify(value, null, 2) + "\n", { mode: 0o600 });
}

/* ---------- runtime state (~/.chatctl) ---------- */

export function loadAccountsFile(): AccountsFile {
  return readJson(paths.accounts(), accountsFileSchema, () => ({ version: 1 as const, accounts: [] }), "accounts.json");
}
export function saveAccountsFile(v: AccountsFile): void {
  writeJson(paths.accounts(), v);
}

export function loadSettings(): Settings {
  return readJson(paths.config(), settingsSchema, () => settingsSchema.parse({ version: 1 }), "config.json");
}
export function saveSettings(v: Settings): void {
  writeJson(paths.config(), v);
}

export function loadState(): State {
  return readJson(paths.state(), stateSchema, () => stateSchema.parse({ version: 1 }), "state.json");
}
export function saveState(v: State): void {
  writeJson(paths.state(), v);
}

export function loadAliases(): AliasesFile {
  return readJson(paths.aliases(), aliasesFileSchema, () => aliasesFileSchema.parse({ version: 1 }), "aliases.json");
}
export function saveAliases(v: AliasesFile): void {
  writeJson(paths.aliases(), v);
}

/* ---------- packaged, versioned config (repo) ---------- */

let allowlistCache: Allowlist | null = null;
let selectorsCache: Selectors | null = null;

/**
 * User overrides live at ~/.chatctl/allowlist.json and ~/.chatctl/selectors.json.
 * They fully replace the packaged file so a user can react to a UI change
 * without waiting for a release -- the whole point of keeping these as data.
 */
export function loadAllowlist(): Allowlist {
  if (allowlistCache) return allowlistCache;
  const override = join(paths.home(), "allowlist.json");
  const packaged = join(packagedConfigDir(), "default.allowlist.json");
  const fromOverride = readJson<Allowlist | null>(
    override,
    allowlistSchema.nullable(),
    () => null,
    "allowlist.json override",
  );
  const resolved =
    fromOverride ??
    readJson(packaged, allowlistSchema, () => fail("E_CONFIG_INVALID", `Missing ${packaged}`), "allowlist");
  allowlistCache = resolved;
  return resolved;
}

export function loadSelectors(): Selectors {
  if (selectorsCache) return selectorsCache;
  const override = join(paths.home(), "selectors.json");
  const packaged = join(packagedConfigDir(), "default.selectors.json");
  const fromOverride = readJson<Selectors | null>(
    override,
    selectorsSchema.nullable(),
    () => null,
    "selectors.json override",
  );
  const resolved =
    fromOverride ??
    readJson(packaged, selectorsSchema, () => fail("E_CONFIG_INVALID", `Missing ${packaged}`), "selectors");
  selectorsCache = resolved;
  return resolved;
}

/** Test seam. */
export function __resetConfigCaches(): void {
  allowlistCache = null;
  selectorsCache = null;
}
