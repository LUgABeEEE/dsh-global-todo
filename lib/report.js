/**
 * What the agents did, this week.
 *
 * The per-todo completion record already holds the facts: who finished it, what they said,
 * and which files the work produced. This turns those records into the one page a person
 * actually asks for — "what moved, and did any of it land in code" — without inventing a
 * second source of truth: everything here is derived from `completion`, `doneAt` and
 * `review`.
 *
 * Pure and time-explicit: the caller passes `now`, so a test never depends on the clock.
 */


/** How many files are listed before the tail is summarised. */
const FILE_LIMIT = 12

/**
 * How many unanswered completions the report lists.
 *
 * The list exists because answering is a weekly batch, not a per-record duty: one screen of
 * titles is enough to spot the one that looks wrong, and the rest are confirmed together. A
 * hundred would be a wall, and the count already carries the size.
 */
const REVIEW_LIMIT = 50

/**
 * @param {object[]} todos
 * @param {{ now?: number, days?: number }} [options]
 * @returns {{
 *   since: number,
 *   days: number,
 *   finished: object[],
 *   created: number,
 *   sessions: number,
 *   files: Array<{ path: string, count: number, titles: string[] }>,
 *   pendingReview: number,
 *   review: {
 *     count: number,
 *     oldestDays: number,
 *     items: Array<{ id: string, seq: number, title: string, at: number, by: string, days: number }>,
 *     truncated: boolean,
 *   },
 * }}
 */
export function weeklyReport(todos, options = {}) {
  const now = options.now ?? Date.now()
  const days = Number.isFinite(options.days) && options.days > 0 ? Math.min(options.days, 90) : 7
  const since = now - days * 24 * 60 * 60 * 1000
  const list = Array.isArray(todos) ? todos : []

  // The current shape of the list, from the same rules the tick uses. A report that invented
  // its own bucket logic would be a second opinion about the same records.
  const previousStart = since - days * 24 * 60 * 60 * 1000

  const finished = []
  let created = 0
  const sessions = new Set()
  const files = new Map()
  let pendingReview = 0
  const pending = []
  const waiting = []

  const byId = new Map(list.map((todo) => [todo.id, todo]))
  for (const todo of list) {
    if (typeof todo.createdAt === 'number' && todo.createdAt >= since) created += 1

    // A declared blocker, while the record is still open: closed records clear it (model.js).
    if ((todo.waitingOn ?? '') !== '' && (todo.status === 'open' || todo.status === 'doing')) {
      const pointer = todo.waitingOnId ?? ''
      const target = pointer === '' ? undefined : byId.get(pointer)
      const closed = target !== undefined && (target.status === 'done' || target.status === 'cancelled' || target.status === 'archived')
      waiting.push({
        id: todo.id,
        seq: todo.seq ?? 0,
        title: todo.title,
        waitingOn: todo.waitingOn,
        waitingOnId: pointer,
        // When the row started waiting: the last time the field changed, from the trail;
        // `updatedAt` when the trail has rolled past it. Understates, never overstates.
        since: waitingSince(todo),
        ready: closed,
        prerequisite: closed ? { seq: target.seq ?? 0, title: target.title } : null,
      })
    }

    if (todo.status === 'done' && todo.review?.pending === true) {
      pendingReview += 1
      // Oldest first: the one most likely to have been forgotten is the one worth reading.
      const at = Number.isFinite(todo.doneAt) ? todo.doneAt : Number.isFinite(todo.updatedAt) ? todo.updatedAt : now
      pending.push({ id: todo.id, seq: todo.seq ?? 0, title: todo.title, at, by: todo.review?.by ?? 'agent' })
    }
    const completion = todo.completion
    if (completion === null || completion === undefined) continue
    const at = Number.isFinite(completion.at) ? completion.at : todo.doneAt
    if (!Number.isFinite(at) || at < since) continue

    const artifacts = Array.isArray(completion.artifacts) ? completion.artifacts : []
    finished.push({
      id: todo.id,
      seq: todo.seq ?? 0,
      title: todo.title,
      at,
      by: completion.by,
      summary: completion.summary ?? '',
      sessionId: completion.sessionId ?? '',
      reviewPending: todo.review?.pending === true,
      artifacts: artifacts.slice(0, 5).map((link) => ({ kind: link.kind, value: link.value, title: link.title })),
      artifactCount: artifacts.length,
    })

    if (typeof completion.sessionId === 'string' && completion.sessionId !== '') sessions.add(completion.sessionId)
    for (const link of artifacts) {
      if (link?.kind !== 'file') continue
      const path = String(link.value ?? '')
      if (path === '') continue
      const entry = files.get(path) ?? { path, count: 0, titles: [] }
      entry.count += 1
      if (entry.titles.length < 3) entry.titles.push(todo.title)
      files.set(path, entry)
    }
  }

  finished.sort((a, b) => b.at - a.at)
  pending.sort((a, b) => a.at - b.at)
  const topFiles = [...files.values()].sort((a, b) => b.count - a.count || a.path.localeCompare(b.path))

  return {
    since,
    days,
    finished,
    created,
    sessions: sessions.size,
    files: topFiles.slice(0, FILE_LIMIT),
    fileCount: topFiles.length,
    pendingReview,
    // What is blocked on somebody else, grouped by the words the writer used. The weekly
    // pass is where a person notices "three records are all waiting for the same restart" —
    // on the list they are three unrelated rows.
    waiting: {
      count: waiting.length,
      ready: waiting
        .filter((item) => item.ready)
        .sort((a, b) => a.since - b.since)
        .map((item) => ({
          id: item.id,
          seq: item.seq,
          title: item.title,
          waitingOn: item.waitingOn,
          waitingOnId: item.waitingOnId,
          prerequisite: item.prerequisite,
        })),
      groups: waitingGroups(waiting, now),
    },
    // "Confirm what the agents finished" is a weekly pass, so the report carries the queue
    // itself instead of a bare number: one look, one button, done.
    review: {
      count: pendingReview,
      oldestDays: pending.length === 0 ? 0 : Math.max(0, Math.floor((now - pending[0].at) / 86_400_000)),
      items: pending.slice(0, REVIEW_LIMIT).map((item) => ({
        ...item,
        days: Math.max(0, Math.floor((now - item.at) / 86_400_000)),
      })),
      truncated: pending.length > REVIEW_LIMIT,
    },
  }
}

/**
 * When a record started waiting, as best the trail can say.
 *
 * `applyPatch` stamps `updatedAt` when the field changes and names it in the activity summary,
 * so the newest entry that mentions `waitingOn` is the last change; anything after it (a note,
 * a status edit) only makes the record look *younger* than its wait. Falling back to
 * `updatedAt` therefore understates, which is the only safe direction for this number.
 *
 * @param {object} todo
 * @returns {number}
 */
function waitingSince(todo) {
  const entries = Array.isArray(todo.activity) ? todo.activity : []
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index]
    if (typeof entry?.summary === 'string' && entry.summary.includes('waitingOn') && Number.isFinite(entry.at)) {
      return entry.at
    }
  }
  return Number.isFinite(todo.updatedAt) ? todo.updatedAt : Number.isFinite(todo.createdAt) ? todo.createdAt : 0
}

/**
 * The same prerequisite, in the same words, on several rows.
 *
 * Grouped case-insensitively on the text the writer typed: that is the whole point of the
 * feature — "重启 DSH" written three times is one fact, and the report says so once.
 *
 * @param {object[]} items
 * @param {number} now
 * @returns {Array<{ text: string, count: number, oldestDays: number, seqs: number[] }>}
 */
function waitingGroups(items, now) {
  const groups = new Map()
  for (const item of items) {
    const key = String(item.waitingOn).toLowerCase()
    const entry = groups.get(key) ?? { text: item.waitingOn, count: 0, oldestDays: 0, seqs: [] }
    entry.count += 1
    if (entry.seqs.length < 8 && Number.isInteger(item.seq) && item.seq > 0) entry.seqs.push(item.seq)
    const days = item.since > 0 ? Math.max(0, Math.floor((now - item.since) / 86_400_000)) : 0
    if (days > entry.oldestDays) entry.oldestDays = days
    groups.set(key, entry)
  }
  return [...groups.values()].sort((a, b) => b.count - a.count || b.oldestDays - a.oldestDays || a.text.localeCompare(b.text))
}
