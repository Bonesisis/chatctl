# Handoff — current state

**Last updated:** 2026-09-24
**Version:** 0.1.0
**Status:** MVP (M1–M5) implemented and **verified end to end against a signed-in account**. M6 and M7 are specified stubs.

This file is the entry point for anyone — human or AI — picking the project up.
Read it before the code.

For a quick "is X done?" table rather than the reasoning, see
[AI_STATUS.md](AI_STATUS.md). This file explains *why*; that one tracks *what*.

**Documentation note:** `ARCHITECTURE.md`, `ROADMAP.md`, `SECURITY.md` and
`SELECTORS.md` all live under `docs/`, not at the repository root.

---

## 1. What this is

A CLI that drives an already logged-in ChatGPT browser session. The organising
principle is refusal: **it would rather do nothing than act on the wrong
account, chat or page.** Every action passes a nine-step guard chain.

Start with [ARCHITECTURE.md](ARCHITECTURE.md) for the layering and the reasoning
behind the main decisions.

---

## 2. What works, and how it was verified

Verification ran on two machines:

- **Machine A** — MacBook Pro, macOS 27.0, arm64. No Google Chrome installed;
  Chrome for Testing 153.0.8010.12 from the Playwright cache.
- **Machine B** — MacBook Air M1, macOS 26.5.2 (Darwin 25.5.0), arm64, reached
  over SSH via Tailscale. Google Chrome 153.0.8010.53 installed.

Machine B was driven **entirely over SSH**, which is also the intended remote
usage pattern.

### Verified live

| Area | Evidence |
|---|---|
| `doctor` finds the right browser on both machines | Machine A picked Chrome for Testing, machine B preferred real Google Chrome. Auto-detection works unchanged across both. |
| Launching a visible browser over SSH | `open -na "Google Chrome" --args --user-data-dir=… --remote-debugging-port=9333` reaches the console user's GUI session and the CDP endpoint answers. |
| `launchctl asuser` is **not** viable | Returns `Could not switch to audit session … Operation not permitted` as a normal user. It needs root. This is why the launcher uses `open`. |
| Chrome survives CDP detach | After `chat list`, the browser on port 9333 was still listening. `browser.close()` on a `connectOverCDP` browser disconnects without closing Chrome. |
| Guard G2 reads profile ownership correctly | `lsof` + `ps` yielded `--user-data-dir=/Users/admin/.chatctl/profiles/test`; the machine's everyday Chrome (default profile) showed zero `--user-data-dir` flags. Clean discrimination. |
| **G2 holds under attack** | With a foreign Chrome (different profile) occupying an account's port: `chat list` → `E_PROFILE_NOT_OWNED` (6), `send` → `E_PROFILE_NOT_OWNED` (6), `account stop` → refused and **the foreign process survived**, `account start` → `E_PORT_IN_USE` (2). Every message named both expected and actual profile. |
| Non-ChatGPT tabs are excluded | `example.com` opened in the account's browser: shown as `BLOCKED` by `tabs list --all`, absent from `chat list`, and targeting it explicitly gave `E_NO_TARGET` (4). |
| Refusal to guess | With exactly one chat open and no selector, `send` still refused: `E_NO_ACTIVE_CHAT` (4), listing the candidate. This is the core promise, confirmed. |
| Login wall handling | `send` against a logged-out page → `E_NOT_LOGGED_IN` (7) with the remediation hint. `inspect` showed G1–G6 pass, G7/G8 fail. |
| `inspect` report | All nine guards and thirteen selector chains reported individually. |
| Unit tests | 66 tests, no browser required. `npm run test`. |

### Verified against a signed-in account

The send/read round trip has now been run for real, on the M1 over SSH, signed
into a live ChatGPT account:

| Check | Result |
|---|---|
| All nine guards on a real chat page | G1–G9 pass, no drift |
| `readIdentity()` against `/api/auth/session` | returns the signed-in email; G8 enforces |
| Composer input + read-back | exact match, including a **multi-line** message — no premature submit |
| Send button click and thread confirmation | user turn confirmed, message id returned |
| `--wait` / `waitForSettled()` | complete answers; `streamQuietMs: 1200` proved sufficient |
| Conversation id capture on an unsaved chat | captured on first send, alias re-bind offered |
| Alias round trip | `chat alias` → `read --tab` resolves correctly |
| Code block extraction | multi-line code keeps newlines and indentation |
| `--json` on stdout | clean and parseable |

Four real defects surfaced during this pass and were fixed — see section 4a.

### Still not verified

- The Linux `spawn` launcher path (macOS uses `open -na`).
- `chatctl chat open` against a conversation that is not already loaded.
- Behaviour under an actual bot check (none appeared).
- Model switching (M6) is not implemented at all.

---

## 3. Layout

```
src/
├── bin/chatctl.ts        entry; the only place errors become exit codes
├── core/                 errors, exit codes, logger, account lock
├── config/               zod schemas, paths, loading, selector resolution
├── browser/              locate, launch, CDP attach, targets, DOM primitives
├── accounts/             registry, profiles, identity, active selection
├── chats/                ChatTarget, discovery, aliases, target resolution
├── guard/                allowlist, URL, page shape, ownership, preflight
├── ops/                  use cases — every one starts with preflight()
├── cli/                  commander wiring and output
└── transport/            RPC types (done), daemon + client (stubs)
config/                   versioned allowlist and selectors (shipped data)
tests/                    66 unit tests, browser-free
```

Runtime state is in `~/.chatctl` (mode 0700) and never in the repo.

### The five files that matter most

| File | Why |
|---|---|
| `src/guard/preflight.ts` | The gate. All nine checks, in order, with the abort semantics. |
| `src/guard/allowlist.ts` | Exact-origin comparison and the reasoning for it. |
| `src/chats/resolve.ts` | The refusal-to-guess logic and every ambiguity case. |
| `src/browser/launcher.ts` | Why `open -na` and not `spawn`. |
| `config/default.selectors.json` | The fragile surface, isolated as data. |

---

## 4d. The 180-second hang, and what was actually wrong (2026-09-24)

Repeated `send --wait` runs took **exactly 181 seconds** — the full
`defaultReadTimeoutMs` — and returned an answer marked as timed out. Five of
eight runs one evening; the others finished in 4–10s.

Rather than guess, `waitForSettled` was instrumented to log every poll. The
failing runs said:

    settle timed out  polls=641  nullReads=0  textChanges=2

That is decisive. Reads worked (`nullReads=0`) and the text had long since
stabilised (`textChanges=2`), so the only remaining condition was the
streaming check — `isStreaming()` was returning true for 641 consecutive
polls. Something in the stop-button chain matched a visible element that never
went away.

**The root cause was not reproduced.** After clearing a stale lock from an
earlier interrupted run, 3 of 3 and then 2 of 2 runs settled normally with
`via=null` — nothing in the chain matching at all. The trigger remains unknown.

What was fixed is the failure *class*, which matters more than the instance:

- `waitForSettled` no longer depends solely on the stop button. The indicator
  is a hint; unchanged text is the evidence. After `stuckIndicatorMs` (12s) of
  identical text it settles regardless, logging a warning that the indicator
  never cleared. A cosmetic UI quirk can no longer stall a command for three
  minutes with no explanation.
- `streamingState()` reports *which* selector decided, and the timeout warning
  records `stuckOn`. If it recurs, the cause is one log line away instead of
  another evening of bisection.

Worth keeping in mind: a stuck indicator is invisible from outside. The command
does not error, it just hangs. That is why the diagnostics stay in.

---

## 4c. `chatctl split` and the race it uncovered (2026-09-24)

`split` sends two independent prompts in parallel and collects both answers.
Two design choices differ from the obvious implementation, and both are
deliberate:

**Two passes: resolve everything, then send.** A validation pass runs the full
guard chain against every part before any message goes out. If part B is
ambiguous, part A must not already be sitting in someone's conversation — a
half-executed job is worse than a refused one, because the user cannot tell
what landed. Verified live: with part B pointing at a non-existent alias, part
A's prompt provably never reached its chat.

**Parts are grouped by account.** The per-account lock is exclusive and fails
fast rather than waiting, so two parts on the same account would make the
second die with `E_LOCKED`. Groups run in parallel, parts within a group in
order.

Partial failure is treated as the normal case: one failing part never discards
the other, each part carries its own status, and the command exits non-zero so
a script can branch on incompleteness.

### The race this exposed

The first live run failed part B with a 30-second Playwright timeout:

    locator.getAttribute: Timeout 30000ms exceeded
    waiting for locator('[data-message-author-role='user']').nth(2)

`lastMessage()` read `count()` and then indexed `nth(count - 1)`. ChatGPT
re-renders the thread while a response streams, so by the time the index was
used the node was gone, and Playwright waited out its full default timeout on
an element that would never appear — inside a loop that polls every 250ms.

Fixed in three parts:

1. `.last()` instead of `.nth(count - 1)`, which resolves at action time.
2. Explicit 2.5s read timeouts, so a stale read fails fast in a poll loop.
3. `lastMessage()` returns null instead of throwing, and `waitForSettled()`
   skips null reads rather than treating them as "the answer changed" — which
   had been restarting the quiet timer on every transient hiccup.

Run time for the same split went from 33s (one part dead) to 7s (both
complete).

---

## 4b. `chat open` made idempotent (2026-09-24)

`chat open` unconditionally called `newPage()`, so opening a conversation that
was already open produced a second tab for it. That is worse than merely
untidy: two tabs showing one conversation make it unaddressable by `--conv` or
by alias (`E_DUPLICATE_CONVERSATION`), so the naive version could silently
break the addressing it existed to enable.

Now: the decision lives in `src/chats/openDecision.ts` as a **pure function**
(`decideOpen`), because every branch in it is a targeting decision and those are
what this tool must never get wrong. The IO wrapper moved from the CLI command
into `src/ops/openChat.ts`, where it belongs — the CLI had been carrying
business logic, which violates the layering rule in section 4.

Behaviour, all four paths live-verified against two real accounts:

| Situation | Result |
|---|---|
| Conversation already open once | reuses that tab, creates nothing |
| Conversation not open | creates a tab, navigates, verifies it landed |
| Conversation open twice already | `E_DUPLICATE_CONVERSATION` (exit 5), **does not open a third** |
| New chat (no conversation id) | always creates — a new chat cannot already be open |

Post-navigation it re-checks origin, path, the conversation id actually loaded,
and page shape. `goto` resolving proves nothing: a redirect to a login wall or
an error page resolves just as successfully.

One defect surfaced while testing this and was fixed in the same pass: opening a
conversation belonging to a *different* account failed correctly but **left the
useless tab open**, where it polluted `chat list` and captured an alias pointing
at a chat that could not be driven. Now such a tab is closed again. A login wall
or bot check still leaves its tab open, because those are things the user has to
resolve in that very window.

---

## 4a. Defects found during live verification

Recorded because each was invisible until the tool ran against a real page.

1. **Global options shadowed subcommand options.** `--conv` and `--target` are
   declared on the program, so commander gave them precedence and
   `chatctl chat alias probe --conv <id>` reported "Specify what to bind" while
   the id sat unread in the global options. The value vanished with no error.
   Fixed by reading both sources; `tests/cli.options.test.ts` now fails on any
   new unhandled collision.
2. **Banner ordering.** stdout/stderr were written through Node's buffered
   streams, so the target banner could appear after the answer. Switched to
   synchronous `writeSync`, which fixes it locally. **Over SSH it is not
   fixable from the remote side** — SSH carries the two as separate multiplexed
   channels (verified with a minimal two-line probe). Hence the new
   `--banner stdout|stderr|off` flag.
3. **False drift reports.** `inspect` called chains "missing" when they were
   merely state-dependent (no send button on an empty composer, no messages in
   an empty thread). Now classified as `absent` / `scoped`. A report that cries
   wolf gets ignored, which defeats its purpose.
4. **Stale selectors.** `threadRoot` and `accountMenuButton` had genuinely
   moved. Updated to `#thread` and `accounts-profile-button` in selectors v2.

---

## 4. Decisions you should not silently reverse

Each of these has a reason; changing one without addressing the reason will
reintroduce a bug that was already fixed.

1. **No fallback to "the active tab", ever.** Not even when exactly one chat is
   open. Convenience here means messages landing in the wrong conversation.
2. **G2 is the account boundary, not G8.** The identity endpoint is
   undocumented; process ownership is kernel-provided. If G8 breaks, the tool
   degrades — it does not become unsafe.
3. **Exact `URL.origin` comparison.** No substring, suffix or hostname regex.
   16 lookalike attacks are covered by tests; a "more flexible" match reopens
   all of them.
4. **Path patterns must be mutually exclusive.** They once overlapped
   (`/g/g-p-…/c/…` matched both the project and the generic GPT pattern) and
   classification silently depended on JSON key order. A test now asserts
   exclusivity.
5. **`send` verifies before and after.** The composer read-back aborts *without
   sending* on a mismatch; a mangled message is unrecoverable once sent.
6. **Click the send button, never press Enter.** Enter's meaning in that editor
   is context-dependent and has changed across releases.
7. **`open -na` on macOS, not `spawn`.** Verified: an SSH-spawned process gets
   no GUI window, and `launchctl asuser` needs root.
8. **One `user-data-dir` + one port per account.** Chrome's own multi-profile
   mode shares a CDP endpoint and cannot attribute targets to profiles.
9. **Selectors stay data, with fallback chains and drift reporting.** Inlining
   them into code removes the early-warning system.
10. **Nothing that evades a protection.** No stealth, no fingerprint spoofing,
    no CAPTCHA handling. See [SECURITY.md](SECURITY.md); this is a hard
    boundary, not a backlog item.

---

## 5. Known gaps and rough edges

| Gap | Where | Impact |
|---|---|---|
| Send/read unverified against a logged-in page | `ops/send.ts`, `ops/read.ts` | See section 6 |
| `model set` not implemented | `chats/modelswitch.ts` | Exits 9. Analysis in [SELECTORS.md](SELECTORS.md) |
| Daemon not implemented | `transport/daemon.ts` | Exits 9. SSH already works |
| Linux path never exercised | `browser/launcher.ts` | The `spawn` fallback exists but is untested |
| `sendButton` generic fallback is broad | `config/default.selectors.json` | `form button[type=submit]` matched 11 elements on a logged-out page. Harmless because G7 gates it, but tighten it when a real chat page is available |
| Text extraction is best-effort | `browser/dom.ts` | Code blocks are correct; nested lists and tables are not guaranteed |
| No integration test harness | `tests/` | Browser-dependent behaviour is verified by hand |
| Unsaved chats need `--target` | `chats/resolve.ts` | No conversation id exists until the first message |

---

## 5b. `split` with synthesis (2026-09-24)

`split` now optionally runs a third chat that merges both answers.

The decision that carries the weight is **when not to synthesise**. A merge of
one of two analyses is textually indistinguishable from a complete answer — the
reader sees confident prose and nothing warns them. So:

- A failed part **skips** the synthesis by default.
- `--allow-partial-synthesis` opts into it, and the prompt then *requires* the
  answer itself to state which perspective is missing. The job summary is not
  enough; whoever reads the answer may never see it.
- A **truncated** part is flagged twice in the prompt — once globally, once at
  the analysis — since a cut-off sentence otherwise reads as a conclusion.
- `synthesisGate()` is a pure function, tested, because this is a correctness
  decision rather than an IO detail.

Three defects were found and fixed while testing it live:

1. **The synthesis target was validated only after both parts were sent.** A bad
   synthesis alias therefore burned two real conversations before failing. It is
   now part of the same up-front validation pass — verified: with a bad
   synthesis alias, neither part's prompt reached its chat.
2. **Exit code ignored the synthesis.** A failed or skipped synthesis still
   exited 0, so a script could not tell. Both now exit non-zero.
3. **`E_BUSY` when the synthesis targets a chat that just answered a part.**
   Guard G9 was right, but this is the job's own previous step finishing, not a
   conflict. The synthesis now waits, bounded, for its target to settle first.

Also fixed in `extractText`: an empty `<pre>` produced a bare code fence, so a
read taken mid-render reported 8 characters of "answer" that were just
```` ``` ```` twice.

---

## 6. Where to pick up

Verification is done (section 2). The most useful next steps, in order:

1. **Re-run `chatctl inspect` before trusting anything after a gap in time.**
   The ChatGPT UI moves. A chain reporting `fallback` on a real chat page means
   `config/default.selectors.json` needs updating — do that before debugging
   anything else. See [SELECTORS.md](SELECTORS.md).
2. **The stuck streaming indicator** (section 4d) is mitigated but not
   explained. If `settle timed out` appears with a non-null `stuckOn`, that log
   line names the selector — fix the chain rather than the safety net.
3. **M6, model switching.** Analysis and a safe implementation order are in
   [ROADMAP.md](ROADMAP.md). Note the model switcher was absent entirely on the
   account tested, so it is plan-dependent; test on an account that has one.
4. **M7, the daemon.** Optional. The CLI over SSH already works well.
5. **Linux support.** The `spawn` fallback exists but has never run.

## 7. Development

**Node 22 is the floor** (`package.json` engines, `.nvmrc`, the CI matrix and
`ops/doctor.ts` must stay in sync). Node 20 reached end of life in April 2026,
and its bundled `undici` lacks `webidl.util.markAsUncloneable`, which `jsdom`
calls — the test suite fails outright there. This surfaced as a red CI run on
the first push; it is not a hypothetical.

```bash
npm ci
npm run typecheck
npm run test          # 66 tests, no browser
npm run build
npm link              # makes `chatctl` available
```

Deploy to another machine:

```bash
npm pack
scp chatctl-0.1.0.tgz host:/tmp/
ssh host 'npm install -g /tmp/chatctl-0.1.0.tgz'
```

Useful during debugging:

```bash
CHATCTL_HOME=/tmp/chatctl-test chatctl doctor   # isolated state
CHATCTL_LOG_STDERR=1 CHATCTL_LOG_LEVEL=debug chatctl chat list
CHATCTL_DEBUG=1 chatctl send …                  # stack traces
```

## 8. If something breaks

```bash
chatctl inspect --account <alias> --tab <chat>
```

It reports all nine guards and every selector chain. The failing guard names the
problem; a chain reporting `fallback` or `missing` on a real chat page points at
[SELECTORS.md](SELECTORS.md).

For a machine that will not work at all, start with `chatctl doctor`.
