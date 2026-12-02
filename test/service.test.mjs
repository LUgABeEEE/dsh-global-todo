import { strict as assert } from 'node:assert'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { createTodo } from '../lib/model.js'
import { createService } from '../lib/service.js'
import { createStore } from '../lib/store.js'

/**
 * @param {{ requireExistingFiles?: boolean }} [config]
 * @param {{ now?: () => number }} [options] a controlled clock, for tests that assert ordering
 */
async function harness(config = {}, options = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), 'gt-service-'))
  const store = createStore({ file: path.join(dir, 'todos.json') })
  const service = createService({ store, config: { requireExistingFiles: false, ...config }, ...(options.now === undefined ? {} : { now: options.now }) })
  return { dir, store, service, cleanup: () => rm(dir, { recursive: true, force: true }) }
}

test('the human and the agent write through the same validated path', async () => {
  const env = await harness()
  try {
    const byHuman = await env.service.create({ title: '人加的' }, { by: 'human' })
    const byAgent = await env.service.create({ title: 'Agent 加的' }, { by: 'agent' })
    assert.equal(byHuman.createdBy, 'human')
    assert.equal(byAgent.createdBy, 'agent')
    assert.notEqual(byHuman.id, byAgent.id)
    await assert.rejects(() => env.service.create({ title: '' }, { by: 'agent' }), /标题不能为空/)
  } finally {
    await env.cleanup()
  }
})

test('filters cover active, single statuses, overdue and text search', async () => {
  const env = await harness()
  try {
    const open = await env.service.create({ title: '写周报', tags: ['工作'] })
    const doing = await env.service.create({ title: '改 bug' })
    const done = await env.service.create({ title: '买咖啡' })
    const late = await env.service.create({ title: '交材料', dueAt: '2020-01-01' })
    await env.service.setStatus(doing.id, 'doing')
    await env.service.setStatus(done.id, 'done')

    const active = await env.service.list({ status: 'active' })
    assert.deepEqual(
      active.todos.map((todo) => todo.title).sort(),
      ['交材料', '写周报', '改 bug'],
    )
    assert.equal((await env.service.list({ status: 'doing' })).todos.length, 1)
    assert.equal((await env.service.list({ status: 'all' })).todos.length, 4)
    assert.deepEqual((await env.service.list({ status: 'overdue' })).todos.map((todo) => todo.id), [late.id])
    assert.deepEqual((await env.service.list({ status: 'active', query: '周报' })).todos.map((todo) => todo.id), [open.id])
    assert.deepEqual((await env.service.list({ status: 'all', tag: '#工作' })).todos.map((todo) => todo.id), [open.id])
    assert.equal(active.counts.total, 4)
    assert.equal(active.counts.overdue, 1)
    await assert.rejects(() => env.service.list({ status: 'nonsense' }), /筛选条件只能是/)
    await assert.rejects(() => env.service.list({ sort: 'nonsense' }), /排序只能是/)
  } finally {
    await env.cleanup()
  }
})

test('the search box understands tag:, is:, has: and level: tokens', async () => {
  const env = await harness()
  try {
    const tagged = await env.service.create({ title: '写周报', tags: ['工作'], priority: 'urgent' })
    const late = await env.service.create({ title: '交材料', dueAt: '2020-01-01' })
    const attached = await env.service.create({ title: '看规格' })
    await env.service.addLink(attached.id, 'https://example.com/spec')
    const noted = await env.service.create({ title: '追进度' })
    await env.service.note(noted.id, '卡在授权')
    const done = await env.service.create({ title: '买咖啡' })
    await env.service.setStatus(done.id, 'done')

    const ids = async (query) => (await env.service.list({ status: 'all', query })).todos.map((todo) => todo.id)
    assert.deepEqual(await ids('tag:工作'), [tagged.id])
    assert.deepEqual(await ids('#工作'), [tagged.id])
    assert.deepEqual(await ids('level:p0'), [tagged.id], 'p0 is the friendly alias of urgent')
    assert.deepEqual(await ids('is:overdue'), [late.id])
    assert.deepEqual(await ids('has:link'), [attached.id])
    assert.deepEqual(await ids('has:note'), [noted.id])
    assert.deepEqual(await ids('is:done'), [done.id])
    // Free text still has to match every word, alongside the syntax tokens.
    assert.deepEqual(await ids('tag:工作 周报'), [tagged.id])
    assert.deepEqual(await ids('tag:工作 咖啡'), [])
    // A token nobody defined stays a search term rather than becoming a filter.
    assert.deepEqual(await ids('nonsense:thing'), [])
  } finally {
    await env.cleanup()
  }
})

test('is:stale asks the same question as the 陈旧 filter', async () => {
  // Discussion #8 asked for `is:stale` as the typed form of the 陈旧 view: a record with no
  // deadline never becomes overdue, so it would otherwise never surface. Both forms must answer
  // through `isStale`, which also excludes the inbox and anything already closed.
  let clock = Date.UTC(2026, 10, 1, 12)
  const env = await harness({}, { now: () => clock })
  try {
    const forgotten = await env.service.create({ title: '上个月想起的事' })
    clock += 25 * 24 * 60 * 60 * 1000
    const fresh = await env.service.create({ title: '今天想起的事' })
    clock += 5 * 24 * 60 * 60 * 1000

    const ids = async (query) => (await env.service.list({ status: 'all', query })).todos.map((todo) => todo.id)
    assert.deepEqual(await ids('is:stale'), [forgotten.id])
    assert.deepEqual(await ids('is:stale 今天'), [])
    // The chip and the token agree on the same store (the chip is `status: 'stale'`).
    assert.deepEqual((await env.service.list({ status: 'stale' })).todos.map((todo) => todo.id), [forgotten.id])
    assert.equal(fresh.id !== forgotten.id, true)
  } finally {
    await env.cleanup()
  }
})

test('sorting by created, updated, due and priority behaves predictably', async () => {
  // A stepping clock: three creates can land in the same millisecond on CI, and then the
  // timestamps alone cannot express the order this test is about. Same-millisecond ties are
  // covered by its own test below.
  let clock = 1_700_000_000_000
  const env = await harness({}, { now: () => (clock += 1000) })
  try {
    const first = await env.service.create({ title: 'first' })
    const second = await env.service.create({ title: 'second', dueAt: '2030-01-01' })
    const third = await env.service.create({ title: 'third', priority: 'high' })
    const ordered = await env.service.list({ status: 'all', sort: 'created' })
    assert.deepEqual(ordered.todos.map((todo) => todo.id), [third.id, second.id, first.id])
    const byDue = await env.service.list({ status: 'all', sort: 'due' })
    assert.equal(byDue.todos[0].id, second.id)
    // Every level the model can hold needs a rank. `urgent` was added without one,
    // so the comparator produced NaN and P0 items sorted last.
    const urgent = await env.service.create({ title: 'urgent', priority: 'urgent' })
    const low = await env.service.create({ title: 'low', priority: 'low' })
    const byPriority = await env.service.list({ status: 'all', sort: 'priority' })
    assert.deepEqual(
      byPriority.todos.map((todo) => todo.id),
      [urgent.id, third.id, second.id, first.id, low.id],
      'urgent -> high -> normal -> low, newest first inside a rank',
    )
    await env.service.update(first.id, { title: 'first again' })
    const byUpdated = await env.service.list({ status: 'all', sort: 'updated' })
    assert.equal(byUpdated.todos[0].id, first.id)
  } finally {
    await env.cleanup()
  }
})

test('a page cut by the limit reports what it matched', async () => {
  const env = await harness()
  try {
    for (const title of ['a', 'b', 'c']) await env.service.create({ title })
    const page = await env.service.list({ status: 'all', limit: 2 })
    assert.equal(page.todos.length, 2)
    assert.equal(page.matched, 3, 'matched counts before the page is cut')
    assert.equal(page.truncated, true)
    const whole = await env.service.list({ status: 'all', limit: 50 })
    assert.equal(whole.matched, 3)
    assert.equal(whole.truncated, false)
  } finally {
    await env.cleanup()
  }
})

test('bulk status and tags apply per record and report stale ids', async () => {
  const env = await harness()
  try {
    const first = await env.service.create({ title: 'first' })
    const second = await env.service.create({ title: 'second' })
    const tagged = await env.service.bulk([first.id, second.id, 't-missing'], { addTags: ['批量'] })
    assert.equal(tagged.updated, 2)
    assert.deepEqual(tagged.unmatched, ['t-missing'])
    assert.deepEqual((await env.service.get(first.id)).tags, ['批量'])

    const done = await env.service.bulk([first.id, second.id], { status: 'done' })
    assert.equal(done.updated, 2)
    assert.equal((await env.service.get(first.id)).status, 'done')

    // Archive is a status, and an archived record leaves the active view without
    // losing its history.
    await env.service.bulk([second.id], { status: 'archived' })
    assert.equal((await env.service.get(second.id)).status, 'archived')
    const active = await env.service.list({ status: 'active' })
    assert.ok(!active.todos.some((todo) => todo.id === second.id))
    const archived = await env.service.list({ status: 'archived' })
    assert.deepEqual(archived.todos.map((todo) => todo.id), [second.id])
  } finally {
    await env.cleanup()
  }
})

test('readable numbers are stable across deletes and backfilled for legacy files', async () => {
  const env = await harness()
  try {
    const first = await env.service.create({ title: 'first' })
    const second = await env.service.create({ title: 'second' })
    assert.equal(first.seq, 1)
    assert.equal(second.seq, 2)
    await env.service.remove(first.id)
    // Deleting #1 must not renumber #2.
    assert.equal((await env.service.get(second.id)).seq, 2)
    const third = await env.service.create({ title: 'third' })
    assert.equal(third.seq, 3)
  } finally {
    await env.cleanup()
  }
})

test('a legacy file without numbers is numbered in creation order on read', async () => {
  const env = await harness()
  try {
    const { writeFile } = await import('node:fs/promises')
    const path = await import('node:path')
    const legacy = {
      version: 1,
      todos: [
        { id: 't-b', title: 'B', createdAt: 2000, updatedAt: 2000, links: [], tags: [], activity: [] },
        { id: 't-a', title: 'A', createdAt: 1000, updatedAt: 1000, links: [], tags: [], activity: [] },
      ],
    }
    await writeFile(path.join(env.dir, 'todos.json'), JSON.stringify(legacy))
    // Re-open the same file through a new store so the read happens fresh.
    const { createStore } = await import('../lib/store.js')
    const store = createStore({ file: path.join(env.dir, 'todos.json') })
    const todos = await store.all()
    assert.deepEqual(todos.map((todo) => [todo.id, todo.seq]), [['t-b', 2], ['t-a', 1]])
  } finally {
    await env.cleanup()
  }
})

test('an import preview reports new and updated records without writing', async () => {
  const env = await harness()
  try {
    const existing = await env.service.create({ title: 'existing' })
    const doc = {
      todos: [
        { ...existing, title: 'existing (edited)' },
        { id: 't-new', title: 'new', createdAt: 1, updatedAt: 1, links: [], tags: [], activity: [] },
      ],
    }
    const preview = await env.service.importDocument(doc, { mode: 'merge', dryRun: true })
    assert.equal(preview.dryRun, true)
    assert.equal(preview.wouldCreate, 1)
    assert.equal(preview.wouldUpdate, 1)
    assert.equal((await env.service.list({ status: 'all' })).todos.length, 1)
    assert.equal((await env.service.get(existing.id)).title, 'existing')
  } finally {
    await env.cleanup()
  }
})

test('update reports changed fields, and unknown ids are a typed not-found', async () => {
  const env = await harness()
  try {
    const todo = await env.service.create({ title: 'A' })
    const outcome = await env.service.update(todo.id, { description: '细节', priority: 'high' })
    assert.deepEqual(outcome.changed, ['description', 'priority'])
    assert.equal(outcome.todo.description, '细节')
    await assert.rejects(() => env.service.get('t-missing'), (error) => error.code === 'not-found')
    await assert.rejects(() => env.service.update('t-missing', { title: 'x' }), (error) => error.code === 'not-found')
    await assert.rejects(() => env.service.remove(''), (error) => error.code === 'not-found')
  } finally {
    await env.cleanup()
  }
})

test('attachments can be added, listed and removed, and duplicates are reported', async () => {
  const env = await harness()
  try {
    const todo = await env.service.create({ title: 'A' })
    const first = await env.service.addLink(todo.id, 'https://example.com/spec')
    assert.equal(first.added, true)
    const duplicate = await env.service.addLink(todo.id, 'https://example.com/spec')
    assert.equal(duplicate.added, false)
    const doc = await env.service.addLink(todo.id, { kind: 'file', value: '/tmp/spec.md', title: '规格' })
    assert.equal(doc.todo.links.length, 2)
    const removed = await env.service.removeLink(todo.id, { key: `file\u0000/tmp/spec.md` })
    assert.equal(removed.removed.title, '规格')
    assert.equal(removed.todo.links.length, 1)
    assert.equal((await env.service.removeLink(todo.id, { index: 9 })).removed, null)
  } finally {
    await env.cleanup()
  }
})

test('existing-document checks are enforced when enabled', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'gt-links-'))
  try {
    const real = path.join(dir, 'real.md')
    await writeFile(real, '# real', 'utf8')
    const store = createStore({ file: path.join(dir, 'todos.json') })
    const service = createService({ store, config: { requireExistingFiles: true } })
    const todo = await service.create({ title: 'A' })
    const ok = await service.addLink(todo.id, real)
    assert.equal(ok.added, true)
    await assert.rejects(() => service.addLink(todo.id, path.join(dir, 'missing.md')), /找不到这个文件/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('removing a todo deletes only that record', async () => {
  const env = await harness()
  try {
    const keep = await env.service.create({ title: 'keep' })
    const drop = await env.service.create({ title: 'drop' })
    const removed = await env.service.remove(drop.id)
    assert.equal(removed.title, 'drop')
    const rest = await env.service.list({ status: 'all' })
    assert.deepEqual(rest.todos.map((todo) => todo.id), [keep.id])
  } finally {
    await env.cleanup()
  }
})

test('a removed todo can be restored verbatim, but never twice', async () => {
  const env = await harness()
  try {
    const todo = await env.service.create({ title: '手滑删掉的', description: '别丢', links: ['https://example.com/x'], tags: ['重要'] })
    const createdAt = todo.createdAt
    const removed = await env.service.remove(todo.id)
    assert.equal((await env.service.list({ status: 'all' })).todos.length, 0)

    const restored = await env.service.restore(removed, { by: 'human' })
    assert.equal(restored.id, todo.id)
    assert.equal(restored.createdAt, createdAt, 'the creation time must survive the round trip')
    assert.equal(restored.links.length, 1)
    assert.deepEqual(restored.tags, ['重要'])
    assert.equal(restored.activity.at(-1).kind, 'restored')
    assert.equal((await env.service.list({ status: 'all' })).todos.length, 1)

    await assert.rejects(() => env.service.restore(removed), /id 已存在/)
    await assert.rejects(() => env.service.restore({ title: 'no id' }), (error) => error.code === 'invalid-body')
  } finally {
    await env.cleanup()
  }
})

test('a dispatch result is recorded on the todo, including failures', async () => {
  const env = await harness()
  try {
    const todo = await env.service.create({ title: 'A' })
    await env.service.recordDispatch(todo.id, { mode: 'new', ok: true, sessionId: 'session-7' })
    let stored = await env.service.get(todo.id)
    assert.equal(stored.sessionId, 'session-7')
    assert.equal(stored.lastDispatch.ok, true)
    await env.service.recordDispatch(todo.id, { mode: 'auto', ok: false, error: '没有 agents 服务' })
    stored = await env.service.get(todo.id)
    assert.equal(stored.lastDispatch.error, '没有 agents 服务')
    assert.equal(await env.service.recordDispatch('t-missing', { mode: 'auto', ok: false }), null)
  } finally {
    await env.cleanup()
  }
})

test('the dispatch prompt carries the description, the attachments and the creation time', async () => {
  const env = await harness()
  try {
    const todo = await env.service.create({
      title: '把插件装上',
      description: '先备份 package.json',
      links: ['https://example.com/pr', { kind: 'file', value: '/tmp/plan.md', title: '方案' }],
      tags: ['发布'],
      dueAt: '2026-11-01',
    })
    const prompt = env.service.dispatchPrompt(await env.service.get(todo.id))
    assert.match(prompt, /把插件装上/)
    assert.match(prompt, /先备份 package.json/)
    assert.match(prompt, /https:\/\/example\.com\/pr/)
    assert.match(prompt, /\/tmp\/plan\.md/)
    assert.match(prompt, /方案/)
    assert.match(prompt, /global_todo_done/)
    assert.match(prompt, /summary/)
    assert.match(prompt, /artifacts/)
    assert.match(prompt, /不要\*\*把它标为完成/)
    assert.match(prompt, new RegExp(todo.id))
    assert.match(prompt, /加入于/)
  } finally {
    await env.cleanup()
  }
})

test('stats and describe report where the data lives', async () => {
  const env = await harness()
  try {
    await env.service.create({ title: 'A' })
    const stats = await env.service.stats()
    assert.equal(stats.total, 1)
    assert.equal(stats.open, 1)
    const described = await env.service.describe()
    assert.equal(described.kind, 'json')
    assert.match(described.file, /todos\.json$/)
    assert.equal(described.todos, 1)
  } finally {
    await env.cleanup()
  }
})

test('the write lock also protects two concurrent service calls', async () => {
  const env = await harness()
  try {
    await Promise.all(Array.from({ length: 15 }, (_value, index) => env.service.create({ title: `并发 ${index}` })))
    const all = await env.service.list({ status: 'all', limit: 100 })
    assert.equal(all.todos.length, 15)
    assert.equal(new Set(all.todos.map((todo) => todo.id)).size, 15)
  } finally {
    await env.cleanup()
  }
})

test('the plan travels with the hand-off as a numbered list', async () => {
  const env = await harness()
  try {
    const todo = await env.service.create({
      title: '发版',
      steps: ['跑 verify', { text: '打 tag', done: true }, '推公开仓库'],
    })
    const prompt = env.service.dispatchPrompt(await env.service.get(todo.id))
    assert.match(prompt, /共 3 步/)
    assert.match(prompt, /1\. 跑 verify/)
    assert.match(prompt, /2\. \[已完成\] 打 tag/, 'a done step still shows, marked as behind us')
    assert.match(prompt, /3\. 推公开仓库/)

    // No steps, no empty list heading.
    const bare = await env.service.create({ title: '没有计划的活' })
    assert.doesNotMatch(env.service.dispatchPrompt(await env.service.get(bare.id)), /^步骤（共/m)
  } finally {
    await env.cleanup()
  }
})

test('awaitingReview names the finished todos a person still has to confirm', async () => {
  const env = await harness()
  try {
    const open = await env.service.create({ title: '还没做' }, { by: 'human' })
    const claimed = await env.service.create({ title: 'agent 说做完了' }, { by: 'human' })
    await env.service.complete(claimed.id, { summary: 'agent 的结论' }, { by: 'agent' })

    const list = await env.service.awaitingReview()
    assert.equal(list.length, 1, 'only the agent-claimed one counts')
    assert.equal(list[0].id, claimed.id)
    assert.equal(list[0].title, 'agent 说做完了')
    assert.equal(list[0].seq, claimed.seq)
    assert.ok(Number.isFinite(list[0].doneAt) && list[0].doneAt > 0)
    assert.equal(list.some((item) => item.id === open.id), false)

    await env.service.review(claimed.id, 'confirm', { by: 'human' })
    assert.deepEqual(await env.service.awaitingReview(), [], 'confirming removes it from the queue')
  } finally {
    await env.cleanup()
  }
})

test('todos created in the same millisecond still sort newest first', async () => {
  // The flake CI found: the comparator returned 0 for equal timestamps, so the order was
  // whatever the sort happened to do. `seq` breaks the tie deterministically.
  const frozen = 1_700_000_000_000
  const env = await harness({}, { now: () => frozen })
  try {
    const first = await env.service.create({ title: 'first' })
    const second = await env.service.create({ title: 'second' })
    const third = await env.service.create({ title: 'third' })
    assert.equal(first.createdAt, third.createdAt, 'the test only means something when they really tie')
    for (const sort of ['created', 'updated']) {
      const ordered = await env.service.list({ status: 'all', sort })
      assert.deepEqual(ordered.todos.map((todo) => todo.id), [third.id, second.id, first.id], sort)
    }
  } finally {
    await env.cleanup()
  }
})

test('before: and after: bound the deadline, and a partial date stays a search term', async () => {
  const env = await harness()
  try {
    const early = await env.service.create({ title: '早的', dueAt: '2026-10-01' })
    const late = await env.service.create({ title: '晚的', dueAt: '2026-11-01' })
    await env.service.create({ title: '没有截止' })
    const ids = async (query) => (await env.service.list({ status: 'all', query })).todos.map((todo) => todo.id)

    assert.deepEqual(await ids('before:2026-10-15'), [early.id])
    assert.deepEqual(await ids('after:2026-10-15'), [late.id])
    // Two bounds in one query: compare as a set, because the default order is by creation
    // time and two creates can share a millisecond.
    assert.deepEqual((await ids('after:2026-09-01 before:2026-12-01')).sort(), [early.id, late.id].sort())
    assert.deepEqual(await ids('before:2026-10-01'), [], 'before is strict: the bound day itself is excluded')
    // A half-typed bound must not throw on every keystroke; it simply filters nothing.
    assert.deepEqual(await ids('before:2026'), [])
    assert.deepEqual(await ids('after:tomorrow'), [])
  } finally {
    await env.cleanup()
  }
})

test('annotateLinks flags a dead image as well as a dead document', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'gt-annotate-'))
  const alive = path.join(dir, 'a.md')
  const shot = path.join(dir, 'shot.png')
  await writeFile(alive, 'x')
  await writeFile(shot, 'x')
  const env = await harness()
  try {
    const todo = await env.service.create({
      title: '附件健康',
      links: [
        { value: alive },
        { value: path.join(dir, 'gone.md') },
        { kind: 'image', value: shot },
        { kind: 'image', value: path.join(dir, 'gone.png') },
      ],
    }, { by: 'human' })
    const annotated = env.service.annotateLinks(todo)
    assert.equal(annotated.links[0].missing, undefined, 'a live document is not flagged')
    assert.equal(annotated.links[1].missing, true, 'a dead document is flagged')
    assert.equal(annotated.links[2].missing, undefined, 'a live image is not flagged')
    assert.equal(annotated.links[3].missing, true, 'a dead image is flagged, so the panel shows a chip instead of a broken frame')
  } finally {
    await env.cleanup()
    await rm(dir, { recursive: true, force: true })
  }
})

test('every tab counts what it lists, including a record closed before it was admitted (#18 / #19)', async () => {
  const env = await harness()
  try {
    // Exactly the record 0.23.2 left behind: admitted to the inbox for having no deadline, then
    // completed by an agent before a person ever answered, with the tag still on it. The panel
    // counted it under 完成 / 待确认 and listed it in neither tab.
    const legacy = createTodo({ id: 't-legacy', title: '在收件箱里被勾掉的' }, { now: 1 })
    await writeFile(
      path.join(env.dir, 'todos.json'),
      JSON.stringify({
        version: 2,
        todos: [
          {
            ...legacy,
            status: 'done',
            doneAt: 2,
            review: { pending: true, at: 2, by: 'agent' },
            tags: ['inbox'],
            inboxReason: 'no-due',
          },
        ],
        trash: [],
      }),
    )

    const done = await env.service.list({ status: 'done' })
    assert.equal(done.todos.length, 1, 'a completed record is listed under 完成')
    assert.equal(done.counts.done, 1)
    assert.equal(done.counts.review, 1, 'and it is still waiting for a person')
    const inbox = await env.service.list({ status: 'active', tag: 'inbox' })
    assert.equal(inbox.todos.length, 0)
    assert.equal(inbox.counts.inbox, 0, 'nothing waits in the inbox once it is closed')

    // The invariant behind the whole fix: no tab may count a row it does not list.
    for (const [filter, key] of [
      ['all', 'total'],
      ['open', 'open'],
      ['doing', 'doing'],
      ['done', 'done'],
      ['cancelled', 'cancelled'],
      ['archived', 'archived'],
    ]) {
      const page = await env.service.list({ status: filter })
      assert.equal(page.todos.length, page.counts[key], `${filter}: the number matches the rows`)
    }
  } finally {
    await env.cleanup()
  }
})

test('the weekly pass answers every pending claim in one write', async () => {
  const env = await harness()
  try {
    const first = await env.service.create({ title: '第一条' }, { by: 'agent', source: 'tool' })
    const second = await env.service.create({ title: '第二条' }, { by: 'agent', source: 'tool' })
    const already = await env.service.create({ title: '已经确认过' }, { by: 'agent', source: 'tool' })
    for (const id of [first.id, second.id, already.id]) await env.service.complete(id, { summary: 'done' }, { by: 'agent' })
    await env.service.review(already.id, 'confirm', { by: 'human' })

    const result = await env.service.confirmAllReview({ by: 'human' })
    assert.equal(result.confirmed, 2, 'only the claims still waiting')
    assert.deepEqual(result.ids.sort(), [first.id, second.id].sort())
    for (const id of [first.id, second.id]) {
      const record = await env.service.get(id)
      assert.equal(record.review, null, 'answered')
      assert.equal(record.status, 'done', 'confirming keeps the work finished')
    }
    assert.deepEqual(await env.service.confirmAllReview({ by: 'human' }), { confirmed: 0, ids: [] }, 'a second pass is a no-op')
  } finally {
    await env.cleanup()
  }
})

test('a record can name the record it waits for, and the pointer survives a rename', async () => {
  const env = await harness()
  try {
    const prerequisite = await env.service.create({ title: '重启 DSH', dueAt: '2026-12-10' }, { by: 'human' })
    const waiting = await env.service.create({ title: '测 TRAE', waitingOn: `#${prerequisite.seq}` }, { by: 'human' })
    assert.equal(waiting.waitingOnId, prerequisite.id, 'stored as an id: seq is renumbered by a fold')
    assert.equal(waiting.waitingOn, '重启 DSH')

    // The row carries the live name of the prerequisite, so a rename or renumber still reads.
    await env.service.update(prerequisite.id, { title: '重启 DSH 并验证白名单' }, { by: 'human' })
    const listed = (await env.service.list({ status: 'all' })).todos.find((todo) => todo.id === waiting.id)
    assert.equal(listed.waitingFor.title, '重启 DSH 并验证白名单')
    assert.equal(listed.waitingFor.closed, false)

    // Closing the prerequisite makes the hint, not a status change.
    await env.service.complete(prerequisite.id, { summary: '重启好了' }, { by: 'agent' })
    const after = (await env.service.list({ status: 'all' })).todos.find((todo) => todo.id === waiting.id)
    assert.equal(after.waitingFor.closed, true)
    assert.equal(after.status, 'open', 'the waiting record still belongs to the person')

    // Free text is the other spelling; clearing it releases the row.
    await env.service.update(waiting.id, { waitingOn: 'Elsevier 回复' }, { by: 'human' })
    const text = await env.service.get(waiting.id)
    assert.equal(text.waitingOn, 'Elsevier 回复')
    assert.equal(text.waitingOnId, '', 'the old pointer is gone with the sentence')
    await env.service.update(waiting.id, { waitingOn: '' }, { by: 'human' })
    assert.equal((await env.service.get(waiting.id)).waitingOn, '')
  } finally {
    await env.cleanup()
  }
})

test('a reference that names nothing is refused, not stored as text', async () => {
  const env = await harness()
  try {
    await assert.rejects(() => env.service.create({ title: 'x', waitingOn: '#999' }, { by: 'human' }), /没有 #999 这条记录/)
    const self = await env.service.create({ title: '自己等自己' }, { by: 'human' })
    await assert.rejects(() => env.service.update(self.id, { waitingOn: `#${self.seq}` }, { by: 'human' }), /不能等自己/)
  } finally {
    await env.cleanup()
  }
})

test('waiting: finds every record that waits on the same words', async () => {
  const env = await harness()
  try {
    const restart = await env.service.create({ title: '测 TRAE', waitingOn: '重启 DSH' }, { by: 'human' })
    const restart2 = await env.service.create({ title: 'PATHEXT', waitingOn: '重启   DSH' }, { by: 'human' })
    const reviewers = await env.service.create({ title: '跟踪审稿', waitingOn: 'Elsevier 回复' }, { by: 'human' })
    const ids = async (query) => (await env.service.list({ status: 'all', query })).todos.map((todo) => todo.id).sort()
    assert.deepEqual(await ids('waiting:重启'), [restart.id, restart2.id].sort())
    assert.deepEqual(await ids('waiting:elsevier'), [reviewers.id], 'case-insensitive')
    assert.deepEqual(await ids('waiting:NAS'), [])
  } finally {
    await env.cleanup()
  }
})

test('the dispatch prompt says what the record waits for', async () => {
  const env = await harness()
  try {
    const todo = await env.service.create({ title: '测 TRAE', waitingOn: '重启 DSH' }, { by: 'human' })
    const prompt = env.service.dispatchPrompt(todo)
    assert.match(prompt, /在等：重启 DSH/)
    assert.match(prompt, /不要标记完成/)
    const plain = await env.service.create({ title: '普通' }, { by: 'human' })
    assert.doesNotMatch(env.service.dispatchPrompt(plain), /在等：/)
  } finally {
    await env.cleanup()
  }
})
