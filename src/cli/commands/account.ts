import { Command } from "commander";
import { launchBrowser, stopBrowser } from "../../browser/launcher.js";
import { locateBrowser } from "../../browser/locate.js";
import { loadSettings } from "../../config/load.js";
import { contractTilde } from "../../config/paths.js";
import { inspectProfile } from "../../accounts/profile.js";
import {
  addAccount,
  listAccounts,
  removeAccount,
  renameAccount,
  requireAccount,
  updateAccount,
} from "../../accounts/registry.js";
import { activeAccountAlias, setActiveAccount } from "../../accounts/session.js";
import { color, emitJson, isJsonMode, note, out, statusGlyph, table } from "../output.js";
import type { IdentityMode } from "../../config/schema.js";

export function accountCommand(): Command {
  const cmd = new Command("account").description("manage ChatGPT accounts and their browser profiles");

  cmd
    .command("list")
    .description("list configured accounts")
    .action(() => {
      const accounts = listAccounts();
      const active = activeAccountAlias();
      const rows = accounts.map((a) => {
        const p = inspectProfile(a);
        return {
          active: a.alias === active ? "*" : "",
          alias: a.alias,
          port: String(a.debugPort),
          profile: p.state,
          running: p.running ? "yes" : "no",
          email: a.expectedEmail ?? "-",
          mode: a.identityMode,
          dir: contractTilde(a.profileDir),
        };
      });
      if (isJsonMode()) return emitJson({ ok: true, activeAccount: active, accounts: rows });
      if (!rows.length) {
        note(color.dim("No accounts yet. Create one with:  chatctl account add <alias>"));
        return;
      }
      out(
        table(rows, [
          { header: "", get: (r) => r.active },
          { header: "ALIAS", get: (r) => r.alias },
          { header: "PORT", get: (r) => r.port },
          { header: "PROFILE", get: (r) => r.profile },
          { header: "RUNNING", get: (r) => r.running },
          { header: "EXPECTED EMAIL", get: (r) => r.email },
          { header: "IDENTITY", get: (r) => r.mode },
        ]),
      );
      // PROFILE describes the directory on disk, not the session inside it.
      // Saying so once beats repeating it on every row.
      note("");
      note(color.dim("PROFILE is what is on disk. For login state run:  chatctl status"));
    });

  cmd
    .command("add")
    .argument("<alias>", "short name, e.g. work or privat")
    .option("--email <email>", "the ChatGPT account this profile must be signed into")
    .option("--port <port>", "DevTools port (defaults to the next free one)", (v) => Number.parseInt(v, 10))
    .option("--browser <path>", "explicit browser binary or .app bundle")
    .option("--identity <mode>", "strict | warn | off")
    .option("--note <text>", "free-form note shown in listings")
    .description("register a new account with its own browser profile")
    .action((alias: string, o: { email?: string; port?: number; browser?: string; identity?: string; note?: string }) => {
      const account = addAccount({
        alias,
        email: o.email,
        port: o.port,
        browserPath: o.browser,
        identityMode: o.identity as IdentityMode | undefined,
        note: o.note,
      });
      if (isJsonMode()) return emitJson({ ok: true, account });
      out(`Created account ${color.bold(account.alias)}`);
      out(`  profile: ${contractTilde(account.profileDir)}`);
      out(`  port:    ${account.debugPort}`);
      out(`  identity: ${account.identityMode}${account.expectedEmail ? ` (${account.expectedEmail})` : ""}`);
      note("");
      note(color.dim(`Next:  chatctl account start ${alias}   then   chatctl account login ${alias}`));
    });

  cmd
    .command("set")
    .argument("<alias>")
    .option("--email <email>")
    .option("--port <port>", "", (v) => Number.parseInt(v, 10))
    .option("--browser <path>")
    .option("--identity <mode>", "strict | warn | off")
    .option("--note <text>")
    .description("change settings of an existing account")
    .action((alias: string, o: { email?: string; port?: number; browser?: string; identity?: string; note?: string }) => {
      const account = updateAccount(alias, {
        email: o.email,
        port: o.port,
        browserPath: o.browser,
        identityMode: o.identity as IdentityMode | undefined,
        note: o.note,
      });
      if (isJsonMode()) return emitJson({ ok: true, account });
      out(`Updated account ${color.bold(account.alias)}`);
    });

  cmd
    .command("rename")
    .argument("<old>")
    .argument("<new>")
    .description("rename an account, moving its profile and chat aliases with it")
    .action((from: string, to: string) => {
      const r = renameAccount(from, to);
      if (isJsonMode()) return emitJson({ ok: true, ...r });
      out(`Renamed ${color.bold(r.from)} to ${color.bold(r.to)}`);
      out(`  profile: ${contractTilde(r.oldProfileDir)} -> ${contractTilde(r.newProfileDir)}`);
      if (r.chatAliasesMoved) out(`  chat aliases moved: ${r.chatAliasesMoved}`);
      if (r.wasActive) out(`  still the active account`);
      note("");
      note(color.dim(`Start it again with:  chatctl account start ${r.to}`));
    });

  cmd
    .command("remove")
    .argument("<alias>")
    .description("unregister an account (its profile directory is kept)")
    .action((alias: string) => {
      const { profileDir } = removeAccount(alias);
      if (isJsonMode()) return emitJson({ ok: true, removed: alias, profileDir });
      out(`Removed account ${alias} from the registry.`);
      // Deleting a live logged-in session is not something a command should do
      // as a side effect, so say where it is and leave it to the user.
      note(color.dim(`Its profile is still on disk: ${contractTilde(profileDir)}`));
      note(color.dim("Delete it yourself if you want the session gone."));
    });

  cmd
    .command("use")
    .argument("<alias>")
    .description("make this the default account for later commands")
    .action((alias: string) => {
      const account = setActiveAccount(alias);
      if (isJsonMode()) return emitJson({ ok: true, activeAccount: account.alias });
      out(`Active account is now ${color.bold(account.alias)}`);
    });

  cmd
    .command("start")
    .argument("<alias>")
    .option("--url <url>", "page to open (must be an allowed ChatGPT URL)")
    .description("start this account's browser with its own profile and DevTools port")
    .action(async (alias: string, o: { url?: string }) => {
      const account = requireAccount(alias);
      const browser = locateBrowser(account.browserPath ?? undefined);
      const settings = loadSettings();
      const result = await launchBrowser({
        browser,
        profileDir: account.profileDir,
        debugPort: account.debugPort,
        extraArgs: settings.defaults.extraBrowserArgs,
        startUrl: o.url,
      });
      if (isJsonMode()) {
        return emitJson({
          ok: true,
          account: account.alias,
          reused: result.reused,
          pid: result.pid,
          browser: result.version.Browser,
          port: account.debugPort,
        });
      }
      out(
        `${result.reused ? "Reusing running" : "Started"} browser for ${color.bold(account.alias)}: ` +
          `${result.version.Browser} (pid ${result.pid ?? "?"}) on port ${account.debugPort}`,
      );
      const p = inspectProfile(account);
      if (p.state !== "initialized") {
        note("");
        note(color.yellow(`This profile is brand new. Log in once:  chatctl account login ${alias}`));
      }
    });

  cmd
    .command("stop")
    .argument("<alias>")
    .description("stop this account's browser")
    .action((alias: string) => {
      const account = requireAccount(alias);
      const r = stopBrowser(account.profileDir, account.debugPort);
      if (isJsonMode()) return emitJson({ ok: true, account: account.alias, ...r });
      out(r.stopped ? `Stopped browser for ${account.alias} (pid ${r.pid}).` : `No browser running for ${account.alias}.`);
    });

  cmd
    .command("login")
    .argument("<alias>")
    .description("open ChatGPT in this account's window so you can sign in by hand")
    .action(async (alias: string) => {
      const account = requireAccount(alias);
      const browser = locateBrowser(account.browserPath ?? undefined);
      const result = await launchBrowser({
        browser,
        profileDir: account.profileDir,
        debugPort: account.debugPort,
        startUrl: "https://chatgpt.com/",
      });
      if (isJsonMode()) return emitJson({ ok: true, account: account.alias, pid: result.pid, action: "manual-login" });
      out(`Opened ChatGPT in the ${color.bold(alias)} window (pid ${result.pid ?? "?"}).`);
      note("");
      // chatctl never types credentials. Logging in is the one step that stays
      // entirely with the user -- see docs/SECURITY.md.
      note("Sign in there yourself. chatctl never enters credentials.");
      note(color.dim(`When you are done:  chatctl status`));
    });

  cmd
    .command("doctor-profile")
    .argument("<alias>")
    .description("show the state of one account's profile directory")
    .action((alias: string) => {
      const account = requireAccount(alias);
      const p = inspectProfile(account);
      if (isJsonMode()) return emitJson({ ok: true, account: account.alias, profile: p });
      out(
        table(
          [
            { k: "profile dir", v: contractTilde(p.dir), s: p.state === "missing" ? "fail" : "ok" },
            { k: "state", v: p.state, s: p.state === "initialized" ? "ok" : "warn" },
            { k: "has session data", v: p.hasCookies ? "yes" : "no", s: p.hasCookies ? "ok" : "warn" },
            { k: "browser running", v: p.running ? `yes (pid ${p.pid})` : "no", s: p.running ? "ok" : "warn" },
            { k: "port hijacked", v: p.portHijacked ? "YES" : "no", s: p.portHijacked ? "fail" : "ok" },
          ],
          [
            { header: "", get: (r) => statusGlyph(r.s) },
            { header: "CHECK", get: (r) => r.k },
            { header: "VALUE", get: (r) => r.v },
          ],
        ),
      );
    });

  return cmd;
}
