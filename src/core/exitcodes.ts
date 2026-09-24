/**
 * Stable process exit codes. Scripts and the future daemon depend on these, so
 * treat them as a public contract: add new codes, never renumber existing ones.
 */
export const ExitCode = {
  OK: 0,
  USAGE: 1,
  CONFIG: 2,
  BROWSER: 3,
  NO_TARGET: 4,
  AMBIGUOUS: 5,
  GUARD: 6,
  AUTH: 7,
  TIMEOUT: 8,
  UNSUPPORTED: 9,
} as const;

export type ExitCodeValue = (typeof ExitCode)[keyof typeof ExitCode];
