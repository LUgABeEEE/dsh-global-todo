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
