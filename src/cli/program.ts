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
import { splitCommand } from "./commands/split.js";
import { setBannerTarget, setJsonMode, type BannerTarget } from "./output.js";
import { configureLogger } from "../core/logger.js";
import { ensureHome, paths } from "../config/paths.js";

export interface GlobalOpts {
  account?: string;
  tab?: string;
  conv?: string;
  target?: string;
  json?: boolean;
  quiet?: boolean;
  banner?: BannerTarget;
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
    .option(
      "--banner <where>",
      "where the target banner goes: stderr (default), stdout or off. Use stdout over SSH, which reorders the two streams.",
      "stderr",
    )
    .hook("preAction", () => {
      const opts = program.opts<GlobalOpts>();
      setJsonMode(Boolean(opts.json));
      // In JSON mode the banner is noise for the script consuming the output,
      // so it is off there regardless of --banner.
      const requested: BannerTarget = opts.json || opts.quiet ? "off" : (opts.banner ?? "stderr");
      if (!["stderr", "stdout", "off"].includes(requested)) {
        throw new Error(`--banner must be stderr, stdout or off (got "${requested}")`);
      }
      setBannerTarget(requested);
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
  program.addCommand(splitCommand());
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

  chatctl split --account-a W1 --tab-a chat1 --question-a "..." \
                --account-b W2 --tab-b chat2 --question-b "..."
                                              two chats in parallel, both answers

Over SSH, stdout and stderr arrive on separate channels and can appear out of
order. Add --banner stdout to keep the banner above the answer:
  ssh my-mac chatctl read --tab projekt1 --banner stdout

Exit codes:
  0 ok   2 config   3 browser   4 no target   5 ambiguous
  6 guard refused   7 login/bot-check   8 timeout   9 not implemented
`,
  );

  return program;
}
