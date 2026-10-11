# chatctl

Drive an **already logged-in ChatGPT browser session** from your terminal.

`chatctl` runs on the machine where the browser runs. It attaches to a real,
visible Chrome over the DevTools protocol, finds exactly the chat you named, and
acts on that one — or refuses and tells you why.

The design goal is not "control a browser tab". It is the opposite:

> **Never act on the wrong account, the wrong chat, or the wrong page — even if
> that means doing nothing.**

Every command passes a nine-step guard chain before it touches anything, and
prints which account, profile, chat and tab it used.

```console
$ chatctl send --account work --tab projekt1 "Summarise the last message" --wait
▸ account=work  profile=~/.chatctl/profiles/work  port=9222  pid=41233
▸ chat=projekt1  conv=8f1c…a2  target=A7F3B21C9E04  via=alias
▸ url=https://chatgpt.com/c/8f1c…a2
Sent. (message id abc-123)

Here is the summary you asked for…
```

```console
$ chatctl send --account work "Hallo"
E_NO_ACTIVE_CHAT: No chat selected for account "work".
  target=A7F3B21C9E04  conv=8f1c…a2  Projekt 1
  target=B2E9C7714DA8  conv=3b7d…91  Projekt 2

Choose one explicitly:  --tab <alias>  |  --conv <conversation-id>  |  --target <target-id>
Or set a default:  chatctl chat use <alias>
```

It refuses rather than guessing. That is the whole point.

---

## Contents

- [What it does](#what-it-does)
- [Requirements](#requirements)
- [Setup](#setup)
- [Usage](#usage)
- [CLI reference](#cli-reference)
- [The account model](#the-account-model)
- [The chat and tab model](#the-chat-and-tab-model)
- [How targeting is validated](#how-targeting-is-validated)
- [Security boundaries](#security-boundaries)
- [Known risks and fragile parts](#known-risks-and-fragile-parts)
- [Project status](#project-status)

---

## What it does

- **Multiple accounts**, each in its own Chrome profile and its own browser
  process. Sessions cannot mix: the separation is a process and filesystem
  boundary, not a convention.
- **Multiple open chats**, each identified by CDP target id, conversation id,
  title and an optional alias you assign. Switch between them explicitly.
- **Send a message** to exactly one chat, with the content verified in the
  composer *before* submitting and verified in the thread *after*.
- **Read the answer**, with streaming detected so a partial response is never
  silently presented as a finished one.
- **Diagnose** with `chatctl inspect`, which reports all nine guards and every
  DOM selector individually.

What it deliberately does **not** do: log you in, bypass bot checks, disguise
the browser, or pick a target when the one you named is ambiguous.

---

## Requirements

| | |
|---|---|
| OS | macOS (tested on 14–27). Linux should work; the launcher falls back to a direct spawn. |
| Node | 22 or newer (Node 20 is end-of-life) |
| Browser | Google Chrome, Chromium, Chrome for Testing, Edge or Brave |
| Tools | `lsof` and `ps` — guard G2 depends on them |

`chatctl doctor` verifies all of this and names whatever is missing.

If you have no Chromium browser installed, the smallest path is:

```bash
npx playwright install chromium
```

That fetches *Chrome for Testing*, which `chatctl` finds automatically.

---

## Setup

```bash
git clone https://github.com/<you>/chatctl.git
cd chatctl
npm ci
npm run build
npm link          # puts `chatctl` on your PATH
chatctl doctor
```

Then create an account and sign in once:

```bash
chatctl account add work --email you@example.com
chatctl account start work      # opens a normal Chrome window, its own profile
chatctl account login work      # you sign in yourself, by hand
chatctl status                  # should show: signed in as you@example.com
```

`chatctl` never types credentials. Signing in is always yours to do.

> **Why a separate browser window?**
> Since Chrome 136, `--remote-debugging-port` is ignored when Chrome runs on its
> **default profile** — a deliberate anti–cookie-theft measure. Remote debugging
> only works with a dedicated `--user-data-dir`, which is exactly what `chatctl`
> gives each account. The cost is one manual login per account profile. After
> that the session persists in that profile directory.

Full setup, including a second machine, is in [docs/SETUP.md](docs/SETUP.md).

---

## Usage

```bash
# Where am I?
chatctl status
chatctl account list

# What is open?
chatctl chat list --account work

# Name a chat so you can address it later
chatctl chat alias projekt1 --index 2
chatctl chat aliases --account work

# Act on exactly one chat
chatctl send --account work --tab projekt1 "Hallo" --wait
chatctl read --account work --tab projekt1

# Set defaults to shorten the commands
chatctl account use work
chatctl chat use projekt1
chatctl send "Hallo"

# When something is refused
chatctl inspect --tab projekt1
```

Every command supports `--json` for scripting. JSON goes to **stdout**, the
target banner and all diagnostics go to **stderr**, so pipes stay clean:

```bash
chatctl read --tab projekt1 --json | jq -r '.message.text'
```

### Over SSH

There is no network protocol to configure. The CLI runs on the machine with the
browser; SSH provides transport and authentication:

```bash
ssh my-mac chatctl send --account work --tab projekt1 "Hallo" --wait
```

---

## CLI reference

| Command | Purpose |
|---|---|
| `chatctl doctor` | Check this machine can run chatctl |
| `chatctl status` | All accounts: browser, login state, open chats |
| `chatctl account list` | Configured accounts |
| `chatctl account add <alias>` | Register an account (`--email`, `--port`, `--browser`, `--identity`) |
| `chatctl account set <alias>` | Change an account's settings |
| `chatctl account remove <alias>` | Unregister (the profile directory is kept) |
| `chatctl account start\|stop <alias>` | Start/stop that account's browser |
| `chatctl account login <alias>` | Open ChatGPT so you can sign in by hand |
| `chatctl account use <alias>` | Set the default account |
| `chatctl chat list` | Open chats, with conversation and target ids |
| `chatctl chat alias <name>` | Bind a name (`--conv`, `--target`, `--index`, `--remove`) |
| `chatctl chat aliases` | Show this account's chat aliases |
| `chatctl chat use <alias>` | Set the default chat |
| `chatctl chat open` | Open a chat, **reusing a tab that already shows it** (`--conv`, `--url`, `--alias`, `--focus`) |
| `chatctl tabs list [--all]` | Raw tabs; `--all` also shows blocked ones |
| `chatctl find-tab` | Search tabs (`--url`, `--title`, `--conv`); never acts |
| `chatctl send <message>` | Send to exactly one chat (`--wait`, `--timeout`) |
| `chatctl read` | Read the latest answer (`--wait`, `--timeout`, `--raw-html`) |
| `chatctl split` | Two independent questions to two chats in parallel, optionally merged by a third (`--synth-account`, `--json-out`) |
| `chatctl inspect` | Full guard + selector report |
| `chatctl model show` | Currently selected model (read-only) |
| `chatctl model set` | Not implemented — see [ROADMAP](docs/ROADMAP.md) |
| `chatctl daemon …` | Not implemented — see [ROADMAP](docs/ROADMAP.md) |

Global flags: `--account/-a`, `--tab/-t`, `--conv`, `--target`, `--json`,
`--quiet/-q`, `--banner <stderr|stdout|off>`.

> **Over SSH, add `--banner stdout`.** SSH carries stdout and stderr on separate
> channels and delivers them in whatever order they arrive, so the banner can
> otherwise appear *after* the answer it describes.

### Exit codes

| Code | Meaning |
|---|---|
| 0 | success |
| 2 | configuration problem |
| 3 | browser or DevTools endpoint unreachable |
| 4 | no matching target |
| 5 | ambiguous target — several candidates |
| 6 | a guard refused the action |
| 7 | not logged in, or a bot check is showing — needs you |
| 8 | timeout |
| 9 | feature disabled or not implemented |

---

## The account model

```
~/.chatctl/
├── accounts.json          alias -> profile, port, expected email
├── aliases.json           account -> chat alias -> conversation id
├── state.json             active account, active chat per account
├── profiles/work/         a full Chrome user-data-dir (cookies live here)
├── profiles/privat/
├── run/                   per-account locks
└── logs/chatctl.log
```

One account = **one `--user-data-dir` + one DevTools port + one Chrome process.**

Chrome allows only one running process per `user-data-dir`, so this gives each
account its own cookie jar, local storage and session data at the filesystem
level. Cross-account leakage would require a bug in Chrome itself, not a logic
error in `chatctl`.

The rejected alternative — Chrome's own multi-profile support
(`--profile-directory`) — shares a single process and a single DevTools
endpoint across all profiles, and CDP does not reliably say which profile a tab
belongs to. That is precisely the ambiguity this tool exists to remove.

**Trade-offs, stated plainly:** one Chrome process per account costs memory
(budget roughly 400–800 MB each), you get one window per account, and you must
sign in once per profile. Profile directories are **not portable between Macs** —
Chrome ties profile encryption to the Keychain — so each machine needs its own
login.

`~/.chatctl` is created with mode `0700`.

---

## The chat and tab model

```ts
type ChatTarget = {
  targetId: string          // CDP target id — unique now, new after reopen
  conversationId: string|null  // uuid from /c/<uuid> — durable
  kind: "conversation" | "new-chat" | "gpt" | "project" | "unknown"
  url: string
  title: string
  alias: string|null        // yours, bound to conversationId
}
```

Selectors are tried in this order, and **there is no fallback to "the active
tab"**:

1. `--target <id>` — exact CDP target id (or a unique prefix)
2. `--conv <uuid>` — conversation id
3. `--tab <alias>` — your alias, resolved to a conversation id
4. the active chat set by `chatctl chat use`

If that does not leave **exactly one** chat, nothing happens:

- 0 matches → `E_NO_TARGET` (exit 4)
- \>1 matches → `E_AMBIGUOUS_TARGET` (exit 5), with the candidates listed
- the **same conversation open in two tabs** → `E_DUPLICATE_CONVERSATION`
  (exit 5). There is no defensible way to choose between them, so both target
  ids are printed and you decide.

Aliases bind to the **conversation id**, not the tab, because target ids change
whenever a tab is closed and reopened. A brand-new unsaved chat has no
conversation id yet, so it can only be addressed with `--target`; after the
first message `chatctl` reports the new conversation id and re-binds the alias
to it automatically.

---

## How targeting is validated

Every action runs through `guard/preflight.ts`. A failure means **no action**.

| # | Check | What it proves |
|---|---|---|
| G1 | `ACCOUNT_BOUND` | the named account exists in the registry |
| G2 | `PROFILE_OWNED` | **the process holding this port was started with this account's `--user-data-dir`** |
| G3 | `ENDPOINT_SANE` | the endpoint is really a Chromium DevTools endpoint |
| G4 | `TARGET_UNIQUE` | exactly one chat matched the selector |
| G5 | `ORIGIN_ALLOWED` | `URL.origin` **exactly equals** an allowlisted origin |
| G6 | `PATH_VALID` | the path matches an allowed pattern and no deny rule |
| G7 | `PAGE_SHAPE` | composer and thread exist; no login wall, no bot check |
| G8 | `IDENTITY` | the signed-in account matches `expectedEmail` |
| G9 | `NOT_BUSY` | no response is currently streaming (before `send` only) |

**G2 is the hard boundary.** It reads the PID holding the listening socket
(`lsof`) and that process's argv (`ps`). Page DOM can drift and internal
endpoints can change, but the kernel's view of who owns a socket cannot. If G2
passes, the cookie jar being driven is physically the one belonging to that
account.

**G5 is exact origin comparison** — never a substring, suffix or hostname regex.
That one decision rejects the whole family of lookalikes at once:
`chatgpt.com.evil.tld`, `evil.com/?next=https://chatgpt.com`,
`https://chatgpt.com@evil.tld`, `http://chatgpt.com`, and Cyrillic homographs
(which `URL` normalises to punycode). All of these are covered by unit tests.

`send` additionally verifies **before** submitting that the composer contains
exactly the message you asked to send, and **after** submitting that the message
really appeared in the thread.

---

## Security boundaries

What `chatctl` will not do, by design:

- **It never enters credentials.** No passwords, no 2FA codes, no account
  creation. `chatctl account login` just opens the page.
- **It does not bypass bot checks.** When a challenge appears, the command stops
  with exit 7 and asks you to solve it in the window. There are no stealth
  plugins, no `navigator.webdriver` patching, no user-agent spoofing, no
  fingerprint manipulation, no CAPTCHA solving.
- **It never switches accounts silently.** A browser that cannot be proven to
  own the account's profile is refused, and `account stop` will not signal a
  process that is not ours.
- **It opens no network port.** The CLI talks to Chrome on `127.0.0.1` only.
  Remote access is SSH running the CLI on the far side. The planned daemon will
  use a `0600` UNIX socket, never TCP.
- **State stays out of the repo.** Cookies and profiles live in `~/.chatctl`
  (mode `0700`), which is also in `.gitignore`.

**On OpenAI's terms:** the ChatGPT Terms of Use do not provide for programmatic
access outside the official API. `chatctl` drives your own manually
authenticated session and circumvents no protection, but this is a grey area
and can lead to rate limiting. For dependable automation, the OpenAI Platform
API is the supported path. Use this tool knowing that.

More detail in [docs/SECURITY.md](docs/SECURITY.md).

---

## Known risks and fragile parts

| Risk | Severity | How it is handled |
|---|---|---|
| **DOM selector drift** — ChatGPT's UI changes often | **highest** | All selectors live in `config/default.selectors.json` as versioned fallback chains. `chatctl inspect` reports per-chain `primary`/`fallback`/`missing`, so a chain surviving only on a fallback warns you *before* it breaks. Repair process in [docs/SELECTORS.md](docs/SELECTORS.md). |
| `/api/auth/session` is undocumented | medium | G8 may become unverifiable. That is why **G2**, not G8, is the account boundary. `identityMode: strict` fails closed. |
| Bot check appears | medium | Detected, reported, never bypassed (exit 7). |
| Markdown reconstruction from DOM | medium | Explicitly best-effort. Code blocks are fenced correctly; richer structure is not guaranteed. Use `--raw-html`. |
| New unsaved chats | low | No conversation id until the first message; `--target` only, then auto re-bound. |
| Concurrency | low | One lock per account in `~/.chatctl/run/`, stale locks reclaimed by PID check. |
| Chrome 136+ default-profile restriction | low | Sidestepped by design; costs one manual login per profile. |
| Memory | low | ~400–800 MB per running account. |

---

## Project status

**MVP milestones M1–M5 are implemented and verified end to end** on two Macs
(an M1 MacBook Air over SSH included), against a real Chrome 153 and a live
signed-in ChatGPT account: all nine guards, multi-line send with composer
read-back, streaming detection, code-block extraction and alias round trips.

Not implemented, with the contracts defined in code:

- **M6 — model switching.** `model show` works; `model set` returns exit 9.
- **M7 — local daemon.** The CLI is fully functional standalone; the daemon
  would only amortise the CDP connection. Protocol in `src/transport/protocol.ts`.

See [docs/AI_STATUS.md](docs/AI_STATUS.md) for a capability-by-capability status
table, and [docs/HANDOFF.md](docs/HANDOFF.md) for the reasoning, what was
verified how, and where to pick the work up. Architecture is in
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Skill: ask both accounts

`.claude/skills/ask-both-accounts/` is an Agent Skill that teaches any
Claude-Code-capable AI to fan a task out to both logged-in ChatGPT accounts via
`chatctl split` and bring back (optionally merged) answers. Give it to an AI and
it will reliably follow the guard-first workflow — discover the live setup,
refuse ambiguous targets, never guess. See the skill file for the full
contract.

## Development

```bash
npm run typecheck
npm run test        # 66 unit tests, no browser required
npm run build
```

The tests that matter most need no browser: origin allowlisting against
lookalike domains, URL classification, and target resolution including every
ambiguity case.

## License

MIT
