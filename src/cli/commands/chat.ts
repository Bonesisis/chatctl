import { Command } from "commander";
import { listTabs } from "../../ops/listTabs.js";
import { openChat } from "../../ops/openChat.js";
import { listAliases, removeAlias, requireAlias, setAlias } from "../../chats/aliases.js";
import { resolveAccount, setActiveChat } from "../../accounts/session.js";
import { fail } from "../../core/errors.js";
import { color, emitJson, isJsonMode, note, out, table, truncate } from "../output.js";
import type { GlobalOpts } from "../program.js";

export function chatCommand(globals: () => GlobalOpts): Command {
  const cmd = new Command("chat").description("list, alias and select chats");

  cmd
    .command("list")
    .description("list every open ChatGPT chat of an account")
    .action(async () => {
      const g = globals();
      const account = resolveAccount(g.account);
      const { rows, blocked } = await listTabs(account);

      if (isJsonMode()) return emitJson({ ok: true, account: account.alias, chats: rows, blocked });

      if (!rows.length) {
        note(color.dim(`No ChatGPT chats open for account "${account.alias}".`));
      } else {
        out(
          table(rows, [
            { header: "#", get: (r) => String(r.index), align: "right" },
            { header: "ALIAS", get: (r) => r.alias ?? color.dim("-") },
            { header: "CONVERSATION", get: (r) => r.conversationId ?? color.dim("<unsaved>") },
            { header: "TARGET", get: (r) => r.targetId.slice(0, 12) },
            { header: "KIND", get: (r) => r.kind },
            { header: "TITLE", get: (r) => truncate(r.title, 38) },
            { header: "", get: (r) => (r.duplicate ? color.yellow("DUPLICATE") : "") },
          ]),
        );
      }

      const dupes = rows.filter((r) => r.duplicate);
      if (dupes.length) {
        note("");
        note(
          color.yellow(
            `${dupes.length} tabs show a conversation that is open more than once. ` +
              "Those cannot be addressed with --conv or an alias; use --target.",
          ),
        );
      }
      if (blocked.length) {
        note("");
        note(color.dim(`${blocked.length} other tab(s) are not ChatGPT chats and were excluded.`));
      }
    });

  cmd
    .command("alias")
    .argument("<name>", "the alias to bind")
    .option("--conv <id>", "conversation id to bind to (durable)")
    .option("--target <id>", "CDP target id to bind to (ephemeral; for unsaved new chats)")
    .option("--index <n>", "row number from `chat list`", (v) => Number.parseInt(v, 10))
    .option("--remove", "delete this alias")
    .description("give a chat a stable name")
    .action(async (name: string, o: { conv?: string; target?: string; index?: number; remove?: boolean }) => {
      const g = globals();
      const account = resolveAccount(g.account);

      if (o.remove) {
        const removed = removeAlias(account.alias, name);
        if (isJsonMode()) return emitJson({ ok: removed, account: account.alias, alias: name, removed });
        out(removed ? `Removed alias "${name}".` : `No alias "${name}" on account "${account.alias}".`);
        return;
      }

      // --conv and --target are also declared globally (they mean "which chat"),
      // and commander lets the program-level option shadow the subcommand's.
      // Reading both makes either position work instead of silently losing the
      // value: `chatctl chat alias x --conv Y` and `chatctl --conv Y chat alias x`.
      let conv = o.conv ?? g.conv ?? null;
      let target = o.target ?? g.target ?? null;

      if (o.index !== undefined) {
        const { rows } = await listTabs(account);
        const row = rows.find((r) => r.index === o.index);
        if (!row) {
          fail("E_NO_TARGET", `There is no chat #${o.index} for account "${account.alias}".`, {
            hint: "Run `chatctl chat list` to see current row numbers.",
          });
        }
        // Prefer the durable id whenever the chat has one.
        conv = row.conversationId;
        target = row.conversationId ? null : row.targetId;
      }

      if (!conv && !target) {
        fail("E_USAGE", "Specify what to bind: --conv <id>, --target <id> or --index <n>.");
      }

      setAlias(account.alias, name, conv ? { kind: "conversation", conversationId: conv } : { kind: "target", targetId: target as string });

      if (isJsonMode()) {
        return emitJson({ ok: true, account: account.alias, alias: name, conversationId: conv, targetId: target });
      }
      out(`Alias ${color.bold(name)} -> ${conv ? `conversation ${conv}` : `target ${target}`}`);
      if (!conv) {
        note(
          color.yellow(
            "This chat has not been saved yet, so the alias is bound to a tab id and will break when the tab is reopened.",
          ),
        );
        note(color.dim("Send one message, then re-bind the alias to the conversation id."));
      }
    });

  cmd
    .command("aliases")
    .description("show all chat aliases of an account")
    .action(() => {
      const g = globals();
      const account = resolveAccount(g.account);
      const aliases = Object.entries(listAliases(account.alias)).map(([name, b]) => ({
        name,
        kind: b.kind,
        value: b.kind === "conversation" ? b.conversationId : b.targetId,
      }));
      if (isJsonMode()) return emitJson({ ok: true, account: account.alias, aliases });
      if (!aliases.length) {
        note(color.dim(`Account "${account.alias}" has no chat aliases.`));
        return;
      }
      out(
        table(aliases, [
          { header: "ALIAS", get: (r) => r.name },
          { header: "BOUND TO", get: (r) => r.kind },
          { header: "VALUE", get: (r) => r.value },
        ]),
      );
    });

  cmd
    .command("use")
    .argument("<alias>")
    .description("make this chat the default for later commands on this account")
    .action((chatAlias: string) => {
      const g = globals();
      const account = resolveAccount(g.account);
      requireAlias(account.alias, chatAlias); // fail fast on a typo
      setActiveChat(account.alias, chatAlias);
      if (isJsonMode()) return emitJson({ ok: true, account: account.alias, activeChat: chatAlias });
      out(`Active chat for ${color.bold(account.alias)} is now ${color.bold(chatAlias)}`);
    });

  cmd
    .command("open")
    .option("--conv <id>", "conversation to open")
    .option("--url <url>", "explicit URL (must pass the allowlist)")
    .option("--focus", "bring the tab to the front of its window")
    .option("--alias <name>", "bind this chat alias to the conversation once it is open")
    .description("open a chat, reusing a tab that already shows it")
    .action(async (o: { conv?: string; url?: string; focus?: boolean; alias?: string }) => {
      const g = globals();
      const account = resolveAccount(g.account);
      // --conv is declared globally too, and the global one shadows this;
      // read both so either position works.
      const conv = o.conv ?? g.conv ?? undefined;

      const result = await openChat({
        account,
        ...(conv ? { conversationId: conv } : {}),
        ...(o.url ? { url: o.url } : {}),
        ...(o.focus ? { focus: true } : {}),
      });

      if (o.alias) {
        if (result.conversationId) {
          setAlias(account.alias, o.alias, { kind: "conversation", conversationId: result.conversationId });
        } else if (result.chat) {
          // A fresh chat has no durable id yet, so the alias can only be
          // pinned to the tab until the first message is sent.
          setAlias(account.alias, o.alias, { kind: "target", targetId: result.chat.targetId });
        }
      }

      if (isJsonMode()) {
        return emitJson({
          ok: true,
          account: account.alias,
          reused: result.reused,
          url: result.url,
          conversationId: result.conversationId,
          targetId: result.chat?.targetId ?? null,
          alias: o.alias ?? result.chat?.alias ?? null,
        });
      }

      out(
        result.reused
          ? `${color.green("Reusing")} the tab that already shows this chat.`
          : `${color.green("Opened")} a new tab.`,
      );
      out(`  url=${result.url}`);
      if (result.chat) out(`  target=${result.chat.targetId.slice(0, 12)}  conv=${result.conversationId ?? "<unsaved>"}`);
      if (o.alias) {
        out(`  alias=${color.bold(o.alias)}`);
        if (!result.conversationId) {
          note(color.yellow("This chat has no conversation id yet, so the alias is pinned to the tab and will break when it is reopened."));
        }
      }
    });

  return cmd;
}
