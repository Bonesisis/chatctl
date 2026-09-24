# Security boundaries

## What this tool is

`chatctl` automates **your own browser, in your own logged-in session, on your
own machine**. It is a remote control for a window you could operate by hand.

It is not a scraper, not a credential tool, and not a way around anything.

## What it will not do — by design, not by omission

### It never enters credentials

No passwords, no 2FA codes, no account creation, no payment details.
`chatctl account login` opens the ChatGPT page in the account's own window and
stops there. Signing in is yours.

There is no code path that types into a password field, and there should never
be one.

### It does not bypass bot checks

Guard G7 detects an anti-bot interstitial and the command exits 7 with a message
asking you to solve it in the window.

Explicitly absent, and to stay absent:

- stealth or evasion plugins
- `navigator.webdriver` patching
- user-agent or fingerprint spoofing
- CAPTCHA solving, automated or outsourced
- retry loops designed to outlast a challenge

The launcher passes only flags needed to run a separate profile with remote
debugging (`--user-data-dir`, `--remote-debugging-port`,
`--remote-allow-origins`, `--no-first-run`, `--no-default-browser-check`).
Nothing disguises the browser. Detecting a protection in order to route around
it is out of scope permanently; that is the difference between automating your
session and attacking a service.

### It never switches accounts silently

- Guard G2 refuses any browser that cannot be proven to own the account's
  profile directory.
- `account stop` refuses to signal a process that is not ours.
- There is no "use the only account" or "use the active tab" convenience
  anywhere in the resolution chain.

### It opens no network port

The CLI speaks to Chrome on `127.0.0.1` only. Chrome's debug port itself is
loopback-bound and additionally constrained with `--remote-allow-origins`.

Remote access is SSH running the CLI on the far side. The planned daemon (M7)
will bind a UNIX socket at `~/.chatctl/run/chatctl.sock` with mode `0600` —
deliberately not a loopback TCP port, which every local process and every local
user can reach.

## Threat model

### What guard G2 actually defends against

Chrome's debug port is powerful: anything that can talk to it can read cookies
and act as you. G2 does not protect the port — Chrome and the OS do that. G2
protects **you from yourself**: from a stale config, a reused port, or a second
browser, quietly causing a command meant for `work` to run against `privat`.

It reads the PID holding the listening socket (`lsof`) and that process's argv
(`ps`), then compares `--user-data-dir` against the account's profile. This is
kernel-provided evidence: a page's DOM can lie or drift, an internal API can
change, but process ownership of a socket cannot be faked by a web page.

Verified behaviour (macOS 26.5, Chrome 153): with a foreign Chrome occupying an
account's port, `chat list`, `send`, `account stop` and `account start` all
refuse with the expected error, and the foreign process is left untouched.

**Limits.** G2 assumes `lsof` and `ps` are trustworthy. On a compromised machine
they are not — but on a compromised machine your browser profile is already
lost. G2 raises the floor for ordinary misconfiguration; it is not a defence
against local root.

### What guard G5 defends against

Driving a page that merely *looks* like ChatGPT. The check is an exact match on
`URL.origin`, never a substring, suffix or hostname regex. One decision rejects
an entire family of attacks:

| Input | Why it fails |
|---|---|
| `https://chatgpt.com.evil.tld/c/…` | origin is `https://chatgpt.com.evil.tld` |
| `https://evil.com/?next=https://chatgpt.com` | origin is `https://evil.com` |
| `https://chatgpt.com@evil.tld/` | host is `evil.tld`; userinfo is not the host |
| `http://chatgpt.com/` | origin carries the scheme |
| `https://chatgpt.com:8443/` | origin carries the port |
| `https://chatgpt.cоm/` (Cyrillic о) | `URL` normalises to `xn--chatgpt-x6e.com` |
| `data:` / `file:` / `about:blank` | opaque or non-https origin |

Every row is a unit test in `tests/guard.allowlist.test.ts`.

A user-supplied `--url` for `chat open` passes the same allowlist, so that flag
cannot become a way to drive an arbitrary site.

### What the identity check (G8) is and is not

G8 reads `/api/auth/session` from inside the page to learn which ChatGPT account
is signed in, and compares it to `expectedEmail`.

That endpoint is **internal and undocumented**. It can change or disappear.
G8 is therefore a *confirmation*, never the boundary — G2 is the boundary. When
G8 cannot determine an identity:

| `identityMode` | Behaviour |
|---|---|
| `strict` (default when `expectedEmail` is set) | fail closed |
| `warn` | proceed with a visible warning |
| `off` | skip the check |

### Data handling

- Cookies and session data stay in Chrome's own profile directories under
  `~/.chatctl/profiles/`. `chatctl` never reads, copies or exports them.
- `~/.chatctl` is created mode `0700`; files are written `0600`.
- Logs are NDJSON in `~/.chatctl/logs/` and record commands, accounts and error
  codes — **not** message contents.
- Nothing is sent anywhere except to the local Chrome debug port.
- `.gitignore` covers `accounts.json`, `aliases.json`, `state.json` and
  `profiles/` so a stray local copy cannot be committed.

### Message integrity

`send` verifies the composer contains exactly your message **before**
submitting, and that the message appeared in the thread **after**. A mangled or
truncated message is not recoverable once sent, so the pre-check aborts rather
than submitting something that does not match.

It also clicks the explicit send control instead of pressing Enter, whose
meaning in that editor is context-dependent and has changed across releases.

## Legal and terms-of-service note

OpenAI's Terms of Use do not provide for automated or programmatic access to
ChatGPT outside the official API.

`chatctl` drives a session you authenticated yourself, in a browser you own, and
circumvents no technical protection. That is meaningfully different from
scraping or evading controls. It is still a grey area with respect to those
terms, and it can result in rate limiting or account action.

For dependable, supported automation, use the OpenAI Platform API. This is
stated once, plainly, so the trade-off is yours to make knowingly.

## Reporting a problem

If you find a way to make `chatctl` act on the wrong account, the wrong chat, or
a page outside the allowlist, that is a security bug — please report it with the
command, the config and the `chatctl inspect` output.
