import { ExitCode, type ExitCodeValue } from "./exitcodes.js";

/**
 * Every failure chatctl can produce. The code is what users script against;
 * the message is what they read. `hint` carries the "what do I do now" line,
 * which is the difference between a usable error and a frustrating one.
 */
export type ErrorCode =
  // config / registry
  | "E_CONFIG_INVALID"
  | "E_ACCOUNT_UNKNOWN"
  | "E_ACCOUNT_EXISTS"
  | "E_PORT_IN_USE"
  | "E_NO_ACTIVE_ACCOUNT"
  | "E_NO_ACTIVE_CHAT"
  | "E_ALIAS_UNKNOWN"
  // browser / endpoint
  | "E_BROWSER_NOT_FOUND"
  | "E_BROWSER_NOT_RUNNING"
  | "E_ENDPOINT_UNREACHABLE"
  | "E_ENDPOINT_NOT_CHROME"
  | "E_LAUNCH_FAILED"
  | "E_CDP_FAILED"
  // guard
  | "E_PROFILE_NOT_OWNED"
  | "E_ORIGIN_NOT_ALLOWED"
  | "E_PATH_NOT_ALLOWED"
  | "E_PAGE_SHAPE_INVALID"
  | "E_NOT_LOGGED_IN"
  | "E_BOT_CHECK"
  | "E_IDENTITY_MISMATCH"
  | "E_IDENTITY_UNVERIFIABLE"
  | "E_BUSY"
  // targets
  | "E_NO_TARGET"
  | "E_AMBIGUOUS_TARGET"
  | "E_DUPLICATE_CONVERSATION"
  // actions
  | "E_SEND_UNCONFIRMED"
  | "E_COMPOSER_MISMATCH"
  | "E_TIMEOUT"
  | "E_LOCKED"
  // misc
  | "E_NOT_IMPLEMENTED"
  | "E_FEATURE_DISABLED"
  | "E_USAGE"
  | "E_INTERNAL";

const EXIT_BY_CODE: Record<ErrorCode, ExitCodeValue> = {
  E_CONFIG_INVALID: ExitCode.CONFIG,
  E_ACCOUNT_UNKNOWN: ExitCode.CONFIG,
  E_ACCOUNT_EXISTS: ExitCode.CONFIG,
  E_PORT_IN_USE: ExitCode.CONFIG,
  E_NO_ACTIVE_ACCOUNT: ExitCode.CONFIG,
  E_NO_ACTIVE_CHAT: ExitCode.NO_TARGET,
  E_ALIAS_UNKNOWN: ExitCode.NO_TARGET,

  E_BROWSER_NOT_FOUND: ExitCode.BROWSER,
  E_BROWSER_NOT_RUNNING: ExitCode.BROWSER,
  E_ENDPOINT_UNREACHABLE: ExitCode.BROWSER,
  E_ENDPOINT_NOT_CHROME: ExitCode.BROWSER,
  E_LAUNCH_FAILED: ExitCode.BROWSER,
  E_CDP_FAILED: ExitCode.BROWSER,

  E_PROFILE_NOT_OWNED: ExitCode.GUARD,
  E_ORIGIN_NOT_ALLOWED: ExitCode.GUARD,
  E_PATH_NOT_ALLOWED: ExitCode.GUARD,
  E_PAGE_SHAPE_INVALID: ExitCode.GUARD,
  E_IDENTITY_MISMATCH: ExitCode.GUARD,
  E_IDENTITY_UNVERIFIABLE: ExitCode.GUARD,
  E_BUSY: ExitCode.GUARD,

  E_NOT_LOGGED_IN: ExitCode.AUTH,
  E_BOT_CHECK: ExitCode.AUTH,

  E_NO_TARGET: ExitCode.NO_TARGET,
  E_AMBIGUOUS_TARGET: ExitCode.AMBIGUOUS,
  E_DUPLICATE_CONVERSATION: ExitCode.AMBIGUOUS,

  E_SEND_UNCONFIRMED: ExitCode.GUARD,
  E_COMPOSER_MISMATCH: ExitCode.GUARD,
  E_TIMEOUT: ExitCode.TIMEOUT,
  E_LOCKED: ExitCode.BROWSER,

  E_NOT_IMPLEMENTED: ExitCode.UNSUPPORTED,
  E_FEATURE_DISABLED: ExitCode.UNSUPPORTED,
  E_USAGE: ExitCode.USAGE,
  E_INTERNAL: ExitCode.USAGE,
};

export interface ChatctlErrorOptions {
  hint?: string;
  /** Extra rows printed under the error, e.g. the candidate tabs of an ambiguous match. */
  details?: string[];
  cause?: unknown;
}

export class ChatctlError extends Error {
  readonly code: ErrorCode;
  readonly exitCode: ExitCodeValue;
  readonly hint?: string;
  readonly details: string[];

  constructor(code: ErrorCode, message: string, opts: ChatctlErrorOptions = {}) {
    super(message, opts.cause !== undefined ? { cause: opts.cause } : undefined);
    this.name = "ChatctlError";
    this.code = code;
    this.exitCode = EXIT_BY_CODE[code];
    this.hint = opts.hint;
    this.details = opts.details ?? [];
  }

  toJSON() {
    return {
      ok: false as const,
      error: { code: this.code, message: this.message, hint: this.hint, details: this.details },
    };
  }
}

export function fail(code: ErrorCode, message: string, opts?: ChatctlErrorOptions): never {
  throw new ChatctlError(code, message, opts);
}

export function isChatctlError(e: unknown): e is ChatctlError {
  return e instanceof ChatctlError;
}
