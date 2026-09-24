# Setup

## Prerequisites

- Node 22+ (Node 20 is end-of-life)
- A Chromium-based browser (Google Chrome recommended)
- `lsof` and `ps` (standard on macOS and Linux)

Check everything at once:

```bash
chatctl doctor
```

If no browser is found, the cheapest fix installs Chrome for Testing, which
`chatctl` detects automatically:

```bash
npx playwright install chromium
```

## Install

```bash
git clone https://github.com/<you>/chatctl.git
cd chatctl
npm ci
npm run build
npm link
chatctl doctor
```

`npm link` puts `chatctl` on your PATH. To install a pinned build elsewhere
instead:

```bash
npm pack                              # produces chatctl-<version>.tgz
npm install -g ./chatctl-<version>.tgz
```

## First account

```bash
chatctl account add work --email you@example.com
```

This registers:

| | |
|---|---|
| profile | `~/.chatctl/profiles/work` (its own Chrome `user-data-dir`) |
| port | the next free one, starting at 9222 |
| identity | `strict` — because you supplied an email |

Then:

```bash
chatctl account start work    # a normal Chrome window opens
chatctl account login work    # sign in there, by hand
chatctl status                # should report: signed in as you@example.com
```

**You sign in yourself.** `chatctl` never types credentials — see
[SECURITY.md](SECURITY.md).

### Why a separate window rather than your everyday Chrome

Since Chrome 136, `--remote-debugging-port` is **ignored when Chrome runs on its
default profile**. This was introduced deliberately to stop malware from
attaching to a logged-in browser and stealing cookies. Remote debugging is only
enabled with a dedicated `--user-data-dir`.

So attaching to your normal Chrome is not possible, by design, and no tool can
change that without weakening a protection you want. `chatctl` uses the
supported route — a dedicated profile per account — which also happens to be
exactly what multi-account isolation needs.

The cost is one manual login per account profile. The session then persists in
that profile directory across restarts.

## More accounts

```bash
chatctl account add privat --email me@personal.example
chatctl account start privat
chatctl account login privat
```

Each account gets its own port, profile and Chrome process. Budget roughly
400–800 MB of memory per running account.

## Daily use

```bash
chatctl account use work                  # default account
chatctl chat list                         # what is open
chatctl chat alias projekt1 --index 2     # name chat #2
chatctl chat use projekt1                 # default chat

chatctl send "Hallo" --wait
chatctl read
```

With defaults set, `--account` and `--tab` become optional. Passing them
explicitly is still the safer habit in scripts.

## A second machine

Profiles are **not portable**: Chrome ties profile encryption to the Keychain,
so a copied profile directory will not carry a session to another Mac. Set the
machine up fresh:

```bash
git clone https://github.com/<you>/chatctl.git
cd chatctl
npm ci && npm run build && npm link
npx playwright install chromium     # only if no Chrome is installed
chatctl doctor                      # must be green

chatctl account add work --email you@example.com
chatctl account start work
chatctl account login work          # sign in once on this machine too
```

`chatctl doctor` is the portability test. It names precisely what is missing.

### If `chatctl` is not on the PATH over SSH

This one is easy to get wrong. `ssh host <command>` runs a **non-interactive,
non-login** shell, which reads neither `~/.zprofile` nor `~/.zshrc`. On macOS it
typically gets only:

```
/usr/bin:/bin:/usr/sbin:/sbin
```

That is missing Homebrew — so even `node` is absent, not just `chatctl`.

For zsh the right file is **`~/.zshenv`**, which zsh sources for *every*
invocation. Check where npm put its global bin first:

```bash
ssh my-mac 'npm prefix -g'          # e.g. /Users/you/.npm-global
```

Then create `~/.zshenv` on that machine:

```sh
# Sourced by zsh for EVERY invocation, including `ssh host <command>`.
for d in /opt/homebrew/bin "$HOME/.npm-global/bin"; do
  case ":$PATH:" in
    *":$d:"*) ;;
    *) [ -d "$d" ] && PATH="$d:$PATH" ;;
  esac
done
export PATH
```

The `case` guard matters: `.zshenv` also runs for nested shells, and without it
the PATH grows a duplicate entry every level down.

Verify:

```bash
ssh my-mac 'command -v node && command -v chatctl'
ssh my-mac chatctl status
```

If the remote login shell is bash, the equivalent file is `~/.bashrc` — bash
reads it for non-interactive SSH commands, unlike `~/.bash_profile`.

## Using it over SSH

There is nothing to configure. The CLI runs where the browser runs; SSH handles
transport and authentication:

```bash
ssh my-mac chatctl chat list --account work
ssh my-mac chatctl send --account work --tab projekt1 "Hallo" --wait
```

The browser must be running and its window is on that machine's display. A
browser started by `chatctl account start` survives your SSH session ending.

## Configuration files

Everything lives in `~/.chatctl` (mode `0700`):

| File | Purpose |
|---|---|
| `accounts.json` | accounts: alias, profile, port, expected email |
| `aliases.json` | chat aliases per account |
| `state.json` | active account, active chat per account |
| `config.json` | global settings and feature flags |
| `allowlist.json` | *optional* — replaces the packaged allowlist entirely |
| `selectors.json` | *optional* — replaces the packaged selectors entirely |
| `profiles/<alias>/` | Chrome profile directories (contain cookies) |
| `run/` | locks |
| `logs/chatctl.log` | NDJSON log |

`config.json` defaults:

```json
{
  "version": 1,
  "features": { "modelSwitch": false, "daemon": false },
  "defaults": {
    "identityMode": "warn",
    "readTimeoutMs": 180000,
    "extraBrowserArgs": []
  }
}
```

## Environment variables

| Variable | Effect |
|---|---|
| `CHATCTL_HOME` | use a different state directory (useful for testing) |
| `CHATCTL_BROWSER` | force a browser binary or `.app` bundle |
| `CHATCTL_LOG_LEVEL` | `debug` / `info` / `warn` / `error` |
| `CHATCTL_LOG_STDERR=1` | mirror the log to stderr |
| `CHATCTL_DEBUG=1` | print stack traces on unexpected failures |

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| `E_BROWSER_NOT_FOUND` | No Chromium installed. `npx playwright install chromium`, or set `CHATCTL_BROWSER`. |
| `E_BROWSER_NOT_RUNNING` | `chatctl account start <alias>` |
| `E_PROFILE_NOT_OWNED` | Another browser holds the port. Give the account a different port with `chatctl account set <alias> --port <n>`, or stop the other browser. |
| `E_NOT_LOGGED_IN` (exit 7) | `chatctl account login <alias>` and sign in. |
| `E_BOT_CHECK` (exit 7) | Solve the challenge in the window yourself, then retry. |
| `E_DUPLICATE_CONVERSATION` | The same chat is open in two tabs. Close one, or use `--target`. |
| `E_NO_ACTIVE_CHAT` | Nothing selected. Pass `--tab`/`--conv`/`--target`, or `chatctl chat use <alias>`. |
| `E_IDENTITY_MISMATCH` | That profile is signed into a different account than configured. |
| Selector chains report `fallback` | The ChatGPT UI changed. See [SELECTORS.md](SELECTORS.md). |

When in doubt:

```bash
chatctl inspect --account work --tab projekt1
```

It reports all nine guards and every selector chain individually.
