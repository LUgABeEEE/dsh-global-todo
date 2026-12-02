import { strict as assert } from 'node:assert'
import test from 'node:test'

import { weeklyReport } from '../lib/report.js'

const NOW = Date.parse('2026-11-03T10:00:00+08:00')
const DAY = 86_400_000

/** @param {object} [overrides] */
function todo(overrides = {}) {
  return {
    id: 't-00000001',
    seq: 1,
    title: '等你定一下发布顺序',
    description: '',
    status: 'open',
    priority: 'normal',
    dueAt: null,
    tags: [],
    steps: [],
    links: [],
    notes: [],
    activity: [],
    originDir: '/srv/demo',
    createdAt: NOW - 3 * DAY,
    updatedAt: NOW - 3 * DAY,
    ...overrides,
  }
}

test('the week carries the review queue itself, oldest first', () => {
  // Confirming is a weekly batch, so a bare count is not enough to act on: the report lists
  // the claims, oldest first, with how long each has waited.
  const waiting = (id, seq, title, days) =>
    todo({
      id,
      seq,
      title,
      status: 'done',
      doneAt: NOW - days * DAY,
      review: { pending: true, at: NOW - days * DAY, by: 'agent' },
      completion: { at: NOW - days * DAY, by: 'agent', summary: 'done', sessionId: '', artifacts: [] },
    })
  const report = weeklyReport([waiting('t-a', 2, '三天前的', 3), waiting('t-b', 1, '两周前的', 14), todo()], { now: NOW })

  assert.equal(report.review.count, 2)
  assert.equal(report.pendingReview, 2, 'the old number keeps its meaning')
  assert.equal(report.review.oldestDays, 14)
  assert.deepEqual(report.review.items.map((item) => item.id), ['t-b', 't-a'], 'oldest first')
  assert.deepEqual(report.review.items.map((item) => item.days), [14, 3])
  assert.equal(report.review.truncated, false)
  assert.equal(report.review.items[0].seq, 1, 'the seq travels, so the panel can name the row')
})

test('an empty queue is reported as empty, not as a missing field', () => {
  const report = weeklyReport([todo()], { now: NOW })
  assert.deepEqual(report.review, { count: 0, oldestDays: 0, items: [], truncated: false })
})

test('the week groups what several records wait for, and names the ones a closed prerequisite frees', () => {
  const prerequisite = todo({ id: 't-p', seq: 9, title: '重启 DSH', status: 'done', doneAt: NOW - DAY })
  const first = todo({ id: 't-a', seq: 1, title: '测 TRAE', waitingOn: '重启 DSH', waitingOnId: 't-p', updatedAt: NOW - 2 * DAY })
  const second = todo({ id: 't-b', seq: 2, title: 'PATHEXT', waitingOn: '重启 DSH', updatedAt: NOW - 5 * DAY })
  const other = todo({ id: 't-c', seq: 3, title: '跟踪审稿', waitingOn: 'Elsevier 回复', updatedAt: NOW - DAY })
  const closed = todo({ id: 't-d', seq: 4, title: '已经关了', status: 'done', waitingOn: '重启 DSH' })

  const report = weeklyReport([prerequisite, first, second, other, closed], { now: NOW })
  assert.equal(report.waiting.count, 3, 'a closed record waits for nothing')
  assert.deepEqual(
    report.waiting.groups.map((group) => [group.text, group.count]),
    [['重启 DSH', 2], ['Elsevier 回复', 1]],
    'one fact, said once',
  )
  assert.equal(report.waiting.ready.length, 1, 'only the pointer whose prerequisite closed')
  assert.equal(report.waiting.ready[0].id, 't-a')
  assert.equal(report.waiting.ready[0].prerequisite.seq, 9)
  assert.deepEqual(report.waiting.groups[0].seqs, [1, 2])
})
