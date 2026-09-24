import { Command } from "commander";
import { accountCommand } from "./commands/account.js";
import { chatCommand } from "./commands/chat.js";
import { daemonCommand } from "./commands/daemon.js";
import {
  doctorCommand,
  findTabCommand,
  inspectCommand,
  modelCommand,
  statusCommand,
  tabsCommand,
} from "./commands/diagnostics.js";
import { readCommand, sendCommand } from "./commands/message.js";
import { setJsonMode, setQuietBanner } from "./output.js";
import { configureLogger } from "../core/logger.js";
import { ensureHome, paths } from "../config/paths.js";

export interface GlobalOpts {
  account?: string;
  tab?: string;
  conv?: string;
  target?: string;
  json?: boolean;
  quiet?: boolean;
}

export function buildProgram(): Command {
  const program = new Command();

  program
    .name("chatctl")
    .description(
      "Drive an already logged-in ChatGPT browser session from the terminal.\n" +
        "Every command names the account, chat and tab it used, and refuses to act when the target is ambiguous.",
    )
    .version("0.1.0")
    .option("-a, --account <alias>", "account to use (default: the one set by `account use`)")
    .option("-t, --tab <alias>", "chat alias to target")
    .option("--conv <id>", "conversation id to target")
    .option("--target <id>", "CDP target id to target")
    .option("--json", "emit machine-readable JSON on stdout")
    .option("-q, --quiet", "suppress the target banner")
    .hook("preAction", () => {
      const opts = program.opts<GlobalOpts>();
      setJsonMode(Boolean(opts.json));
      // In JSON mode the banner would be the only thing on stderr a script
      // does not want; suppress it there by default.
      setQuietBanner(Boolean(opts.quiet || opts.json));
      ensureHome();
      configureLogger({ file: paths.logFile() });
    });

  const globals = () => program.opts<GlobalOpts>();

  program.addCommand(doctorCommand());
  program.addCommand(statusCommand());
  program.addCommand(accountCommand());
  program.addCommand(chatCommand(globals));
  program.addCommand(tabsCommand(globals));
  program.addCommand(findTabCommand(globals));
  program.addCommand(sendCommand(globals));
  program.addCommand(readCommand(globals));
  program.addCommand(inspectCommand(globals));
  program.addCommand(modelCommand(globals));
  program.addCommand(daemonCommand());

  program.addHelpText(
    "after",
    `
Examples:
  chatctl doctor                              check this machine
  chatctl account add work --email me@x.com   register an account
  chatctl account start work                  open its own browser window
  chatctl account login work                  sign in by hand, once
  chatctl chat list --account work            see every open chat
  chatctl chat alias projekt1 --index 2       name a chat
  chatctl send --account work --tab projekt1 "Hallo" --wait
  chatctl read --account work --tab projekt1
  chatctl inspect --tab projekt1              why is it refusing?

Exit codes:
  0 ok   2 config   3 browser   4 no target   5 ambiguous
  6 guard refused   7 login/bot-check   8 timeout   9 not implemented
`,
  );

  return program;
}
