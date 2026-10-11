---
name: ask-both-accounts
description: >-
  Send a task or question to the user's two logged-in ChatGPT accounts at once
  and bring back both answers (optionally merged into one). Use this whenever
  the user wants both chats involved or a cross-account result — triggers like
  "frag beide chats", "schick das an beide accounts", "hol dir von beiden eine
  antwort", "zweite meinung von beiden", "vergleiche was beide sagen", "split
  across my accounts", "ask both ChatGPTs", "get both chats' take". It drives
  the local `chatctl` tool (which controls already-logged-in browser sessions);
  it does NOT call any API. Do not use it for a single-account question, or when
  the two sub-questions would depend on each other.
---

# Ask both accounts

This skill dispatches work to the user's **two logged-in ChatGPT browser
sessions** through `chatctl`, their local control CLI. `chatctl` drives real,
manually-signed-in Chrome sessions over the DevTools protocol — one browser
profile and one port per account. There is no API key and no OpenAI API call
involved.

## The one rule you inherit from chatctl

**Refusing is better than guessing.** Never send to a chat you have not
positively identified. If a target is ambiguous, stop and report it — do not
pick one. `chatctl` enforces this itself (it exits non-zero rather than guess);
your job is to not work around that.

Also, non-negotiable and already built into `chatctl` — do not try to defeat
any of it: it never types credentials, never bypasses a bot check, never rotates
or pools accounts. This skill is for the user's own, hand-authenticated
sessions only.

## Where chatctl runs

`chatctl` must run on the machine whose browsers hold the sessions. If you are
already on that machine, call `chatctl …` directly. If you are elsewhere, reach
it over SSH — on this user's setup the browser host is the always-on MacBook,
reachable as **`ssh hermes-m1`**:

```bash
ssh hermes-m1 "chatctl status"
```

Over SSH, add **`--banner stdout`** to any `send`/`read`/`split` so the
"which account / which chat" banner stays in order with the answer (SSH
multiplexes stdout and stderr and can otherwise reorder them).

## Step 1 — discover the live setup (never hardcode)

Account aliases, chat aliases and especially conversation IDs are the user's own
and can change. Always read the current state instead of assuming:

```bash
ssh hermes-m1 "chatctl status"
ssh hermes-m1 "chatctl account list"
ssh hermes-m1 "chatctl chat aliases --account <alias>"
```

On this user's machine the configured setup is, at time of writing:

| Account | Chat alias | Signed in as |
|---|---|---|
| `WGonzo1` | `greeting-exchange` | a work account |
| `WGonzo2` | `begruessung` | a personal account |

Treat that table as a hint, not a fact — confirm with the commands above. If
`chatctl status` shows an account `stopped`, start it and have the user sign in:
`chatctl account start <alias>` then `chatctl account login <alias>` (the user
logs in by hand; you never do).

## Step 2 — make sure both target chats are open

A chat must be open as a tab before it can be targeted. `chat open` is
idempotent — it reuses an existing tab and refuses to create a duplicate:

```bash
ssh hermes-m1 "chatctl chat open --account WGonzo1 --tab greeting-exchange"
ssh hermes-m1 "chatctl chat open --account WGonzo2 --tab begruessung"
```

If a chat alias is not yet bound, bind it once from `chatctl chat list` output:
`chatctl chat alias <name> --account <acct> --conv <conversation-id>`.

## Step 3 — decide: split, or not

Only split when the task has **two genuinely independent angles**. Two
sub-questions where B needs A's answer are not independent — splitting them runs
B blind, and the parallelism is a lie. In that case ask one chat, or ask
sequentially; do not force a split.

Good split: "technical pros" to one, "costs & maintenance" to the other.
Bad split: "define the terms" to one, "apply those terms" to the other.

## Step 4 — run it

Send two independent sub-questions in parallel and (optionally) have a third
chat merge the answers. Supply the sub-questions explicitly — do not make
`chatctl` guess how to divide the big question:

```bash
ssh hermes-m1 "chatctl split \
  --question 'THE ORIGINAL BIG QUESTION, for the synthesis context' \
  --account-a WGonzo1 --tab-a greeting-exchange \
  --question-a 'FIRST independent sub-question' \
  --account-b WGonzo2 --tab-b begruessung \
  --question-b 'SECOND independent sub-question' \
  --synth-account WGonzo1 --synth-tab greeting-exchange \
  --json-out /tmp/job.json"
```

- Drop the `--synth-*` flags if you only want both raw answers, not a merge.
- `chatctl` sends nothing until **both** targets resolve — a bad target refuses
  the whole job and touches no conversation. That is the guarantee; rely on it.
- To just send to one chat instead, use `chatctl send --account <a> --tab <t>
  --wait "…"` and `chatctl read`.

## Step 5 — read the result honestly

- **Exit 0**: both parts (and the synthesis, if requested) succeeded.
- **Non-zero exit**: something did not complete. `chatctl` prints a per-part
  SUMMARY — report it as-is. Do **not** present a partial result as if it were
  complete.
- If a part failed, the synthesis is **skipped by default** (a merge of one of
  two analyses reads exactly like a full answer and misleads). Only pass
  `--allow-partial-synthesis` if the user explicitly accepts a one-sided merge;
  the synthesis is then required to declare what is missing.
- Exit codes: `0` ok · `4` no such target · `5` ambiguous/duplicate · `6` a
  guard refused · `7` not logged in / bot check (needs the user) · `8` timeout.

## When something breaks

Run the diagnostic and report what it says — don't improvise:

```bash
ssh hermes-m1 "chatctl inspect --account <alias> --tab <chat>"
```

If selector chains show `fallback` or `missing` on a real chat page, ChatGPT
changed its UI and `chatctl`'s selectors need updating (see the repo's
`docs/SELECTORS.md`). That is a maintenance task on `chatctl`, not something to
hack around from here.

## Adapting to a different setup

Nothing above is specific to these two accounts except the names. For a
different machine or different accounts, change the host (`ssh <host>`), the
account aliases (`--account-a/-b`) and the chat aliases (`--tab-a/-b`) — all of
which `chatctl account list` and `chatctl chat aliases` will tell you. The rest
of the workflow is identical.
