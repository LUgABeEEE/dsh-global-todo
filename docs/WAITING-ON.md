# A declared blocker: `waitingOn`

**Status: implemented on `main`, not yet released.** The study below is what was built: two
scalar fields, resolution at write time, the badge and the weekly block. It stays here as the
record of *why* those shapes were chosen, so the next change to the field has something to
argue with.

The ask came from [discussion #8](https://github.com/LUgABeEEE/dsh-global-todo/discussions/8),
item 2: three records — test TRAE's model prices, make mneme's config take effect, make PATHEXT drop
`.JS` — all waited on one act, restarting DSH. Merging them lost each one's acceptance criteria;
keeping them apart lost the fact that one act unblocks all three.

## What the list knows today, and what it does not

A record can say *what* is left; nothing says *why it cannot move now*. The measured shape on
2026-12-02: **7 of 18 open records** mention waiting in their own text. `#556` (NAS offline, three
backups failing) and `#570` (re-mount the stale cifs handle) are the same prerequisite seen from two
sides; `#532` waits on an index rebuild, `#559` on reviewers, `#505` on a release.

## Shape

Two scalar fields, not a relation:

| field | type | meaning |
|---|---|---|
| `waitingOn` | string ≤ 80 chars | *what* it waits for, in the writer's words. Displayed and grouped from this value. |
| `waitingOnId` | string (record id, `''` when free text) | *which* record is that prerequisite, when the writer named one. Used only for the unblocked hint; never for display. |

Why not `blocks: string[]`:

- an array of relations has to be folded between machines, and the fold's unit here is the record;
- grouping stays derived (same string → same group), so there is no second source of truth;
- the next question after a relation ("the prerequisite is done, move the group?") is the
  auto-running line, and a scalar keeps that question out of the data model.

Why not store `#12` (the seq):

- `seq` is not stable. `assignSequence` renumbers duplicates and gaps when two machines number
  offline, and the record a person called `#10` can be `#12` after a fold.
- So the reference is stored as the **id**, displayed as the current `seq` + title, and the text is
  kept beside it: if the pointer ever dangles (prerequisite purged, tombstoned, imported from
  another machine), the row still says something true.

## Write path

One input, three accepted spellings, resolved by the service (which holds the store, so it can
resolve without a second read):

| the writer sends | stored |
|---|---|
| `"重启 DSH"` | `waitingOn: '重启 DSH'`, `waitingOnId: ''` |
| `"#10"` | `waitingOn: '重启 DSH'` (the target's title), `waitingOnId: 't-…'` |
| `"t-2f9c…"` | same as `#10` |

Rules:

- Resolution happens **at write time only**. Nothing re-resolves on read; the panel resolves
  `waitingOnId` against the current list when it renders.
- A `#n` that names no record is refused (`invalid-waiting`: "没有 #10 这条记录"), rather than being
  stored as free text: a silent fallback would let a typo look like a real pointer.
- Free text is normalised like any other text field: trim, collapse whitespace, ≤ 80 chars; empty
  string clears both fields.
- A record cannot wait on itself (`invalid-waiting`).

## Lifecycle

- **Cleared when the record closes** (done / cancelled / archived), with an `unblocked` activity
  entry — the same rule 0.23.3 applied to the `inbox` / `someday` tags: a waiting room a closed
  record has left is not history worth carrying.
- **Manual release**: setting `waitingOn: ''` (the panel's "不再等" action) clears both fields.
- **Never set automatically.** No writer infers a blocker; only a person or an agent states one.
- **Never changed by the prerequisite.** When `#10` closes, the three waiters keep their state and
  their text; they gain a hint, nothing else.

## Read path

Row badge in the meta line: `等：重启 DSH`（`waitingOnId` resolves → `等：重启 DSH · #10`）.

When `waitingOnId` resolves to a record whose status is `done` / `cancelled` / `archived`, the badge
becomes `前置已完成` — a hint, not a status change. When it does not resolve, the badge keeps the text
and adds `（那条已不在清单里）`; nothing throws.

Search token: `waiting:重启` matches the normalised text (substring, case-insensitive). It composes
with the existing tokens (`waiting:NAS is:active`).

`isStale` **excludes** records with `waitingOn`: a record blocked on someone else is being tracked,
not forgotten, and the 陈旧 view's bulk archive must not swallow it. The weekly report is where it
resurfaces.

## Weekly report

`GET /report?days=7` gains:

```jsonc
"waiting": {
  "count": 3,                       // open records that declare a blocker
  "ready": [                        // pointers whose prerequisite is closed
    { "id": "t-…", "seq": 7, "title": "…", "waitingOn": "重启 DSH", "waitingOnId": "t-…" }
  ],
  "groups": [                       // same normalised text, oldest first
    { "text": "重启 DSH", "count": 3, "oldestDays": 6 }
  ]
}
```

The panel's weekly card gets one section under the review queue: the ready rows first ("这些的前置
已完成了"), then the groups as a summary line. No buttons: releasing is per record, because "the door
opened" is not "I am doing it now".

## Exact touch points

| file | what changes |
|---|---|
| `lib/model.js` | `LIMITS.waiting = 80`; `createTodo` reads both fields; `applyPatch` section; `normalizeStored` repairs both; `leaveWaitingRooms` also clears them on close (rename to `leaveWaiting`); `isStale` excludes |
| `lib/service.js` | resolution of `#n` / id in `create` / `update`; `dispatchPrompt` line; `waitingGroups` helper for the report |
| `lib/report.js` | the `waiting` block above |
| `lib/tools.js` | `waitingOn` in `add` / `capture` / `update` schemas; `presentTodo` exposes both fields |
| `lib/client.js` | row badge + hint; edit-form input; `waiting:` token in `search.hint`; weekly card section |
| `docs/DESIGN.md` | the considered section points here; the stale rule is stated |
| `docs/WAITING-ON.md` | this file, with the status line updated when it ships |

No new route, no new store file, no migration (absent field = `''`). Export/import carry it
automatically; `normalizeStored` makes imported documents from older versions valid.

## Tests

- model: normalisation, length limit, self-reference refused, cleared on close with an activity
  entry, preserved through export→import.
- service: `#n` resolves to the id and the title; unknown `#n` refused; dangling pointer leaves the
  text; dispatch prompt carries the blocker line.
- report: grouping by normalised text, `ready` only for closed prerequisites, oldest first.
- client (bundle): a row with `waitingOnId` renders the `前置已完成` hint without throwing.
- fold: two machines, one sets the field, the other closes the record — the newer `updatedAt` wins
  and the field does not come back (the existing scalar rule; asserted, not assumed).

## Non-goals

- No automatic status change, no scheduling, no "unblock the group" button.
- No inference: nothing derives a blocker from tags, notes or titles. (That is the difference from
  the exploration layer 0.23.1 removed — it decided *about* a record; this only records what the
  writer said.)
- No multi-value blockers. A record waits on one thing; if it waits on two, the second one is a
  note.

## Notes after building it

- Grouping lives in `report.js` (pure, over the record list), not in the service as first
  sketched: the report is the only reader that needs groups, and a pure function is what the
  tests can pin.
- `service.list` / `get` attach an ephemeral `waitingFor { seq, title, status, closed }` so the
  panel can show the live name of a renamed or renumbered prerequisite without a second request.
- The one interaction that had to be settled while coding: `normalizeStored` clears `waitingOn`
  on a closed record, the same repair the inbox tags get. Without it, a record closed by an older
  write would arrive on another machine still looking blocked.

## Open questions

1. Reference or free text by default? This design allows both; the question is what the **panel's
   form** offers. Leaning: a text input with `#` autocompletion over existing records, so the cheap
   path (type a word) stays cheap.
2. Row badge vs weekly-only. Leaning: badge always (it is one glance), weekly summary for the
   cohort (it is one decision).
3. The exact words for the hint: `前置已完成` / `解锁了` / `可以动了`.
