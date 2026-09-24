import { fail } from "../core/errors.js";

/**
 * Local control daemon -- milestone M7, not implemented.
 *
 * The CLI already works standalone: it connects over CDP per command and
 * detaches again, which costs a few hundred milliseconds and needs no
 * background process. The daemon exists in the roadmap to amortise that
 * connection and to hold the account locks centrally, not because anything
 * depends on it.
 *
 * When implemented it must: bind a UNIX socket at ~/.chatctl/run/chatctl.sock
 * with mode 0600, never open a TCP port, and call the same `ops/` functions the
 * CLI calls so the guard chain cannot be bypassed by going through the daemon.
 */
export async function startDaemon(): Promise<never> {
  fail("E_NOT_IMPLEMENTED", "The local daemon is not implemented yet.", {
    hint:
      "Use the CLI directly -- it is fully functional standalone.\n" +
      "For remote use, run it over SSH:  ssh <host> chatctl send --account work --tab projekt1 \"...\"\n" +
      "See docs/ROADMAP.md (M7) and src/transport/protocol.ts for the intended contract.",
  });
}

export async function stopDaemon(): Promise<never> {
  fail("E_NOT_IMPLEMENTED", "The local daemon is not implemented yet.");
}

export async function daemonStatus(): Promise<never> {
  fail("E_NOT_IMPLEMENTED", "The local daemon is not implemented yet.");
}
