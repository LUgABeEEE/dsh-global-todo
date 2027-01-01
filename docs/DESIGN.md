# Design

This document records what the plugin is made of and, more usefully, **what it
deliberately is not**. The rejected alternatives are the interesting part: each one
looked reasonable and was dropped for a reason worth keeping.

## The record

One todo is one plain JSON object. No class instance, no `Date`, no `undefined` —
so the file stays readable, hand-editable and diffable.

| Field | Type | Notes |
|---|---|---|
| `id` | string | `t-` + 8 hex; unique within the file |
| `title` | string | 1–200 characters, trimmed |
| `description` | string | up to 10 000 characters, Markdown-ish plain text |
| `status` | `open` \| `doing` \| `done` \| `cancelled` \| `archived` | `doing` means someone is on it; `archived` keeps the record out of the active view without deleting it |
| `priority` | `low` \| `normal` \| `high` \| `urgent` | `urgent` was added in front of the first three; `normal` stays the default |
| `dueAt` | ISO-8601 string \| `null` | canonicalised to UTC on write |
| `tags` | string[] | ≤ 20, each ≤ 32, de-duplicated case-insensitively |
| `links` | `{ kind: 'url' \| 'file' \| 'image', value, title }[]` | documents, addresses and images |
| `createdAt` | epoch ms | **written once, never rewritten** |
| `updatedAt` | epoch ms | last accepted change |
| `createdBy` | `human` \| `agent` | which side added it |
| `updatedBy` | `human` \| `agent` | which side changed it last |
| `doneAt` | epoch ms \| `null` | set on `done`, cleared on leaving `done` |
| `sessionId` | string | the conversation this todo owns; `''` until handed off |
| `originDir` | string | the working directory it was written from; resolves a hand-off's cwd |
| `originSessionId` | string | the conversation that wrote it; the panel groups by this |
| `lastDispatch` | `{ at, mode, ok, sessionId?, error? }` \| `null` | last hand-off, including its failure reason |
| `completion` | `{ at, by, summary, sessionId, artifacts }` \| `null` | what the finishing turn said and produced; cleared on reopen |
| `review` | `{ pending, at, by }` \| `null` | an agent's completion waiting for a person (*Done is a claim, from either door*) |
| `notes` | `{ at, by, text }[]` | append-only progress notes, capped at `LIMITS.notes` |
| `activity` | `{ at, by, kind, summary? }[]` | trimmed to `activityLimit` (default 50) |

The activity kinds are `created`, `updated`, `status`, `done`, `reopened`, `linked`,
`unlinked`, `dispatched`, `dispatch-failed`, `noted`, `completed`.

## Done is a claim, from either door

An agent "finishes" work in two places, and both are only claims. `global_todo_done` — or a status
change to `done` through `applyPatch` — is the model saying so. The dispatch watcher (*Finishing by
itself, without lying*) is the host inferring it from a clean `turn/end`. Either way `lib/model.js`
sets `review: { pending: true, at, by }` when the writer is an agent, and the record keeps that mark
until a person answers: `reviewTodo` clears it and records the person in the activity trail, or
sending it back returns the todo to `open` with `doneAt` and `completion` cleared and everything
else intact.

Why one gate instead of trusting the better-evidenced path: a single wrong `done` makes the list
worthless, and the two paths differ in how much evidence they carry, not in who is entitled to
decide. The mirror matters as much — a person's own click never sets the mark, because marking your
own work as unconfirmed would be noise. The badge means exactly one thing: *an agent said finished,
no person has answered yet.*

It is one function, not a convention. The panel's done button, `global_todo_done`, a bulk complete
and the watcher all go through the same service path, so no writer can opt out of the gate.

**Answered as a weekly batch, not as a per-record duty.** Measured on this machine's own list on
2026-12-02: 21 claims waited for a word, up to three weeks, and *none* had ever been answered one at
a time. So the weekly report carries the queue itself (`review.items`, oldest first) and one
`POST /review-all` answers all of it in a single write — one look, one button, empty again. Two
consequences follow: the retention sweep leaves an unanswered claim alone (`purgeFinished`), because
deleting the question is not the same as deleting finished work; and confirming never changes the
status, it only takes the record off the queue, so a batch answer cannot hide work that was not done.

## Storage

```
$DSH_HOME/global-todo/todos.json     ← { version: 2, todos: [ … ], trash: [ … ] }
```

- **Atomic writes**: payload goes to `todos.json.<pid>.<ts>.tmp`, is flushed with
  `fsync`, then `rename()`d over the target. A crash leaves either the old file or the
  new one, never half of either.
- **Serialized updates**: every mutation runs through one promise chain **and** one lock file, so
  a read-modify-write can never clobber another one — not from a tool, not from the panel, and not
  from a second Host process (`Serializing two processes, not two callers`). A rejected write does
  not wedge either layer.
- **Tolerant loads**: a record without an `id` or a `title` is dropped, an unreadable
  attachment is dropped, and an unknown `status` falls back to `open`. The rest of the
  list survives.
- **Loud failures**: unparseable JSON, or a `version` newer than this plugin understands,
  raises `store-corrupt` and **refuses to write**. Silently starting over would destroy the
  only copy of the user's list.
- **`trash` is part of the document, not a side file**: every removal appends
  `{ id, at, by }` and every load reads it back. It travels with the list because a deletion
  that does not travel is a deletion the other machine never learns about (`One list, several
  machines`). It is bounded (a year, 5000 entries) so a script that deletes in a loop cannot grow
  the file without limit.
- **`SCHEMA_VERSION` is 2, and there is still no migration code.** A version-1 document loads
  unchanged — it simply has no deletions to replay — and the first write upgrades it. A version-3
  document is refused, which is deliberate: the alternative is a plugin that writes back a shape it
  only half understands. (The flip side, stated where a user will hit it: a 0.20.0 host refuses a
  0.21.0 file, loudly, instead of silently dropping the tombstones.)

## Serializing two processes, not two callers

One promise chain serializes writers **inside** a process. It says nothing about a second one, and
a second one is normal: the Web panel running while a desktop or CLI session uses the same profile,
or one store on a synced folder opened from two machines. Each process reads the whole list, edits
its copy, renames it back — so the slower writer's `rename` erases the faster one's change while
both calls report success. That is the worst shape a bug can have: silent, plausible, and only
visible later as "my todo vanished".

The fix is one sibling file, `todos.json.lock`, taken with `open(path, 'wx')` before the read and
released after the rename. `O_EXCL` is the portable test-and-set: atomic on POSIX and on NTFS,
needs no dependency, and, unlike `flock`, exists in Node. The file is closed immediately after the
claim is written — a held handle would make it undeletable on Windows, which is exactly the class of
bug that cost this plugin two releases.

The claim inside the file is what makes a crashed writer recoverable:

| Field | Why |
|---|---|
| `pid` + `host` | "is the holder still alive?" — `process.kill(pid, 0)` answers it on the same host |
| `token` | a lock that was declared abandoned and retaken is not deleted by its previous owner |
| `at` | for the log line when a stale lock is reaped |

Takeover is deliberately conservative: **on the same host only a dead pid justifies stealing**,
because a pid is stronger evidence than a timestamp. Across hosts there is no pid to ask, so age
(30 s) decides — which is the one honest caveat of a file lock on a NAS: keep the clocks close, or
accept that a writer stalled for half a minute can be presumed gone. Waiters retry with jittered
backoff and, after five seconds, fail with `store-busy` (HTTP 503). Failing loudly is the point: a
mutation that returns success has to have happened.

What this does **not** cover, stated plainly: an older plugin version that does not take the lock, a
hand edit in an editor, and a sync client writing at an arbitrary moment. Those remain "last writer
wins" — the difference is that the panel now names the change (`externalChanges`) instead of
pretending it never happened.

## One list, several machines

Two machines need the same list. The tempting answer is one file on a NAS with `storePath` pointed at
it, and it fails in three ways that only show up later: every panel read becomes a network round trip
(the list is a 1.5 MB parse), a disconnected laptop cannot open its own todos, and a stale cifs mount
does not fail — it waits, so the page waits too. The store stays local. Machines meet at a **hub
document** instead, and the fold that combines them is `lib/replica.js`. The directory comes from
`settings.json` (the panel's 设置 → 多端同步) with `config.sync.dir` as the deployment default for a
headless install — a path, per machine, read through a getter so a change takes effect without a
restart and without a captured value writing to yesterday's share.

Three facts make a copy safe to fold back:

1. **A delete leaves a mark.** `remove` used to drop the record and nothing else, so the next copy
   from a machine that still had it put it back — the deleting side had no way to say "this is
   gone, and I mean it". Tombstones fix it, and they are why `trash` is part of the export.
2. **`updatedAt` decides, per record.** Two machines editing different todos is the common case and
   needs no dialogue. Two editing *the same* todo is rare, and no prompt can answer "which of these
   two edits did you mean?" — so the later write wins. Equal millisecond stamps compare canonical
   JSON, which is arbitrary but *stable*, and stability is all a tie-break needs to be.
3. **Numbering is a function of the set.** `seq` is what people quote ("把 #42 交给 Agent"). Two
   machines offline at once would both hand out #332; `assignSequence` numbers from the records
   (createdAt, then id), so both sides renumber the same collision identically without talking.

Those three give the fold its properties: **commutative** (order of machines does not matter),
**associative** (three machines, any grouping), **idempotent** (a retried sync is not a second
edit). That is what lets the sync be "read both, fold, write both" with no three-way merge and no
server.

The rejected alternatives, and why:

| Alternative | Why not |
|---|---|
| One store file on a share | every read is a network call; offline is fatal; a stale mount hangs requests |
| An HTTP hub (one machine serves the list) | needs auth for a surface that has none today, and the laptop goes dark with the host |
| Git as the transport, with merges by the plugin | history is nice; `pull --rebase` on a JSON file is a conflict, not a merge — the fold has to exist first |
| Field-level merge (per-field timestamps) | every mutator would have to stamp every field; the common case does not need it |

Two guards worth naming, because both were learned the hard way elsewhere:

- **The share is never created by the plugin.** If the parent directory is missing it answers
  `sync-unavailable`. `mkdir -p` on an unmounted mount point creates an empty local directory, and
  then both machines write happily and look healthy while syncing nothing.
- **The hub write is locked and re-read under the lock.** Two machines syncing in the same second
  would otherwise each write a document computed from the copy they read.

## The panel owns its own scroll

A list longer than the slot must scroll **inside** the panel: the header and toolbar stay put, and
the rows move. That sounds obvious and was broken for two releases, because a flex column does not
do it by default.

- **The bug.** `.gt-inner` is a flex item (`flex: 1`) of `.gt-root`. A flex item's default
  `min-height` is `auto`, so the column refused to shrink below its content: with a long list it
  measured **2236px inside a 680px slot**, `.gt-groups` therefore never had a scroll range, and the
  host's own overflow clipped everything below the fold. Measured proof: a wheel over the list left
  `scrollTop` at **0**.
- **The fix is two declarations**: `.gt-inner { min-height: 0 }` (let the column shrink) and
  `.gt-root { overflow: hidden }` (the panel clips, so the list is the only scroll owner). After:
  `.gt-groups` is 480px of viewport over a 2036px list, and a wheel moves it 0 → 800.
- **Why it shipped.** Every screenshot in this repository is a server-rendered preview: no layout
  engine, no wheel, no scrollbar. A static image cannot show that a list is stuck at the top. So the
  render check now asserts the three declarations that make the contract
  (`overflow: hidden` on the panel, `min-height: 0` on the column, `overflow: auto` on the list),
  and anything about scrolling, focus or hover has to be measured with a real browser instead of
  looked at.

## Reading the conversation back

Handing work over used to be one-way: the panel knew a conversation was bound, and nothing about
what came of it. The read-back closes that loop with the cheapest mechanism available.

- **Where the text comes from.** The plugin already listens on `session/event`; every
  `assistant/message` also updates a bounded cache (200 sessions, 400 characters each). Nothing is
  read from disk per row and nothing is persisted — a stale tail is better than a slow panel, and
  the panel says when it is dormant.
- **Why not read the session log on demand.** Opening a row is the most common click in the panel.
  A per-row disk read would make it wait on I/O, and a conversation that the Host had unloaded
  answers nothing anyway.
- **The route is separate** (`GET /session?id=`): `/list` is polled, a tail is not, and folding
  them together would read every session on every poll. A missing tail is a normal answer, not an
  error.
- **What the person sees:** 会话在跑 / 会话已休眠, the last thing it said (three lines, full text in
  the tooltip), and a button that opens that conversation.

## The sentence an item came from

A captured todo is somebody's summary of what a person said, which is exactly the step where
meaning drifts. So capture now carries `evidence`: the sentence, quoted verbatim, at most 300
characters, stored on the record and shown under 「原话」 in the detail (a quiet blockquote, not a
badge — it is reference material, not a status).

- The capture prompt asks for it in as many words: quote, do not paraphrase.
- A todo the person typed themselves has no evidence, and that is not an error — the field is
  empty rather than absent, so the panel never has to guess.
- Too long is refused, like every other text field: evidence that is not the sentence is not
  evidence.

## A plan inside the todo

A todo is one line, but the work behind it is often five steps. Rather than grow a second object
(a "project", a "plan file"), a todo may carry `steps[]` — text plus a tick, order is the plan.

- **Why inside the todo:** the dispatch prompt is the product here. Handing an agent "ship the
  plugin" is a paragraph; handing it "1. 对齐版本号 2. 跑 verify 3. 打 tag 4. 补截图" is a plan it
  can execute and report against. The steps are also what a person reviews afterwards.
- **Shape:** `{ text, done }`, capped at `LIMITS.steps` (20) and 200 characters per step. Strings
  are accepted wherever an array of steps is (create, agent tools) so a caller never has to spell
  out `{ done: false }`; a blank line is a typo, not a step, and a plan longer than the cap is
  refused rather than truncated — twenty steps means the todo should have been split.
- **Replacement, not patching:** `steps` travels as a whole array through `applyPatch`, the same
  rule as `links`. Toggling one tick is a client-side rewrite of the array, which keeps one write
  path and one validation.
- **Where it shows:** the row's metadata gets `步骤 2/4` (progress without opening anything), the
  detail renders the ticks, the panel's add form takes one step per line, and the dispatch prompt
  numbers them with `[已完成]` on the ones already behind us.

## On a wide window, the detail stands beside the list

Expanding a row inline is right on a narrow window and wrong on a wide one: the list jumps, the
row you were reading slides away, and the rest of the screen sits empty. When the panel itself is
at least 960px wide, the open row's detail is lifted out of the flow into a card at the panel's
right edge; only the list gives way (the header and toolbar keep full width), and the list gets
360px of right padding equal to the card. The breakpoint follows the **panel's** measured width,
not the viewport: the slot is ~265px narrower than the window, so a viewport query opened the
two-column layout while the panel still had no room for it. This is a CSS-only override over
unchanged markup (`.gt-root[data-wide]` / `[data-wide-detail]`) precisely so there is still
exactly one detail implementation — a second render path for wide screens would drift from the
inline one at the first field change.

### Why the card is `position: fixed` and not `sticky`

Three ways to do this were tried; only one survives the host's layout.

1. **`position: sticky`** — the card is a child of the row, so sticky is bounded by the row's
   box: it never leaves the 72–94px tall item. Moving the card out of the row would mean a second
   detail render path.
2. **`position: absolute` inside a positioned wrapper around the list** — measured on
   2026-10-20: at 1440 the card came out **348 × 3051px**, at 1280 **348 × 3203px**. The card
   stretched to the full height of the list's *content* and scrolled away with the page. Reason:
   **the scrolling ancestor of this panel is the host page, not `.gt-groups`** — the panel is a
   column in someone else's scroller, so `.gt-groups` never scrolls and an absolutely positioned
   box is bracketed by the whole content column instead of the visible area.
3. **`container-type: inline-size` + container queries** — wanted, because the breakpoint would
   then be CSS. But inline-size containment applies `contain: layout`, which makes the panel the
   containing block for `position: fixed` descendants. The card (and the settings popover) would
   silently switch from viewport-anchored to panel-anchored and land in the wrong place.

So: **`position: fixed` plus one measurement of the panel and list boxes**, taken when a row
opens and again on resize (and on a `ResizeObserver` of the column, because collapsing the host
sidebar changes the panel's width without a window resize). The measured values land in
`--gt-detail-top/right/bottom`; the CSS fallbacks assume the centred 1040px column, which is what
the static previews render.

### Changing this safely

- Keep **one** detail implementation: if a change needs different markup for wide screens, it is
  the wrong change.
- Keep the breakpoint on the **panel** width (960px). A viewport media query was already shipped
  once and put a 360px card over a 416px list at 1100.
- Never let the card cover the list: it is `.gt-groups` padding that reserves the room, and the
  two numbers (360 padding / 348 card + 12 gap) have to move together.
- Verify in the real GUI, not the preview, at **1440 / 1280 / 1100**: the card must be ≈348px wide,
  the list must end before it, and the open row must stay visible next to it. `node
  tools/preview.mjs --width=1280` now answers the panel's measurement, so the narrow/wide branch
  can be rendered without a browser session — but the card's *anchoring* still needs a real
  layout, because the harness cannot reproduce the host's scroll container.

## On a phone the panel is a touch surface, and it says so by width

The phone page of DSH Mobile renders this panel in its `main` slot at viewport width, above a
56px "back to the conversation" bar, and states plainly that it does not rearrange third-party
plugin layouts. So the panel carries its own phone layout, and the signal is the **panel's
measured width**: `data-mobile` is set at 600px or less, next to the existing `data-wide` (960)
and `data-wide-detail`. No user-agent sniffing, no viewport media query — a desktop window
dragged narrow gets the same treatment as a phone, which is what a narrow desktop wants too.

What changes below 600px, and why each item is not cosmetic:

- **Controls and inputs become 44px — and the target is measured, not declared.** The desktop
  sizes are 28–32px, which is a mouse target. The round checkbox stays *visually* 24px and grows
  only its hit area through a pseudo-element, or a list of todos would read as a column of giant
  circles. That pseudo-element is exactly what a stylesheet assertion cannot see, and on 2026-10-31
  a probe found four controls the CSS had been confidently describing as fine: the search field was
  a 20px box inside a 44px frame (a thumb aimed at the frame missed the field), the attachment
  chips were 22px, the detail's segmented control was 29px, and the bare text buttons ("轮换
  token") were 20px. `npm run check:mobile` now walks the three phone views in a real browser and
  probes outward from each control's centre until the point stops resolving to it — the measurement
  a thumb makes, rather than a regex over the stylesheet. Deleting one of those fixes takes it from
  green to twelve named failures.
- **The header keeps one line, and the phone keeps two rows of toolbar.** The tagline is a
  desktop introduction; on a phone it was a full line of the first screen spent describing a list
  the sidebar entry already names, so `.gt-sub` steps out and the title shares its line with the
  add button (97px → 44px). Below it: the filter chips, one search row (the field plus batch
  selection, 选择), and the three group modes as a segmented row. The field takes what is left of
  its row; batch selection is the same control in both layouts — the desktop keeps it with the
  auto-collect switches, the phone moves it into the search row, and it is hidden in the one place
  the other shows.
- **The three group modes stay on screen.** Grouping by workspace, time or priority level changes
  what the list *means*, so leaving it behind a native `<select>` put the one control that matters two
  taps away. At phone widths the three tabs fit across a row of their own (the desktop tabs are
  the same control; the `<select>` only ever existed for widths where they did not fit), and the
  row sits **outside the fold**, so it stays put while the search line collapses.
- **"Workspace" means the directory the work was written in.** The group header is the last
  segment of `originDir` (falling back to `sessionDir`, because a conversation may have been
  unloaded since), with the full path in the header's tooltip; todos with neither land in 手动添加,
  where a hand-written record belongs. A workspace group never auto-collapses: it is a header the
  reader asked for, and folding it would hide most of the list. The exemption action ("免打扰")
  keys on the same directory, which is what makes it a per-workspace switch.
- **The dispatch summary and the batch/auto-collect switches leave the phone toolbar for the
  settings sheet.** 交给, 上下文 and the auto-collect switch with its idle-minutes field were
  three more 44px rows on a phone. They are hidden below 600px and both moved into 设置: one group
  renders the same context fields (`.gt-context-fields`, one function, so the desktop popover and
  the sheet cannot drift), and one group carries the auto-collect switch plus the idle window,
  writing immediately the way the toolbar switch always did. On the 390px preview this took the
  toolbar from 204px to its three purposeful rows (148px) and the first card from 393px to 337px.
- **Scrolling down folds the search row.** It is the one row between the reader and the list that
  is not needed while reading, so moving down folds it; the chips and the group modes stay, and
  the first upward flick — or reaching the top — unfolds it. Geometry on the 390px preview: the
  toolbar goes 148px → 106px and the list gains ~42px of height.
- **The fold is smoothed rather than merely toggled.** One curve and one duration carry the whole
  gesture (220ms, `cubic-bezier(.22,.61,.36,1)`, repeated rather than named because the bundle
  rejects an unknown CSS custom property the way it rejects an unknown theme token), so the
  toolbar height and the rows move together instead of each picking its own timing; the folded row leaves the tab order
  only after it has finished collapsing, because a zero-height input still takes focus. The
  decision lives in `lib/client.js` and reads the list's own `scrollTop` — the panel is a slot and
  the page around it may not scroll at all. It also refuses to fold while a control inside the
  toolbar has focus (folding the field somebody is typing in would lose the caret) or 上下文 is
  open (its details hang off the row being folded).

  What actually stopped the shake was three filters, in this order of importance:

  1. **The gesture is measured from the extreme it came from, not per event.** A resting thumb
     reports a few pixels back and forth forever; `deepest - top` (unfold at 48px) and
     `top - highest` (fold at 80px) stay near zero for that, while a flick keeps going one way.
     A per-event rule is what let a wobble toggle the header.
  2. **The fold waits until the reader is past the chrome it removes** (110px, because the
     collapsed search row is ~52px). Folding earlier pulls the list's box above the viewport,
     where the browser's scroll compensation hits 0 and the content jumps.
  3. **After a flip the gesture is deaf for one animation (300ms).** The fold moves the list's
     box, the browser compensates the offset to keep the content still under the finger (scroll
     anchoring, ~52px here), and that compensation arrives as a scroll in the opposite direction
     — acting on it folds, unfolds, folds. The extreme is re-read once the window closes.
- **The fold simplifies the rows as well.** With the chrome away the list is for scanning, so
  every card keeps its title on one line and only the signals that change what to do next — a
  deadline (`.gt-due`), a priority (`.gt-level`), a review badge (`.gt-review`), a completion
  time (`.gt-completed`). The attachment chips are the tallest thing a row can lose, so they
  collapse and fade (max-height + opacity) instead of vanishing; the rest of what goes — the
  "n minutes ago" stamp, step progress, tags, note counts, session state — is text, which reads
  as a change of content rather than as an object disappearing. The row a reader has opened is
  exempt (`:not([data-open="1"])`): that is the one being read, and folding it would hide the
  content they tapped for. Measured on the 390px preview, three rows of 66 / 230 / 113px become
  66 / 66 / 66px.
- **The filter chips scroll sideways.** There are up to eight chips (archived, inbox and review
  appear only when they have counts); at 390px the tail was clipped with no way to reach it,
  because the strip was `nowrap` inside a wrapping row. `overflow-x: auto` on a single row keeps
  every filter reachable, and the chips keep a row of their own instead of wrapping.
- **The row's hand-off collapses to its icon.** The label inside `.gt-actions` was taking ~140px
  of a ~340px card, which pushed every meta item onto its own line — the row grew to ~250px for
  four facts. With the icon the body keeps ~220px, meta packs two or three per line, and the
  creator attribution (`.gt-meta-by`), the least actionable item, steps out of the row and stays
  in the detail.
- **Desktop-only affordances disappear rather than shrink.** The `/` hint and the keyboard table
  keycaps are noise without a keyboard; the working-directory path moves into 上下文, which is
  where its full value already lived.
- **The bottom padding yields to the safe area.** The panel is its own scroll container, so the
  shell's top inset does not reach the end of this list; `env(safe-area-inset-bottom)` does. The
  toast is re-anchored for the same reason.
- **Type follows the shell's variable.** DSH Mobile sets `--dsh-content-font-size` on `<body>`
  from its text-size setting and forces ≥16px on inputs. The phone layout sizes its own type from
  that variable (falling back to 15px where it does not exist), so the panel moves with the page
  instead of staying at desktop sizes while only the inputs grow.

This is one detail implementation, still: the inline detail is what a phone gets (there is no
room for a 348px card below 960), and every rule is CSS over the same markup except three stable
hooks — `data-mobile`, the wrapped `.gt-btn-label` (so the label can collapse), and the
`.gt-meta-by` / `.gt-chip-dir` classes (so CSS can hide a fact without JS deciding per row).
The settings dialog is the one place layout is chosen in JS: below 600px it is anchored to both
edges with the measured top kept, because a fixed 360px card in a 390px viewport clipped both
sides.

**The baseline is a fixed instant, not `Date.now()`.** The fixture used to be rendered against
the clock, so "今天到期" became "截止 11-01 07:18" overnight and every committed screenshot drifted
while the CSS stood still — a diff that always moves hides the one that matters. `NOW` is now a
constant (2026-10-30T15:00Z), and two runs produce byte-identical PNGs.

### Proving it without a phone

`tools/preview.mjs` renders the real client half with a hand-written hook runtime and no browser.
The panel measures itself through `getBoundingClientRect`, which a static page cannot answer — so
the harness answers it when a width is asked for: every ref gets a layout stub whose width is the
requested one. `--width=390` therefore renders the actual phone branch, and `--mobile` writes that
set into `preview/mobile/`. `npm run check:render` asserts the mobile structure on every verify
(the branch was taken, the hooks exist, the 44px / safe-area / text-size rules are still present,
the header stays on one line, the search field keeps sharing its row with the group selector, and
the compact switch plus its fold, row-simplification and tab-order rules are still in place, and
the settings sheet renders the dispatch context and the auto-collect idle field), and
`npm run screenshots:mobile` photographs it at 390×844 into `docs/screenshots/mobile/`.

It still cannot prove scrolling, focus, IME behaviour or how a real WebView lays out
`env(safe-area-inset-*)`; those need the device. That now includes the fold gesture itself: the
fixture's refs are layout stubs without event plumbing, so what `check:render` pins is the switch
(`data-compact`) and the rules that read it — the fold, the thresholds, the tab-order removal and
the restore all have to be felt on a phone.
## A shared file changes without asking

The list is deliberately portable — a notes repo, a synced folder, a NAS — so another machine
writing the same file is a normal event. It must not be a silent one either: the store keeps a
`mtimeMs:size` fingerprint of the file as it last read or wrote it, and a read that disagrees
means somebody else changed it. That is counted once per change (not once per poll, which would
be noise) and exported through `describe()` as `externalChanges` / `lastExternalAt`; the panel
turns a new count into a one-line notice. `store.read` still trusts a file that parses, because
**this process** has no way to merge two writers' intent — but the person can now see that it
happened instead of discovering it a day later.
## An external door with a waiting room

Ingest is the only entrance a person did not open in a conversation, so it is closed by default:
`ingestEnabled` must be true and `ingestToken` must match (compared over SHA-256 digests, in
constant time), and `/health` reports only `tokenSet`. Every item names a source kind and a
confidence; a kind outside the whitelist is refused rather than filed as "unknown". Below
`ingestConfirmBelow` the record is created with the `inbox` tag — it exists, but it is not on the
list until a person confirms it. Confirming removes the tag, discarding archives the record, and a
weekly sweep archives what nobody touched in seven days. Provenance survives as a `source:<kind>`
tag, because "where did this come from" is the first question a surprised person asks.
## Attachments: references, not uploads

An attachment is either an address (`http`/`https`) or an absolute path. Rules:

- a bare string is classified by content (`http(s)://` → address, otherwise document);
- documents must be absolute — a relative path would resolve differently in every session;
- URLs with `user:password@` are refused outright (they would persist a secret into the
  list, the activity trail and every dispatch prompt);
- with `requireExistingFiles: true`, a document that is not on disk yet is refused;
- the title defaults to the host and path, or to the basename, so a row never shows a
  bare 200-character path.

**Rejected: copying bytes into an attachment store.** It was the obvious symmetry with
image attachments, and it is worse here. A copied document goes stale the moment someone
edits the original, doubles the storage, needs size and MIME limits, and still has to be
located by an agent that would rather read the real file. A reference has none of those
problems. The cost — a moved file leaves a dead path — is visible and repairable, unlike a
silently stale copy.

**Rejected: images only.** What people attach to a work item is a spec, a plan, a log or a
link, not a screenshot. Image support can be added later without changing the shape:
`kind: 'image'` alongside `url` and `file`.

## Dispatch

```mermaid
flowchart LR
  T[todo] --> A{mode}
  A -->|auto| B[bound session alive?]
  B -->|yes| C[send into that conversation]
  B -->|no| D[create a composed session]
  A -->|bound| C
  A -->|current| E[send to the caller's session]
  A -->|new| D
  D --> F[mount agent preset, attach to workspace, followup]
```

- The todo's prompt is built by `service.dispatchPrompt`: title, description, attachments
  with their kind, due time, tags, **the creation time** and the todo id, then one explicit
  instruction to mark it done with `global_todo_done`.
- New sessions are created through `ctx.root`, not through the plugin's own fiber, so
  disabling or updating the plugin does not tear down work it started.
- `setup` mounts the agent preset — without it the new session would have no tools and no
  system prompt, which is the failure mode that looks like "the agent ignored my todo".
- The message is a **content block array** (`[{ type: 'text', … }]`) with
  `source.kind = 'plugin:dsh-global-todo'`. A bare string here corrupts the session record.
- Every attempt is recorded on the todo, success or failure.

**Rejected: auto-running todos on a schedule.** Tempting, and it turns a human-owned list
into a job queue nobody asked for. A person decides when work starts; the plugin only makes
starting it cheap. Scheduled execution belongs in a scheduler plugin.

**Rejected: `agents.create` without a preset.** It looks simpler and produces a session
that can do nothing.

### Triage, the gate and the watchdog: rules before a model

> **This layer is not on `main`.** It shipped inside 0.23.0, was taken off in 0.23.1
> (`refactor: take the exploration layer off main`) because it turned a human-owned list into a
> queue with opinions about whose move it was, and the README kept describing it for two more
> releases — a user-facing lie this file is not repeating. What follows is the record of what was
> tried and why, not documentation of code you can read here.

`lib/triage.js`, `lib/gate.js` and `lib/watchdog.js` answer three questions about the same record —
who has to move, whether a hand-off is affordable, and whether a hand-off that started went
anywhere. All three are **pure** in the way that matters here: the clock is an argument (`now`),
and the only ambient facts are the home directory (`homedir()`, a constant for the process and a
parameter the tests override) and the machine's own calendar day, because 「今天派了几条」 is a
question a person asks in a timezone. Nothing touches the filesystem, the network or the store. The
09:45 tick, `GET /triage` and the tests must reach the same verdict from the same record, or the
bucket counts become three opinions about one list. `lib/router.js` is the only module in the group
that touches the store, and it writes **notes only** — never a status, never a dispatch. A tick
that changed state would be a decision made without the person who owns the list, which is exactly
what `observe` is not.

**The marks live in one module.** `lib/marks.js` owns the four note prefixes (`【推迟`, `【催办`,
`【分诊`, `【看门狗`) because three modules have to agree on them: the triage reads two, the router
writes two, and the watchdog has to tell "a person worked on this" from "the plugin wrote a line
about it". A literal per module is how a rename becomes a mark nothing reads.

**A chase is the same shape.** 「等外部」 rots without anyone being wrong, so the useful fact is
when the record was last chased; `POST /chase` writes `【催办 YYYY-MM-DD】`, `lastChase` reads the
newest one, and only the external bucket carries the age (a nudge has no recipient for work that is
nobody else's). Both marks live in the notes for the same reason: one ledger, one sync rule, one
way to read the record's history.

**A deferral is a note, not a column.** "Not today" is a decision about a record, which is
exactly what the notes already record; storing it as a field would need a model migration, a sync
rule, a tools schema change and a panel control to say the same thing. So `POST /snooze` appends
`【推迟 YYYY-MM-DD】…`, `snoozeOf` reads the newest mark, and `isSnoozed` compares its day with the
local calendar day — the same "until the end of that day" rule the budget uses. The triage counts
a deferred record as active but leaves it out of the three, and the gate refuses it: a person who
said "not today" should not be overruled by a rule. Nothing clears the mark; the date passing is
the clear.

**The notes are the ledger.** Whether today's announcement already happened is answered by the
record's own notes (prefixes `【分诊 YYYY-MM-DD】` and `【看门狗 YYYY-MM-DD】`), not by a state file
of this module's own. A note replicates through the existing sync, is visible in the panel, and
survives a restart or a second machine without becoming a second source of truth. A triage note
younger than seven days keeps the record quiet; a watchdog note only keeps quiet while it is newer
than the last hand-off, because a record that stalls *again* deserves its own line.

**Home is refused exactly; deny directories are prefixes.** `isUnsafeDir` matches each `denyDirs`
entry (default `/pool0`, `/mnt/nas`) as a prefix — a project under `/mnt/nas/x` is refused with it.
Home is compared for equality only: this deployment's whole workspace lives under `~`, so a prefix
rule for home would refuse every real project and be switched off within a day. What it protects is
the directory itself, where one stray recursive delete is not recoverable, while a named project
below it is exactly where a worker is supposed to run. A drive root (`C:`) and `/` count as "the
whole computer" and are refused too.

**The gate codes are part of the wire contract** (`GATE_CODES`; the panel localises them):

| Code | Meaning |
|---|---|
| `inbox` | still waiting in the inbox; nothing is dispatched before a person confirms it |
| `not-active` | the status is not `open` / `doing` |
| `no-tag` | no `可自动` tag — nobody said an agent may take it |
| `no-dir` | no `originDir`; a worker would pick its own place |
| `dir-unsafe` | the directory is a storage root, the home directory itself, or a drive root |
| `already-live` | the bound session is still running |
| `cooldown` | this record was handed over inside `routerCooldownDays` |
| `dir-cooldown` | this directory was handed over inside `routerCooldownDays` |
| `daily-cap` | today's hand-offs already reached `routerDailyCap` |
| `allowed` | would be allowed — the gate never dispatches |

`budgetOf` counts today's hand-offs from `lastDispatch` by local calendar day, one per record. A
record handed over twice in one day therefore counts once; that under-counts, which is the safe
direction for a budget, and it is stated rather than hidden.

## Undo, not "are you sure?"

Deleting a todo is the one destructive action in the panel, and a modal
confirmation is the wrong answer to it: it taxes every deliberate delete to
catch the rare misclick. Instead the record is removed immediately, the toast
holds it for eight seconds, and 撤销 puts it back through `POST /restore`.

Restore re-inserts the record **verbatim** — id, `createdAt`, attachments and
the activity trail — instead of re-creating it from the fields. That is why the
route takes a whole record and why it refuses an id that is already taken:
merging two different todos into one would be worse than a failed undo.

The menu item still arms a two-step confirm for the second click, because a
delete from a menu is easier to hit by accident than a checkbox.

## Runtime facts are derived, not stored

`sessionId` is stored: it is the conversation this todo was handed to, and it
must survive a restart. Whether that conversation is still **alive** is not
stored — it is asked of the live registry every time the list is read, and
returned as `sessionAlive`.

The rule: anything that can change without the list changing is derived on
read. Persisting it would mean a background job to keep the flag honest, and a
stale "会话在跑" badge is worse than no badge.

## Proactive capture, with a stated ceiling

The agent is asked to record follow-ups on its own initiative — that is the point of a
global list; a list that only fills when someone says "add a todo" is a form field.

The guidance therefore states **both** sides. "Remember things you notice" alone produces
noise, and a noisy list is worse than an empty one, because the user stops trusting it.
So the prompt names the situations that should produce a todo (a follow-up that spans
sessions, a turn ending with a step that should not continue there, an explicit
「记一下」) and the ones that must not (what the current step can finish, the session's own
plan, small talk), and it asks for one line of confirmation rather than a restatement.

`global_todo_capture` exists for the batch case: scanning a conversation and recording what
it contains. It validates entry by entry, so one unusable attachment does not throw away the
rest of the batch — a partial success is reported as a partial success, never as a failure.

The ceiling: **capture ends at the list.** Nothing the plugin does starts work by itself;
"hand it to an agent" is always a human click.


The gate has to be narrower than "remember things": a capture run that re-registers what the list
already holds is how a trusted list becomes noise. So an item is refused, with the reason on the
record, when its normalized title matches a live row, when a close paraphrase (Dice over character
bigrams, 0.8) appears in the last 72 hours, or when the same errand was finished within 7 days.
Archived and cancelled rows are history a person set aside and must not block a new one; the rules
are pure and live in `lib/capture.js` so they can be tested without a store.
## A fallback must never quietly outrank the real rule

The routes are fenced: the Host's connection service decides (`isTrustedApiRequest` against
`--trusted-host`, then browser authentication), and only when that service is missing does the
plugin fall back to its own stricter "loopback only" check.

That fallback ran **always**, because the fence was read once at mount time — before the service
existed — and the captured value stayed `undefined` forever. The symptom was invisible from the
Host: `curl` on `127.0.0.1` passed the fallback happily. Every browser that was not *on* the Host
machine — the LAN address, a tunnel — got `403` on every call, so the whole panel failed while the
health endpoint reported nothing wrong.

Two lessons, both now enforced: resolve a service **when it is used**, not when the plugin mounts
(services register in an order the plugin does not control), and make the active branch
**reportable** — `/health` now names which fence is in force, because a silent downgrade to a
stricter path is indistinguishable from a working system until someone else tries to use it.

A later Host release renamed the contract itself. DSH 0.2.2-rc.2 replaced
`requestRejection() → status | undefined` with `admit() → { peer } | { rejection }`. A fence client
that keeps calling only the old name reads `undefined` from `?.` on every current Host — byte for
byte indistinguishable from "no objection" — so a trusted-LAN request carrying no cookie reached
the handler with a 200. The routes now prefer `admit()`, keep `requestRejection()` for Hosts before
0.2.2, and fail closed on anything that is neither `{ peer }` nor a numeric `{ rejection }`. The
local-script carve-out is unchanged: a credential-less loopback request still bypasses a refusal
from either contract, and a fence that cannot answer is never rescued.

## Automatic collection has to be opt-in, bounded, and aimed

Asking a model to remember things on its own initiative works some of the time, which is not
enough for a list whose whole point is not forgetting. So the plugin can also act: after a clean
turn in a conversation the person is actually in, it asks that conversation whether anything needs
following up.

That power is fenced in six ways, because the failure mode is worse than doing nothing — a list
that fills itself with noise gets ignored, and then the real items get ignored too:

- **off until switched on** by a person;
- **only the conversation a person is in**, judged from the same tracker a hand-off uses — never a
  dispatch target, subagent or background run, which would interrupt work with a question;
- **never an exempted workspace**. Some conversations are driven by a machine: a chat companion's
  room is where a person talks, not where work is tracked, and "anything to follow up on?" has no
  business arriving there. The exemption is keyed on the **working directory**, not on a session
  id, because such a session is recreated when it restarts and an id-keyed exemption would quietly
  stop applying — and it is decided before anything about the conversation's state, so the reason
  reported is the exemption rather than whichever timing rule happened to apply. The directory is
  remembered from the conversation's own events rather than looked up when the timer runs: these
  conversations are idle most of the time, and an idle one is exactly the one the Host may have
  unloaded, where a live lookup answers `''` and the exemption would stop applying to the only
  conversations it exists for. A directory nobody can name is therefore treated as **un-askable**
  rather than as exempt-or-allowed: the exemption cannot be checked against a place that cannot be
  named, and the safe direction is silence (`unknown-dir`);
- **only clean turns**: an aborted, failed or truncated turn is not a moment to ask;
- **one question per message the person wrote**. The question is itself a message in the
  conversation, so it restarted the quiet clock, and the answer to it ended a clean turn — which
  put the same conversation straight back in the queue. With the cooldown below set to the same
  half hour as the quiet window, it had always expired by the time that window opened, so a single
  conversation was asked again and again, all night, with nobody there. Only a message a *person*
  typed re-arms a conversation now; model turns, tool results and this plugin's own notices never
  do;
- **a cooldown, booked before the question is asked**, so a repeated event or a failing request
  cannot turn one turn into a loop.

The switch lives on the Host rather than in the panel because the Host is what acts on it: the
panel may be closed when the question is due, and `/health` reports the state so the mirror can
never drift from the thing it mirrors.

### What it did is part of the feature

A gate whose reason is discarded is a gate nobody can debug. The decision layer always knew why a
conversation was skipped — off, exempt, not idle yet, awaiting a person, cooling down — but the
timer kept only the verdict, so `/health` could say `enabled: true` while nothing ever happened and
offer no way to tell why. The whole decision list is reported now (`autoCollect.decisions`, capped
at twenty), along with the last decision, how many candidates are waiting, and in-memory counters
for asked / succeeded / failed / dropped.

The settings file reports how it loaded (`file` / `missing` / `corrupt`) and when. "Off" because a
person turned it off and "off" because the file could not be read looked identical from the panel,
and the second one is a silent failure rather than a decision.

A failed question is not an answer. The booking used to survive a failed request, and
`awaiting-human` then kept that conversation quiet until somebody happened to speak again: one
transient resume failure switched the feature off for that conversation, permanently and
invisibly. A failure now releases the booking, schedules a bounded retry (1 / 5 / 25 minutes,
three attempts), and only then drops the candidate with the reason recorded. The request itself is
bounded too: an `agents.resume` that never settles used to leave the global `asking` flag set,
which silenced the feature for every conversation rather than the broken one.

## An action belongs where its subject is unambiguous

"Collect from this chat" was a toolbar button, and in a global panel "this chat" is a guess: the
panel is the main view, so there is no conversation on screen to mean. Moving the action onto each
conversation's group header removes the ambiguity — the group **is** the conversation — and puts
the result where the reader is already looking, because the collected todos are filed under that
same conversation via their recorded origin.

The toolbar keeps its version only when the current conversation has no group to carry the action,
so the feature never becomes unreachable. That fallback is a consequence of the rule, not a second
code path: it appears exactly when the group version cannot.

## The picker mirrors the sidebar, and hides what the user put away

The conversation list is not decoration: it is the control that decides where work goes. So it
follows the same rules the sidebar follows — ordered by the recency key the shell maintains, and
without archived conversations.

Excluding archived ones is a correctness rule, not tidiness. The user archived a conversation to
stop seeing it; offering it as a hand-off target invites work into something deliberately put
away. For the same reason the list must never *mislead*: two conversations sharing a title get a
short id suffix, and a target that has since been archived is displayed as `(archived)` instead
of being silently replaced by whichever conversation now occupies its position.

## Notes exist so reporting never rewrites the user's text

A todo has one authored field — the description — and it belongs to the person who wrote it. An
agent that needs to say "I did the first half, I am blocked on your approval" otherwise has to
edit that text, which quietly destroys the original request. The note trail is append-only and
capped, so reporting is cheap and a record cannot grow into a log file.

`global_todo_note` is also a **verdict tool** for the completion watcher: a turn that ends
cleanly after writing "this is blocked, here is why" must not be auto-completed, because the
agent already stated the outcome.

Attachment health is the opposite kind of data: it is a fact about the filesystem *now*, not
about the record. So it is computed when the list is read and never written down — a file that
comes back stops being flagged, and no stale flag can outlive the problem it described.

## Placement is inherited, not invented

A hand-off means "continue this work", and work has a home: the workspace that owns the
conversation the todo came from. The first implementation ignored that and placed a new
session by matching its working directory to a workspace — which works only when a directory
is owned by exactly one workspace and the directory is right, and fails visibly otherwise
(the session lands as an unrelated row).

So placement resolves in this order: the workspace the user named, the workspace owning the
conversation that wrote the todo, the workspace owning the conversation it was handed from,
and only then the directory. The owning workspace's path also becomes the new session's
working directory, because two sources of truth for "where this work lives" is one too many.

## The user picks, the plugin stops guessing

Three attempts at working out "the conversation in front of the user" were three chances to
be wrong, and two of them were: a stale main-view retention, then a self-feeding activity
feed, then a grounding that was correct in principle and still not what the person meant.
Inference was the bug, not any individual rule.

So the panel lists the conversations and the user picks one. An explicit pick travels as
`authoritative: true` and the Host uses it verbatim — that field exists precisely so a caller
that *knows* can outrank a heuristic. The list still marks the conversation the Host would
have chosen by itself, and `自动` keeps that behaviour available, but the default is now
something the user can see and change in the same control they press the button next to.

The general shape, worth reusing: when a decision is cheap for a person and expensive to get
wrong for a machine, put it in front of the person and make the current answer visible.

## A plugin's own messages are not the user talking

"The conversation in front of the user" is resolved from activity, and the first attempt
used `api-session/activity`. That feed means "a user-authored durable message advanced the
list" — and a hand-off **is** a user-authored durable message: the plugin injects a
user-role message into the session it hands work to. The result was a feedback loop that
looked like a targeting bug: the first dispatch moved the current conversation to its own
target, so the second click went *there* rather than to the conversation the person was
reading, and the wrong destination stuck.

The fix is to read the session log instead of the derived feed, and keep only
`user/message` events whose `source.kind` is `user`: model turns, tool results, system
prompts and plugin injections all carry a different kind. The smoke test emits exactly that
sequence — a real message, an injected one, another real one — and asserts the tracker
follows the person.

Two lessons, worth applying to any future tracking:

- when a component both **writes and observes** the same stream, it has to distinguish its
  own output, or it will steer itself;
- **in-memory knowledge does not survive a restart**. The tracker is memory-only by default,
  so a Host restart emptied it and resolution fell back to a guess that was hours stale. The
  id is now written beside the data — a file that costs one small write per person message
  and turns "unknown" back into "the conversation you were in".

## Capture is a request for work, not a hand-off

「从本对话抓取」 asks the conversation in front of the user to turn itself into todos. It
reuses the same target resolution as a hand-off — the session the panel names, then the one
the activity feed says the user last wrote in — but it deliberately records nothing: no
`dispatch` entry on any todo, and no completion expectation for the watcher. The outcome of
this request is *new* todos, not a finished one, so treating it as a hand-off would make the
next clean turn close a todo that nobody worked on.

The injected prompt carries the same ceiling as the system guidance: what to record
(follow-ups that span sessions) and what not to (the session's own plan, small talk,
finished work). A capture instruction without that second half reliably produces noise, and
noise is what makes people stop trusting a list.

Levels work the same way the rest of the record does: `urgent` was added *in front of* the
existing three rather than renaming them, so `P0–P3` arrived with no migration — old records
load unchanged and `normal` stays the default.

## The list is grouped by conversation first

A todo written by an agent knows which conversation wrote it (`originSessionId`, captured
from the tool's own execution context). That single field turns out to be the most useful
thing to group by. The reason is the capture feature: one 「抓一下待办」 run records four or
five items at once, so a flat list grows in bursts and stops being scannable — every entry
looks equally urgent because there is nothing to say about where it came from.

So the default dimension is `conversation`: one entry per source conversation, labelled with
its title when the shell knows it and an id suffix when it does not, carrying the count, the
highest level inside it, and a dot for a conversation still running. A conversation that
submitted a single item shows that row directly rather than a header nobody needs to open.
Items added in the panel belong to no conversation and gather under 「手动添加」.

`time` and `level` remain available as dimensions, because the overdue/today buckets answer a
different question ("what is late") and the level view answers "what did I mark urgent".
Grouping is a view concern only: nothing about the record changes.

## "Hand it to the agent" has to mean the agent in front of you

The first version defaulted to `auto`: reuse the conversation this todo already owns, and
open one only if that is gone. Both halves were wrong in practice. The first click on a
fresh todo opened a session the user never asked for, and the second click sent the work
back to *that* side conversation — while the person was talking to an agent in a different
window and expected the work to land there. Nothing was broken; the target was simply
never what they meant.

So the target became explicit and visible:

- the panel's default is `current`, and it prints **which conversation that is** before the
  click (title included when the shell exposes it);
- the Host resolves `current` for itself when the panel cannot: `api-session/activity`
  tells it where the user last wrote, and the conversation the todo was written from is the
  last fallback;
- each candidate must still be a **live** session, so a dead id is skipped rather than
  becoming a target;
- nothing usable means a **refusal with a reason**, never a quietly created conversation.

`auto` survives as "bound → current → new", which is what most people mean by "put it
wherever it belongs", and `new` stays for when a fresh context really is wanted.

## The working directory decides whether a hand-off works

A session without a working directory is not a session with a missing detail: the Host
files it under `_no-cwd`, the file tools have no root, and the agent asked to "go do this"
can do almost nothing. That is exactly what the first version produced — it only set
`meta.cwd` when `dispatchDir` was configured, and the default was empty.

So the directory is resolved explicitly, in this order:

1. what the caller names (the panel sends the directory of the conversation you are in,
   read from the shell's `useSessions` state);
2. `originDir` — the directory the todo was written from, captured from `exec.agent.session
   .header.cwd` when a tool created it;
3. the working directory of the conversation this todo was handed to before;
4. `dispatchDir` from configuration.

If all four are empty the hand-off is **refused**, with a message that says what to do.
A refusal costs one click; a dead session costs the user's trust in the button.

The panel shows the resolved directory before you press it and remembers one you pick, so
the value is never a guess the user cannot see. A bound conversation that lacks a working
directory is flagged on its row **and treated as unusable by `auto`** — reusing it would
reproduce the failure, so `auto` opens a fresh session instead and one click recovers the
todo. `bound` still means what it says: the conversation the user named.

## Finishing by itself, without lying

A hand-off that ends with no record is a hand-off the user has to go check. So the plugin
watches the session it dispatched to and closes the todo when that session's turn ends —
the summary is the agent's closing message, the artifacts are the files the turn changed,
read from `workspace/changes` (or from the `workspaceChanges` recorder when the event does
not carry the list).

The interesting part is not the mechanism, it is the two guards, because a completion
record that is wrong is worse than no record at all:

- **Expectation.** Only a session this plugin just handed work to may be auto-completed.
  Being *bound* is not enough: the user typing "顺便看下另一个事" into that conversation must
  not close the todo. `onDispatched` sets the expectation, the first clean turn consumes it,
  and a stale one expires.
- **Reason.** `turn/end` carries why: only `completed` counts. `error`, `aborted`,
  `interrupted` and `max-tokens` leave the todo open and drop the expectation, so a later
  turn in the same session cannot claim the completion either. A failed job must not wear a
  "done" label — that is the one failure mode that would make the whole list untrustworthy.

Artifacts are stored as *claims*, not as validated attachments: `requireExistingFiles` is
deliberately relaxed for them, because a produced file that has since moved must not cost
the record its completion. Reopening a todo clears the record, since it describes a finished
job.

Two things about the timing and the veto are worth writing down, because both were wrong
first:

- **The evidence arrives after the verdict.** `turn/end` says the turn closed; the
  `workspace/changes` event that names the files it touched is appended *later*, because the
  recorder enqueues a snapshot and a diff at turn end. Reading the buffer at `turn/end`
  produced a completion with no artifacts every single time. The completion now waits for
  that summary, bounded by a grace period so a turn that changed nothing still finishes.
- **A stated answer beats a heuristic.** If the agent used a verdict tool during the turn
  (`global_todo_done`, `global_todo_update`, `global_todo_remove`), auto-completion stands
  down. This plugin's own prompt tells the agent "if you cannot finish, say where you are
  stuck and do not mark it done" — a watcher that then marks it done would make that
  instruction a lie. Read-only tools are deliberately excluded: looking is not deciding.

The model path (`global_todo_done` with `summary` and `artifacts`) stays the primary one —
it says more than a transcript can. The watcher is the safety net for the agent that forgot,
and it is deliberately written to never throw: an observer that could break a turn would be
much worse than a todo left open.

## Quiet is not a verdict

One attempt at being helpful went the other way, and the reason is worth keeping.

The idea was a second safety net, for todos an agent finished but never dispatched: when a
conversation that *wrote* todos had gone quiet for the idle window after a clean turn, close the
ones it owned — reversibly, with a summary saying why, and only ever its own. On the night it
shipped it closed eight todos that were not finished: one waiting on the person to make a decision,
one waiting on an event that had not happened yet. The only thing that gave them away was the
template summary, because there was no other evidence behind it at all.

The flaw is not the threshold, it is the signal. A conversation falls quiet *because* it is
waiting — on a person, on a reply, on a scheduled thing. So silence is not merely weak evidence of
"finished"; in exactly the cases that matter it is evidence of the opposite, and no idle window can
rescue a signal that points the wrong way.

What remains is only the paths that carry evidence:

- the agent's own `global_todo_done` — it said so;
- the hand-off watcher above — the plugin handed that work over and watched the turn end;
- the panel — a person clicked.

Silence belongs to none of them, so the heuristic is gone, and the module with it. If the safety
net is wanted back it has to come from a positive signal — an explicit "an agent is still on this
one" mark on the todo, defaulting to *not* finished — rather than from a conversation going quiet.
The regression test is `test/smoke.test.mjs`, "a quiet conversation never has its open todos closed
for it".

### What came back, ten days later

The gap that survived the removal was measured on 2026-11-04: **106 open records, and not one of
them had ever been dispatched**. So the hand-off watcher — the only automatic path — had never fired
for a single record, and in practice "done" came from the model remembering a tool call or from a
person clicking. That is not a mechanism either.

Two signals were added, and both satisfy the condition above: neither is silence, and both only ever
file a **claim** (the record moves to 待确认, so a wrong one costs a click rather than hiding
unfinished work).

- **Every step ticked, by an agent.** The plan was written and then completed; that is a statement
  the record already contains. A person's tick is deliberately not one — in the panel, ticking boxes
  is how you track progress, and 完成 is a separate button.
- **A clean turn that changed a file the record names.** The evidence is that a named path actually
  changed. Three bounds make it safe: the turn must be the one that *wrote* the record
  (`originSessionId`), the file must be one the record attaches, and the turn must have ended
  `completed`. A turn that already stated its own verdict (`global_todo_done`, a note, a reopen) is
  left alone.

What still does not exist, on purpose, is any path that makes a record disappear without an answer:
stale records get a **filter and a bulk archive** ("not doing this" is an answer only a person can
give), never a completion.

## A board that grows faster than it drains

0.22.0 put a gate on *admission*: no deadline, no list. That was necessary and not sufficient. On
2026-11-04 the numbers said what was still wrong:

| | |
|---|---|
| unfinished records | 98 |
| closed on a typical day | ~3 |
| due within 24 hours | 4 |
| untouched for more than 14 days | **0** |

The last row is the one that matters. Every instinct — "sweep the zombies", "archive anything older
than N days" — depends on there being zombies, and there were none: the whole list had been written
that week. The list was not rotting, it was **arriving faster than it drained**, and at three closes
a day a 98-item board is a month of work. A month of work is a board nobody opens, which is how a
todo list dies: not by being wrong, by being unread.

So the fix could not be about age, or about what counts as done. It had to be about **attention**:

- **A budget** (`settings.listLimit`, default 20). When the board is full, an agent-written record
  waits in the inbox with `list-full` as its reason — the same shape as `no-due` and `quota`,
  because a person reading "why is this here" deserves the same answer whichever gate caught it. A
  person's own entry is never refused: the list belongs to its owner, and a limit that argues with
  its owner is the plugin arguing with its owner. Going over budget is *shown*, not prevented.
- **Later** (`someday`). The inbox answers "should this join the list at all?"; Later answers "not
  this week". Both keep the record out of the board's counts, and both are one click back. The tag
  is deliberately not a status: parking says nothing about whether the work is finished, which is
  the only question this plugin refuses to guess.
- **The number, visible** (`18 / 20` beside the counts). Quiet until it is full — a number that
  always shouts is a number nobody reads.

None of the three decides that any work is done. That is the line this repository has held since
the quiet heuristic was removed, and a shrinking board was never a reason to cross it.

## Where the human and the agent meet

Both writers call the same `service` functions. That is the whole design: validation, the
audit trail, the write lock and the dispatch rules cannot drift between the panel and the
tools, because there is only one implementation of each.

`createdBy` / `updatedBy` / `activity` exist so a person can tell at a glance whether an
item came from their own hands or from an agent's turn.

That only works while nothing along the way has to guess. An agent tool call is recorded as
the agent, because that is what it is. A **route** records the person by default — the
panel's own click — and takes an explicit `by: 'agent'` from a script acting for one, because
the alternative is a caller that has to impersonate a person in order to be allowed to write.
A value that is neither is refused rather than filed under `human`: absorbing a typo into the
wrong provenance is the failure all of this exists to prevent.

Reopening gets the same treatment. `global_todo_done` can set any status, but *a wrongly
finished item* is a different intent with a different guard, so `global_todo_reopen` does
exactly that one thing (`done` / `cancelled` → `open`), puts the reason in the activity trail,
and refuses an item that was never finished. One obvious entry point beats a capability
buried inside the tool whose name says the opposite.

## Two memories, one job

A memory plugin and a todo list both promise "you will not lose this", and the first thing that goes
wrong when both are installed is that the same sentence is stored twice — once as an action item,
once as a fact. The model has no way to know the difference unless something says it.

So the bridge with `dsh-mnemon` is a **sentence, not a wire**. Two pieces:

- `memoryGuidanceFor()` (`lib/index.js`) returns the division — actions here, facts there — as a
  **separate prompt section**, registered inside `ctx.inject(['systemPrompt', 'mnemonMemory'], …)`.
  When no memory plugin is installed the inject never fires, so the section is *absent* rather than
  wrong. That is the same rule as the tool-group gate: never name a tool the deployment lacks.
- `createTools({ hasMemory })` (`lib/tools.js`) appends one line to a completion result, asked at
  call time because the memory plugin may load after this one.

**Why not write into its database, or read it?** dsh-mnemon stores memories in SQLite under
`~/.mnemon/workspaces/<hash>/` and exposes exactly one service, `mnemonMemory`, whose surface is a
*definition registry* (install a Source, a Strategy, a Strategy extension) — there is no
"remember this" call for another plugin to make. Writing its tables directly would couple us to a
private schema that changes with its releases, and the first casualty would be somebody's memory
file. Reading it has the same problem without the risk, and still would not answer the question a
person has ("what should I do next?").

**The extension path, if this ever needs to be deeper.** dsh-mnemon publishes an extension SDK
(`defineMemorySource`, `defineMemoryStrategy`, `defineMemoryViewExtension`), and a Source is exactly
"where context comes from". A `dsh-mnemon-source-global-todo` package could offer open and overdue
items to every turn without the model calling a tool. That is a second package with a peer dependency
on the memory plugin, and it is deliberately **not** in this repository: this bundle stays
dependency-free, and a feature that only exists with another plugin installed should not be able to
break the one that works alone.

## A gate that keeps the list a list

The list stopped being a list. Measured on this machine on 2026-10-30: 357 records over two weeks,
**354 written by an agent** (99%) at ~16 a day, 263 of them already done. Of the 86 still open, 40
said 高 — and **34 of those had no deadline at all**. Neither the list nor the level was carrying
information any more, and the cause was structural rather than a bad prompt:

| Door | Before 0.22.0 |
|---|---|
| the per-turn guidance ("record things on your own") | straight to the list, no gate at all |
| the unattended question when a conversation went quiet | **the same wording** as the manual 「抓一下待办」 |
| the manual capture you asked for | weight gate, dedupe — the only door with any |

So the gate sits on the two doors that write unattended, and it is one rule: **an agent record
without a deadline waits in the inbox.** A deadline is the one signal that is expensive to fake and
cheap to check, and it separates "a thing to do" from "a thought somebody had". Everything else the
gate does follows from that:

- **The inbox is a place, not a status.** A waiting record is not shown by any list view and is not
  counted by `counts()` — otherwise the gate would move rows without changing what the person sees.
  The panel's existing 收件箱 view (收下 / 丢弃, seven-day sweep) is the triage surface, so nothing new
  had to be invented for it.
- **Waiting is something a record does while it is unfinished.** Closing a record (done / cancelled /
  archived) takes the `inbox` and `someday` tags off in the same write, with an `unparked` entry in
  the trail, and both readers ask one predicate (`waitingInInbox` / `parkedForLater`) instead of
  each deciding for itself. Two readers answering the same question differently is what made a
  completed record counted but unlisted (0.23.3, issues #18 / #19) — the tab's number and the rows
  under it must come from one answer.
- **An allowance, not a rate limit.** Eight agent-written records may join the list per day. Past
  that, the record still exists — in the inbox, with `inboxReason: 'quota'` on it. A cap that *drops*
  would silently lose the one real item in a noisy day.
- **The level is derived, never trusted.** A model asked for a priority will answer 高; that is not a
  lie, it is what a language model does with an unanchored adjective. `priorityForDue` answers
  instead (no date → P3, 7 days → P2, 48 hours → P1, overdue → P0), and the model's choice is kept as
  `suggestedPriority` so the request stays visible without deciding anything. A person's edit sets
  `prioritySource: 'human'` and the rule stops touching that record for good — an explicit
  requirement, not a nicety.
- **A turn that already recorded is not asked again.** The unattended question exists so a quiet
  conversation can offer what it has not recorded; a conversation whose agent just wrote a todo has
  answered it. The check is `capturedSince(sessionId, turnStart)` at `turn/end`, and the candidate is
  dropped before the timer ever sees it.

Two decisions were rejected on the way:

| Alternative | Why not |
|---|---|
| drop low-weight records outright | the noisy day is exactly the day one real item hides in it; an inbox costs one click and loses nothing |
| learn the gate from deletions | needs labelled feedback the person will not give; a deadline is a fact the record already has |
| ask the model to be more careful | it had already been told twice, and the data shows which sentence it ignores |

The migration is one pass at first start under 0.22.0: every active record whose level is rule-governed
gets the level its deadline implies. Records a person edited are left alone, and the pass is recorded
in `settings.json` (`priorityRuleAt`) so a restart does not redo it.

## Optional services

| Service | Needed for | Without it |
|---|---|---|
| `tools` | the eleven agent tools | the panel still works; the model sees no tools |
| `webServer` | the panel's HTTP routes | the tools still work |
| `agents` | handing a todo to a session | the ▶ button reports `agents-unavailable` |
| `agentPresets` | composing a new session | a session is created without a preset (documented, degraded) |
| `workspaceRegistry` | grouping a new session | the session is created, ungrouped |
| `agentDefaultModel` | inheriting the model | the harness default is used |
| `systemPrompt` | the guidance section | no guidance is injected |
| `connection` | the host request fence | a strict loopback check is used instead |

Everything is obtained through `ctx.inject` (which waits for the service) or a guarded
`ctx.get` (which tolerates its absence). The plugin never imports a `@deepseek-ai/*`
package, so it cannot fail to load because of a version skew in one of them.

## Metrics describe the process, not the list

`/health` answers "is this working". The list is one file the person can inspect, so the
numbers that belong next to it are the ones the file cannot answer: how many hand-offs this
process attempted and how many landed, how many tool calls failed, how big the list has grown
since the process started.

All of it is **in-memory on purpose**. A counter persisted to disk would be a second source of
truth for facts the store already owns — the record's own activity trail says when something
changed, and `docs/ROADMAP.md` already lists the honest cross-restart version of this
("what did the sessions finish this week") as unbuilt. Restarting the process resets the
counters, and the field says so rather than pretending to be cumulative.

The failure mode worth avoiding was a counter that only counts what it can see cheaply: a tool
call that throws is exactly the one a person wants counted, so the wrapper records a failure
when the call rejects *and* when it returns `{ ok: false }`.

## Export and import move the store's own document

A file that is already JSON still needs a round trip to be portable — the point is to move the
list between machines, back it up, or diff it in a repository without hand-editing.

Two rules keep it honest. First, export serializes **the store's document, not the read view**:
`missing` and `sessionDir` are computed for the panel on every read, and writing them back would
freeze today's filesystem state into a file the person then moves somewhere else. Second, an
import is all-or-nothing: one unreadable record fails the whole request with a 400 and nothing is
written. A partial import is indistinguishable from data loss, and the person has no way to see
which half landed.

`merge` is the default the panel uses because the destructive operation should not be the one a
stray click reaches. `replace` exists for restoring a known-good backup, and it is exact: the
document that goes in is the document that comes out.

## Considered: a declared blocker (`waitingOn`)

Reported in [discussion #8](https://github.com/LUgABeEEE/dsh-global-todo/discussions/8), item 2,
with a concrete case: three records — "test TRAE's model prices", "make mneme's new model config
take effect", "make PATHEXT drop .JS" — all waited on the same act, restarting DSH. Merging them
into one row would have been clearer to read and would have thrown away each one's acceptance
criteria, so the shape asked for was "several records, one shared prerequisite".

**The need is measurable on our own list** (2026-12-02, 18 open): seven mention waiting in their own
text. `#556` (the NAS is offline, three backups failing) and `#570` (re-mount the stale cifs handle)
are the same prerequisite seen from two sides; `#532` waits on an index rebuild, `#559` on reviewers,
`#505` on a release. That is a third of the open list whose real state is *"not mine to move"*, and
the list cannot say so.

The implementation study — fields, write path, rendering, the exact touch points and the tests —
is in [`WAITING-ON.md`](WAITING-ON.md); this section keeps the design argument.

Three shapes were considered.

**A tag convention** (`等待:重启DSH`). Free — it works today with `tag:` — but rejected as the
*design*: it burns the tag namespace, it renders as a taxonomy chip rather than a statement about
the record, and nothing can ever tell the reader "this one is unblocked now".

**A `blocks` array** (what the discussion proposed). It groups rows by an identical string, which is
exactly the wanted effect, but it makes a *relation* the unit of storage: the fold has to keep two
records' arrays in agreement, the panel needs a fourth grouping axis, and the obvious next question —
the prerequisite is done, may the group move? — is the auto-running line in `ROADMAP.md`'s *Not there
yet*. In miniature it would also re-introduce what 0.23.1 took off `main`: a bucket decided *about*
a record instead of *by* it.

**A single declared string, `waitingOn`** — chose this, and built it (`lib/model.js`,
`lib/service.js`, `lib/report.js`; see `WAITING-ON.md`).

- One field, `waitingOn: ''`: free text (`重启 DSH`, `Elsevier 回复`) or a reference to another
  record (`#10`). Normalisation, `normalizeStored`, `applyPatch` and the fold treat it like any other
  string field — no new entity, no second array to keep in step.
- The panel shows a badge (`等：重启 DSH`), a search token (`waiting:重启`), and can group by it;
  grouping is derived from the string at read time, not stored.
- When the value is `#seq` and that record is closed, the row may say **前置已完成** — a hint, never a
  status change. That is the whole ambition: the list tells you the door opened; you walk through it.
- The dispatch prompt carries one more line ("this waits on X"), so a handed-off conversation knows
  what it is waiting for instead of reconstructing it from notes.

Declared beats inferred: the removed exploration layer asked a scoring model *whose move it was*,
while this only records what the writer already knew and never acts on it. The cost is one normal
field's worth of model + tool schema + panel rendering, in three steps: (1) field and validation,
(2) badge, token and grouping, (3) the 前置已完成 hint. Nothing in that list changes a status by
itself.

## Rejected storage alternatives

**A SQLite database.** Better for thousands of rows and concurrent readers; worse for the
thing this plugin is actually for. The list is a personal artifact that should be
inspectable in a text editor, greppable, diffable in git and copyable to a phone. SQLite
also drags in a native/engine dependency the plugin does not otherwise have.

**The official `storageDomain` service.** It is the sanctioned place for plugin-owned data
and it persists across restarts. It was rejected as the *only* backend because the file is
the feature here: `storePath` lets a person drop the list into a notes repo or a synced
folder. A storage-domain backend remains a reasonable additive option.

**One file per workspace.** The point of the plugin is a single list that follows the
person between projects, so the file is global and the panel groups nothing by default.

## Compatibility

- **The default model carries an effort since 0.3.** `agentDefaultModel.currentSelection()` returns
  `{ provider, model, reasoningEffort? }` and `AgentOptions` takes `reasoningEffort` and `maxTokens`;
  `lib/dispatch.js` forwards the whole selection (`modelSelection`), because provider/model alone
  silently drops the configured effort on every dispatched session. A bound session resumed with a
  recorded choice keeps it — DSH 0.3 restores recorded selections before `agentOptions`.
- **The sidebar count rides an optional slot.** `sidebar.panellist.trailing` exists in 0.3 only; the
  client registers into it through `slots.inject`, whose callback never fires on 0.2.x. The badge
  shares counts with the panel (module-level store) and refreshes from `/health` while the panel is
  closed.
- **The application root moved once already.** Cordis 4.1 (`0.2.x`) set `ctx.root = self`; Cordis 4.2
  (`0.3.x`) keeps it behind `Symbol.for('cordis.root')` and removed the property — and on 4.2 reading
  an uninjected property *throws* (`cannot get property "root" without inject`,
  `src/reflect.ts`), so `ctx?.root ?? ctx` cannot degrade. `lib/dispatch.js` asks for the symbol first
  and reads the legacy property inside a `try/catch`; `test/dispatch.test.mjs` pins both generations
  with a Proxy that throws the way 4.2 does. **Never read `ctx.root` unguarded.**
- Written against the `0.2.x` service surface and the `defineTool`-era output contract
  (`output.schema` + `output.render`), verified on `0.2.1-rc.2` — where the Host also mounts
  its own directory picker, so the panel's picker path is the shell's native dialog and the
  built-in browser is the fallback rather than the normal case.
- The client half depends only on the frozen platform module table (`react`), the
  `sidebar.panellist` and `main` slots, `ctx.locale` and `ctx.slots`.
- Panel colors come exclusively from `--dsw-alias-*` / `--dsw-specific-*` theme tokens, so
  light and dark themes both work; `npm test` fails on a hex or `rgb()` literal in the CSS.
