# Architecture

## The one rule

`ops/` is the only layer that performs actions, and every `ops/` function begins
with `preflight()`. Frontends (CLI today, daemon later) cannot reach the browser
without passing the guard chain, because they have no path to it that skips
`ops/`.

```
   cli/  ────┐
             ├──►  ops/  ──►  guard/preflight  ──►  browser/  ──►  CDP  ──►  Chrome (one per account)
 transport/ ─┘       │                ▲
   (M7)              │                │
                     └──►  accounts/  chats/  config/
```

## Layers

| Layer | Owns | Must not |
|---|---|---|
| `browser/` | binary discovery, detached launch, CDP attach, target inventory, DOM primitives | know about accounts or aliases; decide what is permitted |
| `accounts/` | registry, profile directories, lifecycle, live identity read | know about chats |
| `chats/` | `ChatTarget`, discovery, alias persistence, target resolution | perform actions |
| `guard/` | allowlist, URL classification, DOM validation, ownership, `preflight()` | have side effects — it only returns pass/fail |
| `ops/` | use cases; each starts with `preflight()` | format terminal output |
| `cli/` | commander wiring, banner, tables, `--json`, exit codes | contain business logic |
| `config/` | zod schemas, paths, selector resolution with drift reporting | — |
| `transport/` | RPC types now; UNIX-socket daemon in M7 | — |

## Key decisions

### Attach over CDP, do not launch through Playwright

`playwright-core` is used purely as a well-tested CDP client. The browser is
started by us as a normal detached Chrome and **outlives the CLI process**.

This matters because:

- The user can click around in the same window. It is their browser, not an
  automation artifact.
- Logins persist between commands with no session juggling.
- Each command connects, works, and detaches in a few hundred milliseconds.
- `playwright-core` never downloads a browser, so the dependency stays small and
  the machine's real Chrome is used when present.

`browser.close()` on a CDP-attached browser terminates the connection and leaves
Chrome running. This was verified live rather than assumed, because getting it
wrong would close the user's windows.

### Launch via `open -na` on macOS, not `spawn`

Verified on macOS 26.5 over SSH: a process spawned from an SSH session lands in
that session's context and gets **no window on the physical display**.
`open -na <bundle> --args …` goes through LaunchServices and bootstraps the app
into the console user's GUI session.

`launchctl asuser <uid>` achieves the same but **requires root**
(`Operation not permitted` as a normal user), which is a dependency worth
avoiding for a tool that otherwise needs no privileges.

The trade-off: `open` returns no PID. We recover it from whoever owns the debug
port — which is the same evidence guard G2 needs anyway, so nothing is lost.

Non-macOS falls back to `spawn(..., { detached: true }).unref()`.

### One `user-data-dir` and one port per account

Chrome permits a single running process per `user-data-dir`, hence a single CDP
endpoint. Several Chrome *profiles* inside one `user-data-dir` share that
endpoint, and CDP does not reliably attribute a target to a profile — the exact
ambiguity this project rejects.

With one profile directory and one port per account, separation is enforced by
the process boundary and the filesystem. Cost: memory, one window per account,
one manual login per profile.

### Aliases bind to conversation ids, not tabs

CDP target ids are unique but ephemeral — a reopened tab gets a new one. A
conversation id from `/c/<uuid>` survives reloads, restarts and machines. An
unsaved new chat has no conversation id, so its alias is stored as
`target:<id>` and documented as ephemeral; `send` re-binds it as soon as the
chat gets a real id.

### Selectors are data, not code

`config/default.selectors.json` holds ordered fallback chains with a
`verifiedAt` date. `resolveChain()` reports **which** entry matched. A
non-primary hit means the UI moved, and `chatctl inspect` surfaces that as
drift — turning a future silent breakage into a visible warning.

A user override at `~/.chatctl/selectors.json` fully replaces the packaged file,
so a broken UI can be repaired without waiting for a release.

Drift is only meaningful on an actual chat surface: on a login wall the chat
selectors are *expected* to miss, and `inspect` says so instead of crying wolf.

### Path patterns must be mutually exclusive

An early bug: `/g/g-p-<id>/c/<uuid>` (a project chat) also matched the generic
GPT pattern, so classification depended on JSON key order. The patterns now
exclude each other explicitly (`g-(?!p-)`), and a unit test asserts that no path
matches more than one pattern. Correctness must not rest on object key order.

### stdout is payload, stderr is everything else

`--json` writes only JSON to stdout. Banner, warnings and hints go to stderr.
`chatctl read --json | jq` works without any special flags.

`inspect` is the exception: it is a report, not piped data, so it keeps all its
sections on stdout to guarantee ordering.

## Data flow of `chatctl send --tab projekt1 "Hallo"`

```
cli/commands/message.ts
  resolveAccount("work")                      registry + state
  ops/send.ts
    withLock(~/.chatctl/run/work.lock)        no two writers on one browser
    withConnection(port 9222)                 chromium.connectOverCDP
      guard/preflight.ts
        G1 registry entry exists
        G2 lsof(9222) -> pid -> ps argv -> --user-data-dir matches   ← hard boundary
        G3 /json/version says Chrome/…
        G4 discoverChats() -> resolveTarget() -> exactly one
        G5 URL.origin === "https://chatgpt.com"
        G6 path matches "conversation"
        G7 composer + thread present, no login wall, no bot check
        G8 /api/auth/session email === expectedEmail
        G9 stop button not visible
      snapshot existing message ids
      focus composer, clear, Input.insertText
      VERIFY composer content === message        ← abort here sends nothing
      click the send button (not Enter)
      VERIFY a new user turn appeared with that text
    dispose()                                  detach; Chrome keeps running
    release lock
```

## Concurrency

One lock directory per account under `~/.chatctl/run/`. `mkdir` is atomic on
POSIX filesystems, which is why the lock is a directory. A lock whose owning PID
is gone is stale and gets reclaimed, so a crashed command cannot wedge an
account permanently.

Reads do not take the lock; only `send` does.

## Testing strategy

The valuable tests need no browser, because the dangerous logic is pure:

- `tests/guard.allowlist.test.ts` — 16 lookalike-domain attacks
- `tests/guard.url.test.ts` — path classification, deny rules, id extraction
- `tests/chats.resolve.test.ts` — every ambiguity case, and the refusal to guess
- `tests/config.schema.test.ts` — shipped config validity, pattern exclusivity
- `tests/browser.endpoint.test.ts` — argv parsing that guard G2 depends on

Browser-dependent behaviour is verified manually; the procedure and results are
recorded in [HANDOFF.md](HANDOFF.md).
