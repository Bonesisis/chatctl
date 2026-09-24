# Handoff — current state

**Last updated:** 2026-09-24
**Version:** 0.1.0
**Status:** MVP (M1–M5) implemented; M6 and M7 are specified stubs.

This file is the entry point for anyone — human or AI — picking the project up.
Read it before the code.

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

### NOT verified — be honest about this

**The full send/read round trip against a signed-in account has not been run.**

Verification stopped at the login wall, because signing in requires credentials
and `chatctl` deliberately has no code path that enters them. The guard chain
correctly refused, which validates everything up to and including G7/G8 — but
the following remain unproven against a live logged-in page:

- typing into the ProseMirror composer and the composer read-back check
- locating and clicking the send button on a real chat page
- confirming the user turn appeared in the thread
- streaming detection and `waitForSettled()`
- Markdown/code-block reconstruction in `extractText()`
- `readIdentity()` against a real `/api/auth/session` response
- the conversation-id capture when an unsaved chat is first used

**The first thing to do after logging in is [section 6](#6-first-task-finish-verification).**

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

## 6. First task: finish verification

Once an account is signed in:

```bash
chatctl account start work
chatctl account login work          # sign in by hand
chatctl status                      # must show: signed in as <your email>

# Open two or three chats in that window, then:
chatctl chat list --account work
chatctl inspect --account work --index-or-target …   # expect G1–G9 all pass
```

Then exercise the unverified paths:

```bash
chatctl chat alias probe --index 1
chatctl send --account work --tab probe "Reply with exactly: OK" --wait
chatctl read --account work --tab probe
chatctl send --account work --tab probe "Show me a Python hello world" --wait
```

Check specifically:

1. Does `inspect` report every selector chain as `primary`? Any `fallback` on a
   real chat page means `config/default.selectors.json` needs updating —
   **do that first**, and bump `verifiedAt`.
2. Does the composer read-back pass with a multi-line message?
3. Does `--wait` return a complete answer, or is `streamQuietMs` (1200 ms) too
   low?
4. Are code blocks fenced correctly with their language?
5. Does `readIdentity()` return your email, so G8 actually enforces?

Then re-run the negative tests from section 2 and update this file with what you
found.

---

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
