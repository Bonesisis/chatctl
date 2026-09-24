import { Command } from "commander";
import { daemonStatus, startDaemon, stopDaemon } from "../../transport/daemon.js";

/**
 * Registered so the interface is discoverable and the not-implemented state is
 * explicit rather than a missing command.
 */
export function daemonCommand(): Command {
  const cmd = new Command("daemon").description("local control daemon (milestone M7 -- not implemented)");
  cmd.command("start").description("start the daemon").action(async () => void (await startDaemon()));
  cmd.command("stop").description("stop the daemon").action(async () => void (await stopDaemon()));
  cmd.command("status").description("show daemon status").action(async () => void (await daemonStatus()));
  return cmd;
}
