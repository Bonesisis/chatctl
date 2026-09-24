# Roadmap

## Status

| | Milestone | State |
|---|---|---|
| M1 | Load the right account | **done, verified** |
| M2 | Recognise the right ChatGPT page | **done, verified** |
| M3 | List and distinguish open chat tabs | **done, verified** |
| M4 | Send to one specific chat | **done** (send path verified up to the login wall) |
| M5 | Read the answer | **done** (same caveat) |
| M6 | Switch model | **not implemented** — contract defined |
| M7 | Local daemon and SSH access | **not implemented** — protocol defined; SSH already works via the CLI |

Verification details are in [HANDOFF.md](HANDOFF.md).

## M6 — model switching

**Goal:** `chatctl model set <slug>` selects a model, verifiably.

Stability analysis is in [SELECTORS.md](SELECTORS.md#model-switching--why-it-is-not-implemented).

Suggested order:

1. **Implement the URL mechanism first.** `chat open --model <slug>` opens
   `https://chatgpt.com/?model=<slug>`. No DOM dependency, so it cannot break
   from a redesign. Constraint: new chats only.
2. **`model list`** — open the dropdown, read the entries, close it, report
   them. Read-only, so a wrong selector yields a bad list rather than a wrong
   action.
3. **`model set` via the dropdown**, only with a post-condition: after
   selecting, re-read the switcher label and confirm it changed to the requested
   model. Without that verification it must not ship — a silent mis-selection is
   exactly the failure mode this project exists to prevent.

Keep it behind `features.modelSwitch` until step 3's verification is proven.

Touch points: `src/chats/modelswitch.ts`, `src/cli/commands/diagnostics.ts`
(`modelCommand`), `config/default.selectors.json`.

## M7 — local daemon

**Goal:** amortise the CDP connection and hold account locks centrally.

This is an optimisation, not a missing capability. The CLI is fully functional
standalone, and SSH access already works today:

```bash
ssh my-mac chatctl send --account work --tab projekt1 "Hallo"
```

Requirements when implemented:

- Bind a **UNIX socket** at `~/.chatctl/run/chatctl.sock`, mode `0600`.
  **Never a TCP port** — a loopback port is reachable by every local process and
  every local user; a `0600` socket is not.
- Call the same `ops/` functions the CLI calls. The guard chain must not be
  bypassable by going through the daemon.
- Reject a protocol version mismatch loudly (`RpcRequest.v`).
- Keep one CDP connection per account, reconnecting when the browser restarts.
- Do not invent authentication. SSH already does it, better.

Touch points: `src/transport/protocol.ts` (contract, done),
`src/transport/daemon.ts`, `src/transport/client.ts`, plus a `--daemon` flag in
`src/cli/program.ts`.

## Beyond the MVP

Ideas, in rough value order. None are committed.

- **`chatctl watch`** — follow a chat and stream new assistant messages, for
  piping into other tools.
- **Attachments** — `send --file <path>`. Needs the upload control, another
  fragile selector; the guard chain applies unchanged.
- **`chatctl history`** — read the full thread, not just the last message. The
  DOM primitives already support it; it mostly needs pagination through
  virtualised scroll, which is fiddly.
- **Conversation search** — query the sidebar. Fragile, low value; `find-tab`
  covers most of the need.
- **Linux verification** — the code paths exist (`spawn` fallback) but have not
  been exercised.
- **Selector health CI** — a scheduled job that opens ChatGPT and reports drift
  before users hit it. Requires a logged-in session in CI, which is its own
  problem.

## Explicit non-goals

These will not be built, and a PR adding them will be declined:

- Anything that bypasses, evades or works around a bot check or rate limit.
- Anything that disguises the browser (stealth plugins, fingerprint or
  user-agent spoofing, `navigator.webdriver` patching).
- Automated credential entry or account creation.
- Bulk or headless operation designed to look like many users.
- Any "just pick the most likely tab" convenience. Ambiguity must stay an error;
  it is the core promise of the tool.
