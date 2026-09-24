import { Command } from "commander";
import { doctor } from "../../ops/doctor.js";
import { status } from "../../ops/status.js";
import { inspect } from "../../ops/inspect.js";
import { listTabs } from "../../ops/listTabs.js";
import { withConnection } from "../../browser/connect.js";
import { inventory } from "../../browser/targets.js";
import { discoverChats } from "../../chats/discover.js";
import { readCurrentModel, setModel } from "../../chats/modelswitch.js";
import { preflight } from "../../guard/preflight.js";
import { resolveAccount } from "../../accounts/session.js";
import { listAccounts } from "../../accounts/registry.js";
import { contractTilde } from "../../config/paths.js";
import { banner, color, emitJson, guardTable, isJsonMode, note, out, statusGlyph, table, truncate } from "../output.js";
import { selectorFrom } from "./message.js";
import type { GlobalOpts } from "../program.js";

export function doctorCommand(): Command {
  return new Command("doctor").description("check that this machine can run chatctl").action(() => {
    const rows = doctor();
    if (isJsonMode()) return emitJson({ ok: !rows.some((r) => r.status === "fail"), checks: rows });
    out(
      table(rows, [
        { header: "", get: (r) => statusGlyph(r.status) },
        { header: "CHECK", get: (r) => r.name },
        { header: "DETAIL", get: (r) => r.detail },
      ]),
    );
    const failed = rows.filter((r) => r.status === "fail");
    if (failed.length) {
      note("");
      note(color.red(`${failed.length} check(s) failed.`));
      process.exitCode = 3;
    }
  });
}

export function statusCommand(): Command {
  return new Command("status").description("show every account: browser, login and open chats").action(async () => {
    const rows = await status();
    if (isJsonMode()) return emitJson({ ok: true, accounts: rows });
    if (!rows.length) {
      note(color.dim("No accounts configured. Start with:  chatctl account add <alias>"));
      return;
    }
    out(
      table(rows, [
        { header: "", get: (r) => (r.active ? "*" : "") },
        { header: "ACCOUNT", get: (r) => r.alias },
        { header: "PORT", get: (r) => String(r.debugPort) },
        { header: "BROWSER", get: (r) => (r.running ? (r.browser ?? "running") : color.dim("stopped")) },
        { header: "SIGNED IN AS", get: (r) => r.email ?? (r.loggedIn === false ? color.red("not logged in") : color.dim("?")) },
        { header: "CHATS", get: (r) => (r.chatCount === null ? color.dim("-") : String(r.chatCount)) },
        { header: "ACTIVE CHAT", get: (r) => r.activeChat ?? color.dim("-") },
        { header: "PROBLEM", get: (r) => (r.problem ? color.yellow(truncate(r.problem, 44)) : "") },
      ]),
    );
    for (const r of rows.filter((x) => x.identityOk === false && x.expectedEmail)) {
      note("");
      note(color.red(`Account "${r.alias}" is signed in as ${r.email}, but expects ${r.expectedEmail}.`));
    }
  });
}

export function tabsCommand(globals: () => GlobalOpts): Command {
  const cmd = new Command("tabs").description("inspect raw browser tabs");
  cmd
    .command("list", { isDefault: true })
    .option("--all", "include tabs that are not ChatGPT chats")
    .description("list tabs of an account's browser")
    .action(async (o: { all?: boolean }) => {
      const g = globals();
      const account = resolveAccount(g.account);

      if (!o.all) {
        const { rows, blocked } = await listTabs(account);
        if (isJsonMode()) return emitJson({ ok: true, account: account.alias, chats: rows, blockedCount: blocked.length });
        out(
          table(rows, [
            { header: "#", get: (r) => String(r.index), align: "right" },
            { header: "TARGET", get: (r) => r.targetId.slice(0, 12) },
            { header: "CONVERSATION", get: (r) => r.conversationId ?? color.dim("<unsaved>") },
            { header: "TITLE", get: (r) => truncate(r.title, 40) },
          ]),
        );
        if (blocked.length) note(color.dim(`\n${blocked.length} non-ChatGPT tab(s) hidden. Use --all to see them.`));
        return;
      }

      await withConnection(account.debugPort, async (conn) => {
        const all = await inventory(conn);
        const { chats } = await discoverChats(conn, account.alias);
        const allowed = new Set(chats.map((c) => c.targetId));
        const rows = all.map((t) => ({
          targetId: t.targetId,
          url: t.url,
          title: t.title,
          allowed: allowed.has(t.targetId),
        }));
        if (isJsonMode()) return emitJson({ ok: true, account: account.alias, tabs: rows });
        out(
          table(rows, [
            // Non-ChatGPT tabs are shown but explicitly marked, so it is
            // obvious they exist and equally obvious they cannot be driven.
            { header: "", get: (r) => (r.allowed ? color.green("chat") : color.red("BLOCKED")) },
            { header: "TARGET", get: (r) => r.targetId.slice(0, 12) },
            { header: "TITLE", get: (r) => truncate(r.title, 32) },
            { header: "URL", get: (r) => truncate(r.url, 60) },
          ]),
        );
      });
    });
  return cmd;
}

export function findTabCommand(globals: () => GlobalOpts): Command {
  return new Command("find-tab")
    .option("--url <substring>", "match on URL")
    .option("--title <substring>", "match on title")
    .option("--conv <id>", "match on conversation id")
    .description("search an account's tabs (diagnostic; never acts on them)")
    .action(async (o: { url?: string; title?: string; conv?: string }) => {
      const g = globals();
      const account = resolveAccount(g.account);
      // --conv is also a global option, which shadows this one; read both.
      const wantConv = o.conv ?? g.conv ?? null;
      await withConnection(account.debugPort, async (conn) => {
        const all = await inventory(conn);
        const { chats } = await discoverChats(conn, account.alias);
        const byTarget = new Map(chats.map((c) => [c.targetId, c]));

        const hits = all.filter((t) => {
          if (o.url && !t.url.toLowerCase().includes(o.url.toLowerCase())) return false;
          if (o.title && !t.title.toLowerCase().includes(o.title.toLowerCase())) return false;
          if (wantConv && byTarget.get(t.targetId)?.conversationId !== wantConv.toLowerCase()) return false;
          return true;
        });

        const rows = hits.map((t) => {
          const chat = byTarget.get(t.targetId);
          return {
            targetId: t.targetId,
            url: t.url,
            title: t.title,
            usable: Boolean(chat),
            conversationId: chat?.conversationId ?? null,
            alias: chat?.alias ?? null,
          };
        });

        if (isJsonMode()) return emitJson({ ok: true, account: account.alias, matches: rows });
        if (!rows.length) {
          note(color.dim("No tab matched."));
          return;
        }
        out(
          table(rows, [
            { header: "", get: (r) => (r.usable ? color.green("chat") : color.red("BLOCKED")) },
            { header: "ALIAS", get: (r) => r.alias ?? color.dim("-") },
            { header: "TARGET", get: (r) => r.targetId.slice(0, 12) },
            { header: "CONVERSATION", get: (r) => r.conversationId ?? color.dim("-") },
            { header: "TITLE", get: (r) => truncate(r.title, 34) },
          ]),
        );
        if (rows.length > 1) {
          note("");
          note(color.yellow(`${rows.length} matches. chatctl will not act until exactly one target is selected.`));
        }
      });
    });
}

export function inspectCommand(globals: () => GlobalOpts): Command {
  return new Command("inspect")
    .description("run every guard against one chat and report each check")
    .action(async () => {
      const g = globals();
      const account = resolveAccount(g.account);
      const result = await inspect(account, selectorFrom(g));

      if (isJsonMode()) return emitJson({ ok: result.failures.length === 0, ...result });

      // This is a report, not piped data: keep it all on stdout so the
      // sections cannot interleave out of order with stderr.
      out(color.dim(`account=${account.alias}  profile=${contractTilde(account.profileDir)}  port=${account.debugPort}`));
      if (result.url) out(color.dim(`url=${result.url}`));
      out("");

      if (result.steps.length) {
        out(color.bold("Guard chain"));
        out(guardTable(result.steps));
        out("");
      }

      if (result.selectors.length) {
        out(color.bold("Selector chains"));
        out(
          table(result.selectors, [
            { header: "", get: (r) => statusGlyph(r.status) },
            { header: "CHAIN", get: (r) => r.chain },
            { header: "STATUS", get: (r) => r.status },
            { header: "MATCHES", get: (r) => String(r.matches), align: "right" },
            {
              header: "SELECTOR",
              get: (r) =>
                r.selector ??
                color.dim(r.status === "scoped" ? "(only valid inside a message)" : r.conditional ? "(not on page right now)" : "-"),
            },
          ]),
        );
        out("");
        if (!result.selectorsMeaningful) {
          // A login wall or bot check has no composer and no thread by
          // definition. Calling that "drift" would train the user to ignore
          // the one warning that matters.
          out(color.dim("Page is not a logged-in chat surface, so the chat selectors above are expected to miss."));
          out(color.dim("Fix the guard failure first, then re-run inspect to judge selector health."));
        } else {
          const broken = result.selectors.filter((s) => s.status === "missing");
          if (broken.length) {
            out(color.red(`${broken.length} chain(s) match nothing: ${broken.map((s) => s.chain).join(", ")}`));
            out(color.dim("These are not state-dependent, so this is real breakage."));
          }
          const drifted = result.selectors.filter((s) => s.status === "fallback");
          if (drifted.length) {
            // A fallback winning on a real chat page means the UI moved. Saying
            // so is what turns a future silent breakage into something actionable.
            out(color.yellow(`${drifted.length} chain(s) fell back to a secondary selector -- the ChatGPT UI has changed.`));
            out(color.dim("See docs/SELECTORS.md for how to update config/default.selectors.json."));
          } else if (!broken.length) {
            out(color.green("All selector chains matched their primary selector."));
          }
        }
      }

      if (result.failures.length) {
        out("");
        out(color.red("Failures:"));
        for (const f of result.failures) out(color.red(`  ${f.code}: ${f.message}`));
        process.exitCode = 6;
      }
    });
}

export function modelCommand(globals: () => GlobalOpts): Command {
  const cmd = new Command("model").description("inspect or change the model (changing is experimental)");

  cmd
    .command("show", { isDefault: true })
    .description("show the model currently selected in the target chat")
    .action(async () => {
      const g = globals();
      const account = resolveAccount(g.account);
      await withConnection(account.debugPort, async (conn) => {
        const pre = await preflight(conn, account, { selector: selectorFrom(g) });
        const model = await readCurrentModel(pre.chat.page);
        if (isJsonMode()) return emitJson({ ok: true, account: account.alias, model });
        banner(account, pre.pid, pre.chat, pre.resolution.trace.via);
        out(model ?? color.dim("(no model indicator found on this page)"));
      });
    });

  cmd
    .command("set")
    .argument("<model>")
    .description("select a model (NOT IMPLEMENTED -- see docs/ROADMAP.md)")
    .action(async (model: string) => {
      const g = globals();
      const account = resolveAccount(g.account);
      await withConnection(account.debugPort, async (conn) => {
        const pre = await preflight(conn, account, { selector: selectorFrom(g) });
        await setModel(pre.chat.page, model);
      });
    });

  return cmd;
}

export function accountsSummary(): string {
  return listAccounts().map((a) => a.alias).join(", ");
}
