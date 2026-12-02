/**
 * Keeping the board short enough that somebody reads it.
 *
 * Measured before this existed (2026-11-04): 98 unfinished records, ~3 closed on a typical day,
 * 4 due within 24 hours, and not one record older than 14 days untouched — so this was never a
 * "delete the zombies" problem. The board simply grew faster than it drained, and a board that
 * takes a month to clear is a board nobody opens.
 *
 * Two mechanisms, and neither decides that any work is finished:
 *
 *  - **park** (`someday`): a record that is real but not today's problem. Off the board, out of
 *    its counts, one click back.
 *  - **a board budget** (`listLimit`): when it is full, an agent-written record waits in the inbox
 *    with the reason, exactly like an undated one. Nothing is dropped.
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { boardSize, createService, LIST_LIMIT } from '../lib/service.js'
import { createStore } from '../lib/store.js'
import { counts, isSomeday, SOMEDAY_TAG } from '../lib/model.js'

async function harness(config = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), 'gt-board-'))
  const store = createStore({ file: path.join(dir, 'todos.json') })
  const service = createService({ store, config: { requireExistingFiles: false, ...config } })
  return { dir, store, service, cleanup: () => rm(dir, { recursive: true, force: true, maxRetries: 3 }) }
}

const deadline = '2026-12-31T10:00'

test('a parked record leaves the board and takes its counts with it', async () => {
  const env = await harness()
  try {
    const todo = await env.service.create({ title: '这条不急', dueAt: deadline }, { by: 'agent', source: 'tool' })
    assert.equal((await env.service.list({ status: 'active' })).todos.length, 1)

    await env.service.update(todo.id, { tags: [SOMEDAY_TAG] }, { by: 'human' })
    const active = await env.service.list({ status: 'active' })
    assert.equal(active.todos.length, 0, 'off the board')
    assert.equal(active.counts.someday, 1, 'and counted in its own bucket')
    assert.equal(active.counts.total, 0, 'the board count describes the board, not the file')
    assert.equal(active.todos.some((item) => item.id === todo.id), false)

    // Still there, still open, one filter away.
    const parked = await env.service.list({ status: 'someday' })
    assert.deepEqual(parked.todos.map((item) => item.id), [todo.id])
    assert.equal(parked.todos[0].status, 'open', 'parking is not a decision about the work')

    // And back again.
    await env.service.update(todo.id, { tags: [] }, { by: 'human' })
    assert.equal((await env.service.list({ status: 'active' })).todos.length, 1)
  } finally {
    await env.cleanup()
  }
})

test('a full board sends the next agent record to the inbox, and drops nothing', async () => {
  const env = await harness({ listLimit: 2 })
  try {
    const first = await env.service.create({ title: 'A', dueAt: deadline }, { by: 'agent', source: 'tool' })
    const second = await env.service.create({ title: 'B', dueAt: deadline }, { by: 'agent', source: 'tool' })
    assert.equal((first.tags ?? []).includes('inbox'), false)
    assert.equal((second.tags ?? []).includes('inbox'), false)

    const third = await env.service.create({ title: 'C', dueAt: deadline }, { by: 'agent', source: 'tool' })
    assert.ok((third.tags ?? []).includes('inbox'), 'the third waits instead of joining')
    assert.equal(third.inboxReason, 'list-full', 'and says why')
    assert.equal((await env.service.list({ status: 'active' })).todos.length, 2, 'the board did not grow')

    // Closing one opens the door again; nothing had to be deleted to make room.
    await env.service.complete(second.id, { summary: '做完了' }, { by: 'human' })
    const fourth = await env.service.create({ title: 'D', dueAt: deadline }, { by: 'agent', source: 'tool' })
    assert.equal((fourth.tags ?? []).includes('inbox'), false)
  } finally {
    await env.cleanup()
  }
})

test('a person is never turned away by their own board limit', async () => {
  const env = await harness({ listLimit: 1 })
  try {
    await env.service.create({ title: 'agent 写的', dueAt: deadline }, { by: 'agent', source: 'tool' })
    const mine = await env.service.create({ title: '我自己加的', dueAt: deadline }, { by: 'human', source: 'human' })
    assert.equal((mine.tags ?? []).includes('inbox'), false, 'a limit that refuses its owner is the plugin arguing')
    // The board is now over budget — that is visible, not prevented.
    const active = await env.service.list({ status: 'active' })
    assert.equal(active.todos.length, 2)
  } finally {
    await env.cleanup()
  }
})

test('parked records do not count against the budget', async () => {
  const env = await harness({ listLimit: 1 })
  try {
    const first = await env.service.create({ title: 'A', dueAt: deadline }, { by: 'agent', source: 'tool' })
    await env.service.update(first.id, { tags: [SOMEDAY_TAG] }, { by: 'human' })
    const second = await env.service.create({ title: 'B', dueAt: deadline }, { by: 'agent', source: 'tool' })
    assert.equal((second.tags ?? []).includes('inbox'), false, 'a parked record freed the slot')
  } finally {
    await env.cleanup()
  }
})

test('0 disables the cap, so a deployment can opt out', async () => {
  // `0` is the escape hatch, and it must not quietly re-enable itself through the normalizer.
  // The daily allowance is a different gate and still applies — that is why this asserts on the
  // reason rather than on "nothing ever waits".
  // Both ceilings off: they are separate rules and the point of this case is the board one.
  const env = await harness({ listLimit: 0, dailyRecordLimit: 0 })
  try {
    for (let index = 0; index < 12; index += 1) {
      const todo = await env.service.create({ title: 'row ' + index, dueAt: deadline }, { by: 'agent', source: 'tool' })
      assert.notEqual(todo.inboxReason, 'list-full', 'the board never fills when the cap is off')
    }
  } finally {
    await env.cleanup()
  }
})

test('the limit is read on every create, not captured once', async () => {
  // The panel changes this while the plugin is running; a value folded into the service at mount
  // would make the switch look saved and do nothing until a restart.
  let limit = 1
  const dir = await mkdtemp(path.join(tmpdir(), 'gt-board-live-'))
  const store = createStore({ file: path.join(dir, 'todos.json') })
  try {
    const service = createService({ store, config: { requireExistingFiles: false, listLimit: () => limit } })
    await service.create({ title: 'A', dueAt: deadline }, { by: 'agent', source: 'tool' })
    const gated = await service.create({ title: 'B', dueAt: deadline }, { by: 'agent', source: 'tool' })
    assert.equal(gated.inboxReason, 'list-full')

    limit = 0
    const allowed = await service.create({ title: 'C', dueAt: deadline }, { by: 'agent', source: 'tool' })
    assert.equal((allowed.tags ?? []).includes('inbox'), false, 'turning it off takes effect immediately')
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 3 })
  }
})

test('the budget numbers agree with the records', async () => {
  const env = await harness({ listLimit: 2 })
  try {
    await env.service.create({ title: 'board 1', dueAt: deadline }, { by: 'agent', source: 'tool' })
    const parked = await env.service.create({ title: 'parked', dueAt: deadline }, { by: 'agent', source: 'tool' })
    await env.service.update(parked.id, { tags: [SOMEDAY_TAG] }, { by: 'human' })
    const gated = await env.service.create({ title: 'board 2', dueAt: deadline }, { by: 'agent', source: 'tool' })
    await env.service.create({ title: 'waits', dueAt: deadline }, { by: 'agent', source: 'tool' })

    const all = await env.store.all()
    assert.equal(boardSize(all), 2, 'the board size is derived, never counted separately')
    const summary = counts(all)
    assert.equal(summary.someday, 1)
    assert.equal(summary.total, 2, 'inbox rows are outside the board count')
    assert.equal((gated.tags ?? []).includes('inbox'), false)
  } finally {
    await env.cleanup()
  }
})

test('the default budget is twenty', () => {
  assert.equal(LIST_LIMIT, 20)
  assert.equal(isSomeday({ tags: ['SOMEDAY'] }), true, 'the tag is matched case-insensitively')
  assert.equal(isSomeday({ tags: ['other'] }), false)
})

test('confirming out of the inbox cannot walk past a full board', async () => {
  // The hole this closes, measured on 2026-11-04: the 0.22.0 sweep moved 68 records into the
  // inbox, and 37 of them were confirmed back onto the board within six days. Intake to the board
  // had halved, the board stayed at ~93 — the gate was a formality because 收下 was free.
  const env = await harness({ listLimit: 1 })
  try {
    const first = await env.service.create({ title: 'A', dueAt: deadline }, { by: 'agent', source: 'tool' })
    const waiting = await env.service.create({ title: 'B' }, { by: 'agent', source: 'tool' })
    assert.equal(waiting.inboxReason, 'no-due', 'no deadline, so it waits')

    await assert.rejects(
      () => env.service.update(waiting.id, { tags: [] }, { by: 'agent' }),
      (error) => error.code === 'list-full',
      'an agent cannot confirm a record onto a full board',
    )
    assert.ok((await env.service.get(waiting.id)).tags.includes('inbox'), 'the record stayed where it was')

    // A person is the owner: the number goes over budget, the click is not blocked.
    await env.service.update(waiting.id, { tags: [] }, { by: 'human' })
    assert.equal((await env.service.get(waiting.id)).tags.includes('inbox'), false)

    // And closing makes room for the agent path too: the refusal is about the state, not a
    // permanent ban on the record.
    await env.service.complete(first.id, { summary: '关掉一条' }, { by: 'human' })
    await env.service.complete(waiting.id, { summary: '另一条也关了' }, { by: 'human' })
    const third = await env.service.create({ title: 'C' }, { by: 'agent', source: 'tool' })
    await env.service.update(third.id, { tags: [] }, { by: 'agent' })
    assert.equal((await env.service.get(third.id)).tags.includes('inbox'), false)
  } finally {
    await env.cleanup()
  }
})

test('a finished record leaves the file after the retention window', async () => {
  // The store is a work list, not an archive: measured 2026-11-05 it held 434 records of which
  // 375 were finished. The panel showed six.
  const env = await harness({ requireExistingFiles: false })
  try {
    const old = await env.service.create({ title: '很久以前做完的', dueAt: deadline }, { by: 'agent', source: 'tool' })
    await env.service.complete(old.id, { summary: '做完了' }, { by: 'human' })
    const fresh = await env.service.create({ title: '刚做完的', dueAt: deadline }, { by: 'agent', source: 'tool' })
    await env.service.complete(fresh.id, { summary: '刚做完' }, { by: 'human' })

    // Age the first one past the window by rewriting its completion stamp.
    const doc = await env.store.read()
    const record = doc.todos.find((todo) => todo.id === old.id)
    record.doneAt = Date.now() - 30 * 86_400_000
    record.updatedAt = record.doneAt
    await env.store.write(doc)

    const result = await env.service.purgeFinished({ days: 21 })
    assert.equal(result.removed, 1, 'only the one past the window')
    const after = await env.store.read()
    assert.equal(after.todos.some((todo) => todo.id === old.id), false, 'gone from the file')
    assert.equal(after.todos.some((todo) => todo.id === fresh.id), true, 'the recent one stays')
    assert.equal(after.trash.some((mark) => mark.id === old.id), true, 'and it left a tombstone, or a fold puts it back')
  } finally {
    await env.cleanup()
  }
})

test('a completion still waiting for a person is never purged', async () => {
  // Found in our own store on 2026-12-02: 21 records awaited a verdict and the oldest was 21.1
  // days old, so the retention sweep was about to delete a claim nobody had answered. The
  // tombstone is permanent — deleting the question is not the same as deleting finished work.
  const env = await harness({ requireExistingFiles: false })
  try {
    const waiting = await env.service.create({ title: '等一个人点头' }, { by: 'agent', source: 'tool' })
    await env.service.complete(waiting.id, { summary: 'Agent 说做完了' }, { by: 'agent' })

    const answered = await env.service.create({ title: '已经点头了' }, { by: 'agent', source: 'tool' })
    await env.service.complete(answered.id, { summary: '做完了' }, { by: 'agent' })
    await env.service.review(answered.id, 'confirm', { by: 'human' })

    // Age both past the window.
    const doc = await env.store.read()
    for (const id of [waiting.id, answered.id]) {
      const record = doc.todos.find((todo) => todo.id === id)
      record.doneAt = Date.now() - 30 * 86_400_000
      record.updatedAt = record.doneAt
    }
    await env.store.write(doc)

    assert.deepEqual(await env.service.purgeFinished({ days: 21 }), { removed: 1 })
    const after = await env.store.read()
    assert.equal(after.todos.some((todo) => todo.id === waiting.id), true, 'the unanswered claim stays')
    assert.equal(after.todos.some((todo) => todo.id === answered.id), false, 'the answered one goes')
    assert.equal((after.todos.find((todo) => todo.id === waiting.id)?.review?.pending), true, 'and it still asks')

    // Answering it releases the record to the sweep.
    await env.service.review(waiting.id, 'confirm', { by: 'human' })
    assert.equal((await env.service.purgeFinished({ days: 21 })).removed, 1)
  } finally {
    await env.cleanup()
  }
})

test('0 days keeps everything', async () => {
  const env = await harness()
  try {
    const todo = await env.service.create({ title: '做完也不删', dueAt: deadline }, { by: 'agent', source: 'tool' })
    await env.service.complete(todo.id, { summary: 'done' }, { by: 'human' })
    assert.deepEqual(await env.service.purgeFinished({ days: 0 }), { removed: 0 })
    assert.equal((await env.store.read()).todos.some((item) => item.id === todo.id), true)
  } finally {
    await env.cleanup()
  }
})

test('the day has a writing allowance, and refusing is the point', async () => {
  const env = await harness({ dailyRecordLimit: 2, listLimit: 0 })
  try {
    await env.service.create({ title: 'A', dueAt: deadline }, { by: 'agent', source: 'tool' })
    await env.service.create({ title: 'B' }, { by: 'agent', source: 'tool' })
    // The inbox used to be a place records could pile up without limit: the list allowance only
    // counted what joined the list, so an agent could file sixteen and have eight wait here.
    await assert.rejects(
      () => env.service.create({ title: 'C', dueAt: deadline }, { by: 'agent', source: 'tool' }),
      (error) => error.code === 'capture-quota',
      'past the day allowance the answer is no, not another inbox entry',
    )
    assert.equal(await env.service.recordedToday(), 2)
    // A person is never refused: the allowance is about what an agent files on their behalf.
    const mine = await env.service.create({ title: '我自己加的' }, { by: 'human', source: 'human' })
    assert.equal(mine.title, '我自己加的')
  } finally {
    await env.cleanup()
  }
})