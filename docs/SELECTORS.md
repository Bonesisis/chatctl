# Selectors: the fragile part

Everything in this project is stable except this file's subject matter. ChatGPT
is a web app under active development; its DOM changes without notice and
without any compatibility promise. **Selector drift is the most likely reason
`chatctl` will break.**

The design accepts that instead of pretending otherwise.

## How selectors are handled

All selectors live in `config/default.selectors.json` as ordered **fallback
chains**:

```json
"composer": [
  "#prompt-textarea",
  "div[contenteditable='true'][id='prompt-textarea']",
  "form div[contenteditable='true']",
  "textarea[data-id='root']"
]
```

`resolveChain()` tries them in order and reports **which one matched**:

| Result | Meaning |
|---|---|
| `primary` | index 0 matched — healthy |
| `fallback` | index > 0 matched — **the UI moved; fix this before it breaks** |
| `missing` | nothing matched — broken now |

`chatctl inspect` prints this per chain. A `fallback` is an early warning: the
feature still works, but the selector you actually rely on has already changed.

Drift is only meaningful on a real chat surface. On a login wall or a bot check
the chat selectors are *expected* to miss, and `inspect` says so rather than
reporting false drift.

## Repairing a broken chain

1. Reproduce and see which chain is affected:

   ```bash
   chatctl inspect --account work --tab projekt1
   ```

2. Find the new selector in the browser. The account's window is a normal
   Chrome — open DevTools and inspect the element yourself.

3. Prefer, in this order:
   - a `data-testid` attribute
   - a stable semantic attribute (`data-message-author-role`, `aria-label`)
   - an `id`
   - structural CSS — last resort, breaks most easily

4. Put the **new** selector at the front of the chain and keep the old ones
   behind it. Old entries cost nothing and keep older ChatGPT versions working.

5. Bump `version` and update `verifiedAt` in the file.

6. Test without rebuilding by overriding locally: copy the file to
   `~/.chatctl/selectors.json` and edit it there. That file fully replaces the
   packaged one, so you can fix a broken install immediately.

7. Run `npm run test` — `tests/config.schema.test.ts` verifies every shipped
   selector is parsable CSS and that load-bearing chains keep a fallback.

## Chain inventory

| Chain | Used by | Criticality | Notes |
|---|---|---|---|
| `composer` | `send`, guard G7 | **critical** | A ProseMirror `contenteditable`, not a `textarea`. |
| `sendButton` | `send` | **critical** | The generic fallback `form button[type=submit]` matches many buttons on a logged-out page — meaningful only when G7 passed. |
| `stopButton` | G9, streaming detection | high | Its presence is how "a response is in flight" is known. |
| `threadRoot` | guard G7 | high | Falls back to `main`, which is very broad but reliable. |
| `anyMessage` | message snapshots | high | `[data-message-author-role]` has been stable for a long time. |
| `assistantMessage` / `userMessage` | `read`, send confirmation | **critical** | Attribute-based, the most durable thing in the ChatGPT DOM so far. |
| `messageContent` | text extraction | medium | Ends with `:scope`, so it always resolves. |
| `loginWall` | G7, identity fallback | medium | False negatives cause a confusing `E_PAGE_SHAPE_INVALID` instead of a clear `E_NOT_LOGGED_IN`. |
| `botCheck` | G7 | medium | Cloudflare markers. Only detected — never worked around. |
| `modelSwitcherButton` | `model show` | low | Experimental. |
| `modelSwitcherItem` | `model set` (M6) | low | Not implemented. |
| `accountMenuButton` | identity DOM fallback | low | `accounts-profile-button` since 2026-09. Rarely yields an email. |

## Timings

```json
"timings": {
  "domReadyMs": 8000,
  "streamQuietMs": 1200,
  "streamPollMs": 250,
  "defaultReadTimeoutMs": 180000
}
```

`streamQuietMs` is the sensitive one. A response counts as finished when the
stop button is gone **and** the text has not changed for this long. Both
conditions are required: the button can vanish a beat before the last tokens
arrive, and text can stall mid-stream on a slow connection. Too low truncates
answers; too high just adds latency. When in doubt, raise it.

## Model switching — why it is not implemented

Two mechanisms exist, with very different stability.

### 1. `?model=<slug>` on a new chat — relatively stable

Open `https://chatgpt.com/?model=<slug>` and the new conversation starts on that
model.

- Works only **before** the first message.
- Slugs track OpenAI's lineup and change with it.
- No DOM dependency, so it survives UI redesigns.

### 2. The in-page model dropdown — fragile

Click `modelSwitcherButton`, then a `modelSwitcherItem`.

Why this is not shipped as if it were reliable:

- It is a headless-UI popover whose structure and test ids have changed
  repeatedly.
- The entries depend on the account's plan, so there is no fixed list to assert
  against.
- Entries are localised, so text matching is unreliable.
- **A misclick silently selects a different model.** That failure is invisible:
  no error, just a different answer than you asked for.

That last point is why it stays behind a flag. A tool whose premise is
"never act on the wrong target" should not ship a feature that can silently act
on the wrong model.

`chatctl model show` (read-only) is implemented. `chatctl model set` exits 9
until mechanism 1 is implemented and mechanism 2 has been verified against a
stable selector set. See [ROADMAP.md](ROADMAP.md), M6.

## Verified findings, 2026-09-24 (selectors v2)

Checked against Chrome 153 and a live, signed-in chatgpt.com session:

| Chain | Finding |
|---|---|
| `composer` | `#prompt-textarea` still correct. |
| `sendButton` | `[data-testid='send-button']` correct, `aria-label="Send prompt"`, `type=submit` — **but it only exists once the composer holds text.** An empty composer shows plus/dictation/voice buttons instead. Its absence there is state, not drift. |
| `threadRoot` | The old `main div.flex.flex-col.text-sm` no longer matches. Real structure is `main > div[role=presentation] > div#thread`, so **`#thread`** is now the primary. |
| `accountMenuButton` | Renamed: **`accounts-profile-button`**, not `profile-button`. |
| `modelSwitcherButton` | Absent on this account entirely (the header shows "Compare plans"). The model switcher is **plan-dependent**, so its absence is not necessarily drift. |
| Code blocks | Now rendered by **CodeMirror** (`pre.cm-content > code`, highlighting via its own span classes). |

Two reporting concepts came out of this and are encoded in the config:

- **`conditional`** — chains whose absence is normal (`sendButton` on an empty
  composer, `anyMessage` in an empty thread, `loginWall` when logged in).
  `chatctl inspect` shows these as `absent`, not `missing`.
- **`scoped`** — chains only meaningful relative to a message node
  (`messageContent`). Resolving them against the page is meaningless, so
  diagnostics skip them.

Both exist for one reason: a report that cries wolf teaches the reader to ignore
it, and then the one real breakage goes unnoticed.

## Code block languages are not recoverable

ChatGPT's CodeMirror code blocks carry **no language marker at all** — no
`language-*` class, no data attribute, no visible label. This was verified by
walking every attribute of every element in a message.

So `extractText()` emits bare fences:

    ```
    def fizzbuzz(n):
        ...
    ```

Content, newlines and indentation are preserved correctly; only the language tag
is missing. The `language-*` lookup stays in the code because it costs nothing
and would work again if that changes.


## Verified findings, 2026-10-11 (selectors v3)

ChatGPT shipped a large redesign between late September and mid-October 2026.
Checked against Chrome 154 on a live signed-in session:

| What | Change |
|---|---|
| `data-testid` hooks | **almost entirely removed** — only two unrelated ones remain page-wide |
| Composer | `#prompt-textarea` gone; it is now a bare `.ProseMirror` contenteditable inside the form |
| Send button | `aria-label="Send"`, `type=submit` (was `data-testid='send-button'` / `"Send prompt"`) |
| Stop button | `aria-label="Stop"` (was `data-testid='stop-button'`) |
| Messages | `[data-message-author-role]` gone. A turn is `[data-turn-key]` (UUID); the user text is `[data-user-message-bubble]`; the assistant text is `[data-markdown-text-style]` |
| Profile button | `aria-label="Open profile menu"` (was `accounts-profile-button`) |

v3 puts these first and keeps the old selectors as fallbacks. `chatctl inspect`
on WGonzo1 reports every chain `primary` again, and send/read/split work.

### Two timing fixes the redesign forced

The new SPA mounts the composer a beat *after* the conversation id appears in
the URL, and the send button a beat after the first keystroke. Two single-shot
checks that used to pass now lost that race:

- `openChat` verified page shape once, immediately after the URL matched, and
  closed the tab when the composer was not yet there. It now **polls** for the
  shape up to `domReadyMs`, breaking out early only on a login wall or bot check.
- `send`'s click-the-send-button step checked once. It now polls for the button,
  and if none is ever found, **falls back to pressing Enter** — safe only because
  the post-send check already verifies the message actually appeared.

### Known unsupported: voice-forward composer variant

ChatGPT runs per-account A/B experiments. The account behind `WGonzo2`
(a consumer login) is on a composer variant with **no locatable send button at
all** — its footer offers only "Add files", "Dictate" and "Start Voice" — and
where **Enter does not submit**. chatctl cannot drive send on that variant and
fails cleanly with `E_SEND_UNCONFIRMED` rather than clicking an unidentified
control. This is deliberate: guessing at an unlabeled icon button is exactly the
blind action the tool refuses. The same conversations are fully driveable from
an account on the standard variant (`WGonzo1` here). If your main account lands
on the voice variant, there is no reliable automation path until it rotates back
or exposes a labelled send control.

## Text extraction is best-effort

`extractText()` walks the message DOM and reconstructs:

- fenced code blocks with their language, from `pre > code`
- paragraph and list-item line breaks
- `aria-hidden` elements and buttons removed ("Copy code" is UI, not content)

It does **not** faithfully reproduce nested lists, tables or inline formatting.
If you need exact structure, use `--raw-html` and parse it yourself. This
limitation is deliberate: a half-correct Markdown converter that looks right is
worse than an honest one that says what it guarantees.
