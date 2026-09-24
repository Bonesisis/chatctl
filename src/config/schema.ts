import { z } from "zod";

export const identityModeSchema = z.enum(["strict", "warn", "off"]);
export type IdentityMode = z.infer<typeof identityModeSchema>;

export const accountSchema = z.object({
  alias: z
    .string()
    .min(1)
    .regex(/^[a-z0-9][a-z0-9_-]*$/i, "alias must be alphanumeric with - or _"),
  profileDir: z.string().min(1),
  debugPort: z.number().int().min(1024).max(65535),
  expectedEmail: z.string().email().optional(),
  /** Explicit browser binary/app bundle. Omitted means auto-detection. */
  browserPath: z.string().optional(),
  identityMode: identityModeSchema.optional(),
  note: z.string().optional(),
});
export type AccountConfig = z.infer<typeof accountSchema>;

export const accountsFileSchema = z.object({
  version: z.literal(1),
  accounts: z.array(accountSchema).default([]),
});
export type AccountsFile = z.infer<typeof accountsFileSchema>;

export const settingsSchema = z.object({
  version: z.literal(1).default(1),
  features: z
    .object({
      /** Model switching is fragile against UI changes; opt in explicitly. */
      modelSwitch: z.boolean().default(false),
      daemon: z.boolean().default(false),
    })
    .default({ modelSwitch: false, daemon: false }),
  defaults: z
    .object({
      identityMode: identityModeSchema.default("warn"),
      readTimeoutMs: z.number().int().positive().default(180_000),
      /** Extra Chrome flags appended to every launch. Use sparingly. */
      extraBrowserArgs: z.array(z.string()).default([]),
    })
    .default({ identityMode: "warn", readTimeoutMs: 180_000, extraBrowserArgs: [] }),
});
export type Settings = z.infer<typeof settingsSchema>;

export const stateSchema = z.object({
  version: z.literal(1).default(1),
  activeAccount: z.string().nullable().default(null),
  /** Active chat is scoped per account, so switching accounts cannot leak a target. */
  activeChatByAccount: z.record(z.string(), z.string()).default({}),
});
export type State = z.infer<typeof stateSchema>;

export const aliasesFileSchema = z.object({
  version: z.literal(1).default(1),
  /** account alias -> chat alias -> conversation id (or "target:<id>" for unsaved chats) */
  byAccount: z.record(z.string(), z.record(z.string(), z.string())).default({}),
});
export type AliasesFile = z.infer<typeof aliasesFileSchema>;

export const allowlistSchema = z.object({
  version: z.number().int(),
  verifiedAt: z.string().optional(),
  origins: z.array(z.string().url()).min(1),
  pathPatterns: z.record(z.string(), z.string()),
  denyPaths: z.array(z.string()).default([]),
  conversationIdFrom: z.array(z.string()).default([]),
});
export type Allowlist = z.infer<typeof allowlistSchema>;

export const selectorsSchema = z.object({
  version: z.number().int(),
  verifiedAt: z.string().optional(),
  note: z.string().optional(),
  chains: z.record(z.string(), z.array(z.string()).min(1)),
  /**
   * Chains whose absence is normal rather than drift: an empty composer has no
   * send button, an empty thread has no messages, a free account has no model
   * switcher. Reporting these as broken would train the reader to ignore the
   * report.
   */
  conditional: z.array(z.string()).default([]),
  /**
   * Chains that are only meaningful relative to a root element (a message node),
   * never against the page as a whole. Resolving them standalone yields a
   * meaningless result, so diagnostics skip them.
   */
  scoped: z.array(z.string()).default([]),
  timings: z.object({
    domReadyMs: z.number().int().positive(),
    streamQuietMs: z.number().int().positive(),
    streamPollMs: z.number().int().positive(),
    defaultReadTimeoutMs: z.number().int().positive(),
    /**
     * How long unchanged text alone is allowed to settle a response when the
     * streaming indicator refuses to clear. Prevents one stuck selector from
     * stalling a command for the whole read timeout.
     */
    stuckIndicatorMs: z.number().int().positive().default(12_000),
  }),
});
export type Selectors = z.infer<typeof selectorsSchema>;
