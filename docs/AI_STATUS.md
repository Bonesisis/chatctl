# Status matrix

Compact, scannable state of every capability. The narrative version — why
things are the way they are, and what not to reverse — is in
[HANDOFF.md](HANDOFF.md). **This file is the quick answer to "is X done?";
HANDOFF.md is the answer to "why".**

**Last updated:** 2026-09-24 · **Version:** 0.1.0 · **Tests:** 98 · **selectors:** v3 (2026-10-11) · **CI:** green (Node 22/24 × ubuntu/macos)

## Legend

| Mark | Meaning |
|---|---|
| **live** | implemented and exercised against a real browser and a signed-in account |
| **unit** | implemented, covered by tests, but never run against a real browser |
| **impl** | implemented, not covered by tests, not live-verified |
| **prep** | contract/types exist, behaviour not implemented (returns exit 9) |
| **plan** | designed, nothing written |
| **open** | known gap, no design yet |
| **operator** | needs a human action that chatctl will not perform |

> **2026-10-11:** ChatGPT shipped a UI redesign that broke the v2 selectors (removed the `data-testid` hooks and `#prompt-textarea`). Updated to **v3** and verified end to end on **both** accounts: single-line, multi-line, and `split` with synthesis. Getting WGonzo2 working took three fixes beyond selectors — per-character typing (the send button only appears on real input), pinning the composer to `.ProseMirror[data-composer-markdown]` (a second 'Start writing' editor can be present), and head/tail skeleton verification instead of exact read-back (the composer is markdown-aware). An earlier note here calling WGonzo2 an undriveable voice variant was a misdiagnosis and is retracted.

## Capabilities

| Capability | State | Notes |
|---|---|---|
| `doctor` — environment check | **live** | Verified on two Macs; picks real Chrome over Chrome for Testing |
| Browser discovery (Chrome, CfT, Chromium, Edge, Brave) | **live** | macOS paths + Playwright registry. Linux paths: **unit** only |
| Launch detached, visible, over SSH | **live** | macOS `open -na`. `launchctl asuser` needs root; direct `spawn` gets no GUI window |
| Linux launcher (`spawn` fallback) | **open** | Code path exists, never executed |
| CDP attach / detach without closing Chrome | **live** | Verified explicitly — `browser.close()` on a CDP-attached browser only disconnects |
| Account registry, add/set/remove/use | **live** | |
| `account rename` | **live** | Moves profile dir + chat aliases + active state; refuses while running |
| Per-account profile + port isolation | **live** | Two accounts driven concurrently, separate Chrome processes |
| Guard G1 account bound | **live** | |
| Guard G2 profile ownership | **live** | Verified under attack: foreign Chrome on the port → every command refuses, foreign process untouched |
| Guard G3 endpoint sanity | **live** | |
| Guard G4 unique target | **live** | Refuses even with exactly one chat open and no selector |
| Guard G5 exact origin | **live** + **unit** | 16 lookalike attacks covered by tests |
| Guard G6 path patterns | **live** + **unit** | Patterns proven mutually exclusive by test |
| Guard G7 page shape | **live** | Login wall and missing-composer both exercised |
| Guard G8 identity | **live** | Reads `/api/auth/session`. **Currently `warn` on both accounts** → see operator note below |
| Guard G9 not busy | **impl** | Never observed firing; no concurrent-stream case hit yet |
| `chat list` / `tabs list` / `find-tab` | **live** | |
| Chat aliases bound to conversation id | **live** | |
| Duplicate conversation detection | **live** | `open`, `send` and `read` all refuse with exit 5 |
| `chat open` idempotent (reuse existing tab) | **live** | Reuse, create, foreign-conversation and duplicate cases all exercised |
| `send` with composer read-back | **live** | Multi-line messages verified intact |
| `read`, `--wait`, streaming detection | **live** | Settles on a cleared stop button, or on `stuckIndicatorMs` (12s) of unchanged text if the indicator never clears |
| Code block extraction | **live** | Newlines and indentation preserved; **language tag is not recoverable** (CodeMirror exposes none) |
| Table / nested list extraction | **open** | Best-effort only; use `--raw-html` |
| `--json` output | **live** | stdout clean and parseable |
| `--banner stdout\|stderr\|off` | **live** | Needed because SSH reorders the two streams |
| Parallel sends across accounts | **live** | Two accounts answered their own question in 7s total; no crossing. Parts on one account are serialised, since the lock is exclusive |
| Bot-check handling | **impl** | Detection coded, never triggered in practice |
| M6 `model set` | **prep** | Exit 9. Model switcher is plan-dependent and absent on both test accounts |
| `model show` | **impl** | Returns null where no switcher exists |
| M7 daemon / RPC | **prep** | Exit 9. Protocol types done. SSH via the CLI already works |
| `chatctl split` — two parts, parallel | **live** | Two-pass: nothing is sent until both targets resolve. Verified incl. abort-before-send |
| Split job record as JSON | **live** | mode 0600, carries no cookies, tokens or session data (asserted live) |
| Split synthesis step | **live** | Skips by default when a part failed; `--allow-partial-synthesis` opts in and the prompt then forces the answer to declare the gap |
| Truncated answers marked for synthesis | **live** | A cut-off analysis is flagged twice in the prompt |
| Synthesis target validated up front | **live** | A bad synthesis alias refuses the job before either part is sent — verified, nothing leaked |
| Automatic question decomposition | **plan** | Deliberately after the explicit-parts version |
| Reproducing the stuck streaming indicator | **open** | Seen in 5 of 8 runs one evening, not reproducible since. Safety net in place; diagnostics log `stuckOn` if it returns |
| Job persistence as JSON | **plan** | Must exclude cookies, tokens and session data |
| More than two parallel agents | **plan** | |

## Needs operator action

| Item | Why |
|---|---|
| Sign in per account profile | chatctl never enters credentials. One manual login per profile, once |
| Resolve a bot check | Detected and reported (exit 7); never bypassed |
| Set `identityMode: strict` | **Both accounts currently run `warn` with no `expectedEmail`.** G2 guarantees the profile, not which account is signed into it. A profile's login was observed changing between sessions during development. Deliberate operator choice: `chatctl account set <alias> --email <address> --identity strict` |

## Live-verified account state

Recorded because target ids are ephemeral and this drifts. Re-derive with
`chatctl status` and `chatctl chat list` rather than trusting this table.

| Account | Port | Signed in as | Chat alias → conversation |
|---|---|---|---|
| `WGonzo1` | 9333 | `lucagene@bonzel.de` | `greeting-exchange` → `6ab57af4-6348-83eb-836e-8ed7a0a632a3` |
| `WGonzo2` | 9222 | `lucagene@icloud.com` | `begruessung` → `6ab579fc-1b04-83eb-8b76-48c3229ad03b` |
