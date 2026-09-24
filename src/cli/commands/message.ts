import { Command } from "commander";
import { send } from "../../ops/send.js";
import { read } from "../../ops/read.js";
import { resolveAccount } from "../../accounts/session.js";
import { setAlias } from "../../chats/aliases.js";
import { banner, color, emitJson, isJsonMode, note, out } from "../output.js";
import type { GlobalOpts } from "../program.js";
import type { TargetSelector } from "../../chats/resolve.js";

export function selectorFrom(g: GlobalOpts): TargetSelector {
  return {
    ...(g.target ? { target: g.target } : {}),
    ...(g.conv ? { conv: g.conv } : {}),
    ...(g.tab ? { tab: g.tab } : {}),
  };
}

export function sendCommand(globals: () => GlobalOpts): Command {
  return new Command("send")
    .argument("<message...>", "the message to send")
    .option("--wait", "wait for the answer and print it")
    .option("--timeout <ms>", "how long to wait for the answer", (v) => Number.parseInt(v, 10))
    .description("send a message to exactly one chat")
    .action(async (parts: string[], o: { wait?: boolean; timeout?: number }) => {
      const g = globals();
      const account = resolveAccount(g.account);
      const message = parts.join(" ");

      const result = await send({
        account,
        selector: selectorFrom(g),
        message,
        wait: o.wait,
        timeoutMs: o.timeout,
      });

      const pre = result.preflight;

      if (isJsonMode()) {
        return emitJson({
          ok: true,
          account: account.alias,
          chat: {
            alias: pre.chat.alias,
            conversationId: result.newConversationId ?? pre.chat.conversationId,
            targetId: pre.chat.targetId,
            url: pre.chat.url,
          },
          resolvedVia: pre.resolution.trace,
          userMessageId: result.userMessageId,
          answer: result.answer ? { messageId: result.answer.messageId, text: result.answer.text } : null,
          settled: result.settled,
        });
      }

      banner(account, pre.pid, pre.chat, pre.resolution.trace.via);
      out(color.green("Sent.") + color.dim(` (message id ${result.userMessageId ?? "unknown"})`));

      if (result.newConversationId) {
        note("");
        note(color.dim(`This chat now has a conversation id: ${result.newConversationId}`));
        if (pre.chat.alias) {
          // The alias was pinned to a volatile target id; move it to the
          // durable conversation id now that one exists.
          setAlias(account.alias, pre.chat.alias, { kind: "conversation", conversationId: result.newConversationId });
          note(color.dim(`Alias "${pre.chat.alias}" re-bound to it.`));
        } else {
          note(color.dim(`Bind an alias:  chatctl chat alias <name> --conv ${result.newConversationId}`));
        }
      }

      if (o.wait) {
        out("");
        if (result.answer) {
          out(result.answer.text);
          if (!result.settled) note(color.yellow("\n(timed out; the answer above may be incomplete)"));
        } else {
          note(color.yellow("No answer captured."));
        }
      }
    });
}

export function readCommand(globals: () => GlobalOpts): Command {
  return new Command("read")
    .option("--wait", "block until the answer is complete")
    .option("--timeout <ms>", "how long to wait", (v) => Number.parseInt(v, 10))
    .option("--raw-html", "also emit the raw HTML of the message")
    .description("read the latest answer from exactly one chat")
    .action(async (o: { wait?: boolean; timeout?: number; rawHtml?: boolean }) => {
      const g = globals();
      const account = resolveAccount(g.account);

      const result = await read({
        account,
        selector: selectorFrom(g),
        wait: o.wait,
        timeoutMs: o.timeout,
        includeHtml: o.rawHtml,
      });
      const pre = result.preflight;

      if (isJsonMode()) {
        return emitJson({
          ok: true,
          account: account.alias,
          chat: {
            alias: pre.chat.alias,
            conversationId: pre.chat.conversationId,
            targetId: pre.chat.targetId,
            url: pre.chat.url,
          },
          resolvedVia: pre.resolution.trace,
          message: result.message,
          streaming: result.streaming,
          settled: result.settled,
          html: result.html,
        });
      }

      banner(account, pre.pid, pre.chat, pre.resolution.trace.via);
      if (!result.message) {
        note(color.yellow("This chat has no assistant message yet."));
        return;
      }
      out(result.message.text);
      if (result.html) {
        out("");
        out(color.dim("--- raw html ---"));
        out(result.html);
      }
      // A partial answer that looks complete is the worst outcome here, so say so.
      if (result.streaming) note(color.yellow("\n(still streaming -- this answer is incomplete; use --wait)"));
    });
}
