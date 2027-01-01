import { strict as assert } from 'node:assert'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { createService } from '../lib/service.js'
import { createStore } from '../lib/store.js'
import { ROUTE_BASE, createRoutes, isLoopbackRequest, statusForCode } from '../lib/routes.js'

/** @returns {object} a response double that records what was written */
function makeRes() {
  return {
    statusCode: 0,
    headers: {},
    body: '',
    writableEnded: false,
    setHeader(name, value) {
      this.headers[name.toLowerCase()] = value
    },
    end(chunk) {
      this.body = chunk ?? ''
      this.writableEnded = true
    },
    json() {
      return this.body === '' ? null : JSON.parse(this.body)
    },
  }
}

/**
 * @param {{ method?: string, url?: string, body?: string, headers?: object, address?: string }} [options]
 */
function makeReq(options = {}) {
  const body = options.body ?? ''
  return {
    method: options.method ?? 'GET',
    url: options.url ?? ROUTE_BASE,
    headers: options.headers ?? { host: '127.0.0.1:3080' },
    socket: { remoteAddress: options.address ?? '127.0.0.1' },
    async *[Symbol.asyncIterator]() {
      if (body !== '') yield Buffer.from(body, 'utf8')
    },
  }
}

async function harness(options = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), 'gt-routes-'))
  const store = createStore({ file: path.join(dir, 'todos.json') })
  const service = createService({ store, config: { requireExistingFiles: false } })
  const dispatched = []
  const dispatcher = {
    modes: ['auto', 'bound', 'new', 'current'],
    capabilities: () => ({ agents: true, agentPresets: true, agentDefaultModel: true, workspaceRegistry: true }),
    sessionAlive: (sessionId) => sessionId === 'session-live',
    sessionDir: (sessionId) => (sessionId === 'session-live' ? '/home/me/projects/live' : ''),
    dispatch: async (id, request) => {
      dispatched.push({ id, request })
      return { todo: await service.get(id), mode: request.mode ?? 'auto', sessionId: 'session-fake', reused: false }
    },
    requestCapture: async (request) => {
      if (request?.sessionId === undefined || request.sessionId === '') {
        const error = new Error('找不到「当前对话」')
        error.code = 'dispatch-failed'
        throw error
      }
      return { sessionId: request.sessionId, requested: true }
    },
  }
  const routes = createRoutes({
    service,
    dispatcher,
    version: '0.1.0-test',
    ...(options.completion === undefined ? {} : { completion: options.completion }),
    ...(options.target === undefined ? {} : { target: options.target }),
    ...(options.connection === undefined ? {} : { connection: options.connection }),
    ...(options.rootCtx === undefined ? {} : { rootCtx: options.rootCtx }),
    ...(options.diagnostics === undefined ? {} : { diagnostics: options.diagnostics }),
    ...(options.logger === undefined ? {} : { logger: options.logger }),
    ...(options.settings === undefined ? {} : { settings: options.settings }),
    ...(options.sessionTail === undefined ? {} : { sessionTail: options.sessionTail }),
    ...(options.modulesInfo === undefined ? {} : { modulesInfo: options.modulesInfo }),
  })
  const call = async (suffix, request) => {
    const route = routes.find((candidate) => candidate.path === `${ROUTE_BASE}${suffix}`)
    assert.ok(route !== undefined, `no route for ${suffix}`)
    const response = makeRes()
    await route.handler(request, response)
    return response
  }
  return { dir, service, routes, call, dispatched, cleanup: () => rm(dir, { recursive: true, force: true }) }
}


test('ingest is closed until enabled, refuses a wrong token, and writes through the service', async () => {
  const state = { ingestEnabled: false, ingestToken: 'secret-token-1234567890', ingestSources: ['mail'], ingestConfirmBelow: 0.8 }
  const env = await harness({ settings: { get: () => state } })
  try {
    const disabled = await env.call('/ingest', makeReq({ method: 'POST', url: `${ROUTE_BASE}/ingest`, body: JSON.stringify({ items: [] }) }))
    assert.equal(disabled.statusCode, 403)

    state.ingestEnabled = true
    const wrong = await env.call('/ingest', makeReq({ method: 'POST', url: `${ROUTE_BASE}/ingest`, headers: { host: '127.0.0.1:3080', authorization: 'Bearer nope' }, body: JSON.stringify({ items: [] }) }))
    assert.equal(wrong.statusCode, 401)

    const items = [{ title: '来自邮件的事', source: { kind: 'mail' }, confidence: 0.4 }]
    const dry = await env.call('/ingest', makeReq({ method: 'POST', url: `${ROUTE_BASE}/ingest`, headers: { host: '127.0.0.1:3080', authorization: 'Bearer secret-token-1234567890' }, body: JSON.stringify({ items, dryRun: true }) }))
    assert.equal(dry.statusCode, 200)
    assert.equal(dry.json().data.preview.length, 1)
    assert.equal((await env.service.list({ status: 'all' })).todos.length, 0)

    const real = await env.call('/ingest', makeReq({ method: 'POST', url: `${ROUTE_BASE}/ingest`, headers: { host: '127.0.0.1:3080', authorization: 'Bearer secret-token-1234567890' }, body: JSON.stringify({ items }) }))
    assert.equal(real.statusCode, 200)
    assert.equal(real.json().data.accepted, 1)
    assert.equal(real.json().data.created[0].tags.includes('inbox'), true)
  } finally {
    await env.cleanup()
  }
})

test('the route surface is exactly the documented one', async () => {
  const env = await harness()
  try {
    // The documented surface is the set of *paths*, and the Host keys routes by path alone:
    // two methods on one path (`/sync`) are one registration that checks the verb itself, so
    // the count below is the number of paths (a second registration throws, and every route
    // declared after it silently disappears).
    assert.deepEqual(
      [...new Set(env.routes.map((route) => route.path.replace(`${ROUTE_BASE}/`, '')))].sort(),
      [
        'asset',
        'assign',
        'bulk',
        'capture',
        'create',
        'diagnostics',
        'dirs',
        'dispatch',
        'export',
        'get',
        'health',
        'import',
        'ingest',
        'link',
        'list',
        'note',
        'relink',
        'reminders/ack',
        'remove',
        'report',
        'restore',
        'review',
        'review-all',
        'session',
        'settings',
        'status',
        'sync',
        'update',
      ],
    )
    assert.equal(env.routes.length, 28, 'twenty-eight paths; /sync is one registration answering GET and POST')
    const sync = env.routes.find((route) => route.path === `${ROUTE_BASE}/sync`)
    assert.match(sync.method, /GET/)
    assert.match(sync.method, /POST/)
    for (const route of env.routes) assert.equal(route.kind, 'exact')
  } finally {
    await env.cleanup()
  }
})

test('create then list round-trips through HTTP', async () => {
  const env = await harness()
  try {
    const created = await env.call('/create', makeReq({ method: 'POST', url: `${ROUTE_BASE}/create`, body: JSON.stringify({ title: '写成 HTTP', links: ['https://example.com/a'] }) }))
    assert.equal(created.statusCode, 200)
    const payload = created.json()
    assert.equal(payload.ok, true)
    assert.equal(payload.data.todo.title, '写成 HTTP')
    assert.equal(payload.data.todo.createdBy, 'human')

    const listed = await env.call('/list', makeReq({ url: `${ROUTE_BASE}/list?status=active` }))
    assert.equal(listed.json().data.todos.length, 1)
    assert.equal(listed.headers['content-type'], 'application/json; charset=utf-8')
    assert.equal(listed.headers['cache-control'], 'no-store')
  } finally {
    await env.cleanup()
  }
})

test('the write routes record the actor the caller declares, and default to the person', async () => {
  const env = await harness()
  try {
    const created = await env.call('/create', makeReq({ method: 'POST', url: `${ROUTE_BASE}/create`, body: JSON.stringify({ title: 'A' }) }))
    const id = created.json().data.todo.id

    // No `by`: the panel's own click, so the person.
    await env.call('/status', makeReq({ method: 'POST', url: `${ROUTE_BASE}/status`, body: JSON.stringify({ id, status: 'done' }) }))
    assert.equal((await env.service.get(id)).updatedBy, 'human')

    // A script repairing data on an agent's behalf says so, and the trail believes it.
    await env.call('/status', makeReq({ method: 'POST', url: `${ROUTE_BASE}/status`, body: JSON.stringify({ id, status: 'open', by: 'agent' }) }))
    let record = await env.service.get(id)
    assert.equal(record.updatedBy, 'agent')
    assert.equal(record.activity.at(-1).kind, 'reopened')
    assert.equal(record.activity.at(-1).by, 'agent')

    const renamed = await env.call('/update', makeReq({ method: 'POST', url: `${ROUTE_BASE}/update`, body: JSON.stringify({ id, title: '重命名', by: 'agent' }) }))
    assert.equal(renamed.statusCode, 200)
    record = await env.service.get(id)
    assert.equal(record.title, '重命名')
    assert.equal(record.updatedBy, 'agent')
    assert.equal(record.by, undefined, 'the actor is a statement about the caller, not a field of the record')

    await env.call('/update', makeReq({ method: 'POST', url: `${ROUTE_BASE}/update`, body: JSON.stringify({ id, title: '再改名' }) }))
    assert.equal((await env.service.get(id)).updatedBy, 'human')

    // A note belongs to whoever wrote it: an agent's "here is what I did" is the agent's,
    // not the person's. The route used to pass `by: 'human'` no matter who called it.
    const agentNote = await env.call('/note', makeReq({ method: 'POST', url: `${ROUTE_BASE}/note`, body: JSON.stringify({ id, text: 'agent 写的进展', by: 'agent' }) }))
    assert.equal(agentNote.statusCode, 200)
    assert.equal(agentNote.json().data.note.by, 'agent')
    record = await env.service.get(id)
    assert.equal(record.updatedBy, 'agent')

    // The panel sends no `by`, so its own note stays the person's — the browser is unchanged.
    const humanNote = await env.call('/note', makeReq({ method: 'POST', url: `${ROUTE_BASE}/note`, body: JSON.stringify({ id, text: '人写的进展' }) }))
    assert.equal(humanNote.statusCode, 200)
    assert.equal(humanNote.json().data.note.by, 'human')
    assert.equal((await env.service.get(id)).updatedBy, 'human')

    // An unknown actor on a note is refused instead of being absorbed into the wrong provenance.
    const bogusNote = await env.call('/note', makeReq({ method: 'POST', url: `${ROUTE_BASE}/note`, body: JSON.stringify({ id, text: '不该写进去', by: 'robot' }) }))
    assert.equal(bogusNote.statusCode, 400)
    assert.equal(bogusNote.json().reason, 'invalid-body')
    assert.equal((await env.service.get(id)).notes.length, 2, 'and no note was added')

    // Restore is the panel's undo, but an agent putting a record back is the agent's doing.
    const doomed = (await env.call('/create', makeReq({ method: 'POST', url: `${ROUTE_BASE}/create`, body: JSON.stringify({ title: '待还原' }) }))).json().data.todo
    const removed = await env.call('/remove', makeReq({ method: 'POST', url: `${ROUTE_BASE}/remove`, body: JSON.stringify({ id: doomed.id }) }))
    const snapshot = removed.json().data.todo
    const restored = await env.call('/restore', makeReq({ method: 'POST', url: `${ROUTE_BASE}/restore`, body: JSON.stringify({ todo: snapshot, by: 'agent' }) }))
    assert.equal(restored.statusCode, 200)
    const back = await env.service.get(doomed.id)
    assert.equal(back.updatedBy, 'agent')
    assert.equal(back.activity.at(-1).kind, 'restored')
    assert.equal(back.activity.at(-1).by, 'agent')

    // A typo must not be quietly filed as "the person did it".
    const bogus = await env.call('/status', makeReq({ method: 'POST', url: `${ROUTE_BASE}/status`, body: JSON.stringify({ id, status: 'done', by: 'robot' }) }))
    assert.equal(bogus.statusCode, 400)
    assert.equal(bogus.json().reason, 'invalid-body')
    assert.equal((await env.service.get(id)).status, 'open', 'and nothing was written')
  } finally {
    await env.cleanup()
  }
})

test('a rejected value maps to 400 with its machine reason', async () => {
  const env = await harness()
  try {
    const response = await env.call('/create', makeReq({ method: 'POST', url: `${ROUTE_BASE}/create`, body: JSON.stringify({ title: '' }) }))
    assert.equal(response.statusCode, 400)
    assert.equal(response.json().reason, 'invalid-title')
  } finally {
    await env.cleanup()
  }
})

test('an unknown id maps to 404', async () => {
  const env = await harness()
  try {
    const response = await env.call('/status', makeReq({ method: 'POST', url: `${ROUTE_BASE}/status`, body: JSON.stringify({ id: 't-nope', status: 'done' }) }))
    assert.equal(response.statusCode, 404)
    assert.equal(response.json().reason, 'not-found')
  } finally {
    await env.cleanup()
  }
})

test('a malformed body maps to 400, an oversized body to 413', async () => {
  const env = await harness()
  try {
    const malformed = await env.call('/create', makeReq({ method: 'POST', url: `${ROUTE_BASE}/create`, body: '{oops' }))
    assert.equal(malformed.statusCode, 400)
    assert.equal(malformed.json().reason, 'invalid-json')

    const arrayBody = await env.call('/create', makeReq({ method: 'POST', url: `${ROUTE_BASE}/create`, body: '[1,2,3]' }))
    assert.equal(arrayBody.statusCode, 400)
    assert.equal(arrayBody.json().reason, 'invalid-json')

    const huge = `{"title":"${'x'.repeat(1024 * 1024 + 16)}"}`
    const oversized = await env.call('/create', makeReq({ method: 'POST', url: `${ROUTE_BASE}/create`, body: huge }))
    assert.equal(oversized.statusCode, 413)
  } finally {
    await env.cleanup()
  }
})

test('the wrong verb gets 405 with an Allow header', async () => {
  const env = await harness()
  try {
    const response = await env.call('/create', makeReq({ method: 'GET', url: `${ROUTE_BASE}/create` }))
    assert.equal(response.statusCode, 405)
    assert.equal(response.headers.allow, 'POST')
  } finally {
    await env.cleanup()
  }
})

test('a remote address is refused when the connection fence is absent', async () => {
  const env = await harness()
  try {
    const response = await env.call('/list', makeReq({ url: `${ROUTE_BASE}/list`, address: '192.168.1.50', headers: { host: '192.168.1.50:3080' } }))
    assert.equal(response.statusCode, 403)
    assert.equal(response.json().reason, 'forbidden')
  } finally {
    await env.cleanup()
  }
})

test('the host connection fence wins whenever it is present', async () => {
  const seen = []
  const env = await harness({
    connection: {
      requestRejection(request) {
        seen.push(request.url)
        return request.headers['x-test-reject'] === '1' ? 403 : undefined
      },
    },
  })
  try {
    const rejected = await env.call('/list', makeReq({ url: `${ROUTE_BASE}/list`, headers: { host: 'evil.example', 'x-test-reject': '1' } }))
    assert.equal(rejected.statusCode, 403)
    const allowed = await env.call('/list', makeReq({ url: `${ROUTE_BASE}/list`, headers: { host: 'evil.example' }, address: '10.0.0.9' }))
    assert.equal(allowed.statusCode, 200, 'the fence, not our loopback guess, decides when it is installed')
    assert.equal(seen.length, 2)
  } finally {
    await env.cleanup()
  }
})

test('a fence that registers after mount is still found, so a trusted LAN address works', async () => {
  // The incident this pins: the fence was captured once at mount time, when the
  // service did not exist yet, so every request fell through to the plugin's own
  // loopback check. That check is stricter than the Host's trusted-host list, so a
  // browser anywhere but the Host machine got 403 「只接受本机请求」 on every call —
  // panel, picker and both capture actions alike — while curl from the Host looked
  // fine.
  let fence
  const rootCtx = { get: (name) => (name === 'connection' ? fence : undefined) }
  const env = await harness({ rootCtx })
  const lanRequest = () =>
    makeReq({ url: `${ROUTE_BASE}/list`, address: '192.168.1.50', headers: { host: '192.168.1.10:3080' } })
  try {
    const withoutFence = await env.call('/list', lanRequest())
    assert.equal(withoutFence.statusCode, 403, 'with no fence at all the loopback check still refuses')
    const healthBefore = await env.call('/health', makeReq({ url: `${ROUTE_BASE}/health` }))
    assert.equal(healthBefore.json().data.fence.loopbackFallback, true, 'health must admit which fence is in force')

    // The Host's connection service appears later in the boot order.
    fence = { requestRejection: () => undefined }
    const withFence = await env.call('/list', lanRequest())
    assert.equal(withFence.statusCode, 200, 'a later-registered fence must be used')
    const healthAfter = await env.call('/health', makeReq({ url: `${ROUTE_BASE}/health` }))
    assert.equal(healthAfter.json().data.fence.host, true)
    assert.equal(healthAfter.json().data.fence.loopbackFallback, false)

    // And its verdict is what counts, including a refusal.
    fence = { requestRejection: () => 401 }
    const refused = await env.call('/list', lanRequest())
    assert.equal(refused.statusCode, 401, 'the fence verdict is honoured verbatim')
  } finally {
    await env.cleanup()
  }
})

test('the fence judges browsers while a local script is admitted by the loopback rule', async () => {
  // Both halves matter. The fence authenticates browsers against this process's
  // token, so a browser must go through it — including a stale one, which is a 401
  // the user can fix by reopening the authenticated URL. A credential-less local
  // process (a script on the Host, `curl`, an agent) is not a browser and cannot be
  // a cross-site actor, so it is judged by the loopback rule; without that carve-out
  // the fence locks out the Host's own tooling.
  const env = await harness({ connection: { requestRejection: () => 401 } })
  const local = (headers) => makeReq({ url: `${ROUTE_BASE}/list`, address: '127.0.0.1', headers })
  try {
    const script = await env.call('/list', local({ host: '127.0.0.1:3080' }))
    assert.equal(script.statusCode, 200, 'a local script must not need a browser token')

    const withCookie = await env.call('/list', local({ host: '127.0.0.1:3080', cookie: 'dsh=stale' }))
    assert.equal(withCookie.statusCode, 401, 'a browser goes through the fence')

    const withOrigin = await env.call('/list', local({ host: '127.0.0.1:3080', origin: 'http://127.0.0.1:3080' }))
    assert.equal(withOrigin.statusCode, 401, 'an Origin means a browser too')

    const crossSite = await env.call(
      '/list',
      local({ host: '127.0.0.1:3080', 'sec-fetch-site': 'cross-site' }),
    )
    // Refused with the fence's own verdict (401 here), not rescued by the carve-out:
    // `isLoopbackRequest` treats a cross-site request as non-local by definition.
    assert.equal(crossSite.statusCode, 401, 'cross-site never counts as local')

    const remote = await env.call(
      '/list',
      makeReq({ url: `${ROUTE_BASE}/list`, address: '192.168.1.50', headers: { host: '192.168.1.10:3080' } }),
    )
    assert.equal(remote.statusCode, 401, 'a remote caller with no browser credentials is still fenced')
  } finally {
    await env.cleanup()
  }
})

test('a fence that throws fails closed', async () => {
  const env = await harness({
    connection: {
      requestRejection() {
        throw new Error('boom')
      },
    },
    logger: { warn() {} },
  })
  try {
    const response = await env.call('/list', makeReq({ url: `${ROUTE_BASE}/list` }))
    assert.equal(response.statusCode, 403)
  } finally {
    await env.cleanup()
  }
})

test('DSH 0.4 connection.admit is consulted, so a credential-less LAN request is refused', async () => {
  // The incident this pins: DSH 0.2.2-rc.2 replaced
  // `requestRejection() → status | undefined` with `admit() → { peer } | { rejection }`.
  // Reading only the retired method turned its absence into "no objection", so a
  // trusted-LAN request that carried no cookie and no Origin reached the handler
  // with a 200 on DSH 0.4.0-rc.2.
  const seen = []
  const env = await harness({
    connection: {
      admit(request) {
        seen.push(request.url)
        if (request.headers.cookie === 'dsh=stale') return { rejection: 401 }
        if (request.headers.cookie === 'dsh=good') return { peer: { principal: { kind: 'owner' } } }
        return request.headers.host === '198.51.100.7:3080' ? { peer: { principal: { kind: 'owner' } } } : { rejection: 401 }
      },
    },
  })
  const lan = (headers) =>
    makeReq({ url: `${ROUTE_BASE}/list`, address: '192.168.1.50', headers: { host: '192.168.1.10:3080', ...headers } })
  const local = (headers) => makeReq({ url: `${ROUTE_BASE}/list`, address: '127.0.0.1', headers })
  try {
    const noCookie = await env.call('/list', lan({}))
    assert.equal(noCookie.statusCode, 401, 'a trusted LAN address without browser credentials must not be admitted')
    assert.equal(noCookie.json().reason, 'forbidden')

    const staleCookie = await env.call('/list', lan({ cookie: 'dsh=stale' }))
    assert.equal(staleCookie.statusCode, 401, 'a stale browser token is the fence 401')

    const browser = await env.call('/list', lan({ cookie: 'dsh=good' }))
    assert.equal(browser.statusCode, 200, 'a browser the Host admitted is served')

    // The local-script carve-out survives the migration: the Host's own tooling
    // attaches no cookie and no Origin, and the Host's fence answers 401 for it.
    const script = await env.call('/list', local({ host: '127.0.0.1:3080' }))
    assert.equal(script.statusCode, 200, 'a credential-less local script is still admitted by the loopback rule')

    const localBrowser = await env.call('/list', local({ host: '127.0.0.1:3080', cookie: 'dsh=stale' }))
    assert.equal(localBrowser.statusCode, 401, 'a local browser still goes through the fence')

    const localOrigin = await env.call('/list', local({ host: '127.0.0.1:3080', origin: 'http://127.0.0.1:3080' }))
    assert.equal(localOrigin.statusCode, 401, 'an Origin means a browser too')

    const crossSite = await env.call('/list', local({ host: '127.0.0.1:3080', 'sec-fetch-site': 'cross-site' }))
    assert.equal(crossSite.statusCode, 401, 'cross-site never counts as local')

    assert.equal(seen.length, 7, 'every request must be decided by admit(), never skipped')
  } finally {
    await env.cleanup()
  }
})

test('admit() rejections are honoured verbatim and a malformed admission fails closed', async () => {
  const warnings = []
  const remote = () =>
    makeReq({
      url: `${ROUTE_BASE}/list`,
      address: '192.168.1.50',
      headers: { host: '192.168.1.10:3080', cookie: 'dsh=good' },
    })
  const make = (connection) =>
    harness({ connection, logger: { warn: (...args) => warnings.push(args.join(' ')) } })

  const unavailable = await make({ admit: () => ({ rejection: 503 }) })
  try {
    const response = await unavailable.call('/list', remote())
    assert.equal(response.statusCode, 503, 'authentication unavailability is passed through')
  } finally {
    await unavailable.cleanup()
  }

  const untrusted = await make({ admit: () => ({ rejection: 403 }) })
  try {
    const response = await untrusted.call('/list', remote())
    assert.equal(response.statusCode, 403)
  } finally {
    await untrusted.cleanup()
  }

  // A current service is preferred over the legacy method when both appear.
  const both = await make({ admit: () => ({ peer: {} }), requestRejection: () => 403 })
  try {
    const response = await both.call('/list', remote())
    assert.equal(response.statusCode, 200, 'admit() is the current contract and wins over requestRejection()')
  } finally {
    await both.cleanup()
  }

  // Absent, malformed and throwing verdicts must never read as approval, not even
  // for a local script.
  for (const connection of [
    {},
    { admit: () => undefined },
    { admit: () => ({ peer: null }) },
    { admit: () => ({ rejection: 'yes' }) },
    {
      admit() {
        throw new Error('boom')
      },
    },
  ]) {
    const env = await make(connection)
    try {
      const foreign = await env.call('/list', remote())
      assert.equal(foreign.statusCode, 403, `a fence that cannot answer fails closed (${JSON.stringify(connection)})`)
      const script = await env.call('/list', makeReq({ url: `${ROUTE_BASE}/list` }))
      assert.equal(script.statusCode, 403, 'the local-script carve-out never rescues a broken fence')
    } finally {
      await env.cleanup()
    }
  }
  assert.ok(warnings.length >= 10, 'every failed fence decision is reported')
})

test('link accepts additions and removals in one call', async () => {
  const env = await harness()
  try {
    const created = await env.call('/create', makeReq({ method: 'POST', url: `${ROUTE_BASE}/create`, body: JSON.stringify({ title: 'A' }) }))
    const id = created.json().data.todo.id
    const linked = await env.call(
      '/link',
      makeReq({ method: 'POST', url: `${ROUTE_BASE}/link`, body: JSON.stringify({ id, add: ['https://example.com/1', 'https://example.com/2'] }) }),
    )
    assert.equal(linked.json().data.added, 2)
    const removed = await env.call(
      '/link',
      makeReq({ method: 'POST', url: `${ROUTE_BASE}/link`, body: JSON.stringify({ id, remove: ['https://example.com/1'] }) }),
    )
    assert.equal(removed.json().data.removed, 1)
    assert.equal(removed.json().data.todo.links[0].value, 'https://example.com/2')
  } finally {
    await env.cleanup()
  }
})

test('the dispatch route forwards the mode and records the outcome', async () => {
  const env = await harness()
  try {
    const created = await env.call('/create', makeReq({ method: 'POST', url: `${ROUTE_BASE}/create`, body: JSON.stringify({ title: '交给 Agent' }) }))
    const id = created.json().data.todo.id
    const response = await env.call('/dispatch', makeReq({ method: 'POST', url: `${ROUTE_BASE}/dispatch`, body: JSON.stringify({ id, mode: 'new' }) }))
    assert.equal(response.statusCode, 200)
    // The whole forwarded shape, so a field added or dropped here is visible.
    assert.deepEqual(env.dispatched, [
      {
        id,
        request: { mode: 'new', sessionId: undefined, dir: undefined, authoritative: false, workspaceId: undefined },
      },
    ])
    assert.equal(response.json().data.sessionId, 'session-fake')
  } finally {
    await env.cleanup()
  }
})

test('the list reply says whether a bound session is still alive', async () => {
  const env = await harness()
  try {
    const live = await env.service.create({ title: '有活会话' })
    const gone = await env.service.create({ title: '会话没了' })
    const never = await env.service.create({ title: '没派发过' })
    await env.service.recordDispatch(live.id, { mode: 'new', ok: true, sessionId: 'session-live' })
    await env.service.recordDispatch(gone.id, { mode: 'new', ok: true, sessionId: 'session-dead' })

    const payload = (await env.call('/list', makeReq({ url: `${ROUTE_BASE}/list?status=all` }))).json()
    const byId = new Map(payload.data.todos.map((todo) => [todo.id, todo]))
    assert.equal(byId.get(live.id).sessionAlive, true)
    assert.equal(byId.get(live.id).sessionDir, '/home/me/projects/live')
    assert.equal(byId.get(gone.id).sessionAlive, false)
    assert.equal(byId.get(gone.id).sessionDir, '')
    assert.equal(byId.get(never.id).sessionAlive, false)
  } finally {
    await env.cleanup()
  }
})

test('restore puts a removed record back through HTTP', async () => {
  const env = await harness()
  try {
    const created = await env.call('/create', makeReq({ method: 'POST', url: `${ROUTE_BASE}/create`, body: JSON.stringify({ title: 'A' }) }))
    const id = created.json().data.todo.id
    const removed = await env.call('/remove', makeReq({ method: 'POST', url: `${ROUTE_BASE}/remove`, body: JSON.stringify({ id }) }))
    assert.equal(removed.statusCode, 200)
    const record = removed.json().data.todo
    const restored = await env.call('/restore', makeReq({ method: 'POST', url: `${ROUTE_BASE}/restore`, body: JSON.stringify({ todo: record }) }))
    assert.equal(restored.statusCode, 200)
    assert.equal(restored.json().data.todo.id, id)
    const again = await env.call('/restore', makeReq({ method: 'POST', url: `${ROUTE_BASE}/restore`, body: JSON.stringify({ todo: record }) }))
    assert.equal(again.statusCode, 400)
    assert.match(again.json().error, /id 已存在/)
  } finally {
    await env.cleanup()
  }
})

test('health reports the store, the counts and the dispatch capabilities', async () => {
  const env = await harness()
  try {
    await env.call('/create', makeReq({ method: 'POST', url: `${ROUTE_BASE}/create`, body: JSON.stringify({ title: 'A' }) }))
    const payload = (await env.call('/health', makeReq({ url: `${ROUTE_BASE}/health` }))).json()
    assert.equal(payload.ok, true)
    assert.equal(payload.data.version, '0.1.0-test')
    assert.equal(payload.data.counts.total, 1)
    assert.match(payload.data.store.file, /todos\.json$/)
    assert.equal(payload.data.dispatch.agents, true)
    assert.equal(payload.data.completion.watching, false, 'no watcher was passed here')
  } finally {
    await env.cleanup()
  }
})

test('health says whether automatic completion is attached', async () => {
  const env = await harness({ completion: { watching: true, error: null } })
  try {
    const payload = (await env.call('/health', makeReq({ url: `${ROUTE_BASE}/health` }))).json()
    assert.equal(payload.data.completion.watching, true)
    assert.equal(payload.data.completion.autoMarksDone, true)
    assert.equal(payload.data.completion.error, null)
  } finally {
    await env.cleanup()
  }
})

test('health reports whether the recent-conversation feed attached', async () => {
  const env = await harness({ target: { id: 'session-recent', watching: true } })
  try {
    const payload = (await env.call('/health', makeReq({ url: `${ROUTE_BASE}/health` }))).json()
    assert.equal(payload.data.target.trackingRecent, true)
    assert.equal(payload.data.target.recentSessionId, 'session-recent')
  } finally {
    await env.cleanup()
  }
})

test('a broken watcher is reported instead of hidden', async () => {
  const env = await harness({ completion: { watching: false, error: 'boom' } })
  try {
    const payload = (await env.call('/health', makeReq({ url: `${ROUTE_BASE}/health` }))).json()
    assert.equal(payload.data.completion.watching, false)
    assert.equal(payload.data.completion.autoMarksDone, false)
    assert.equal(payload.data.completion.error, 'boom')
  } finally {
    await env.cleanup()
  }
})

test('the loopback predicate is strict about address, host and sec-fetch-site', () => {
  assert.equal(isLoopbackRequest(makeReq()), true)
  assert.equal(isLoopbackRequest(makeReq({ address: '::1', headers: { host: 'localhost:3080' } })), true)
  assert.equal(isLoopbackRequest(makeReq({ address: '10.0.0.1' })), false)
  assert.equal(isLoopbackRequest(makeReq({ headers: { host: 'example.com' } })), false)
  assert.equal(isLoopbackRequest(makeReq({ headers: { host: '127.0.0.1:3080', 'sec-fetch-site': 'cross-site' } })), false)
  assert.equal(isLoopbackRequest(makeReq({ headers: {} })), false)
})

test('status codes are derived from the machine code table', () => {
  assert.equal(statusForCode('not-found'), 404)
  assert.equal(statusForCode('forbidden'), 403)
  assert.equal(statusForCode('payload-too-large'), 413)
  assert.equal(statusForCode('invalid-link'), 400)
  assert.equal(statusForCode('store-corrupt'), 500)
  assert.equal(statusForCode('agents-unavailable'), 502)
})

test('the directory browser lists folders and refuses what it cannot browse', async () => {
  const env = await harness()
  try {
    const base = env.dir
    await mkdir(path.join(base, 'sub-b'), { recursive: true })
    await mkdir(path.join(base, 'sub-a'), { recursive: true })
    await mkdir(path.join(base, '.hidden'), { recursive: true })
    await writeFile(path.join(base, 'file.txt'), 'x')

    const listed = await env.call('/dirs', makeReq({ url: `${ROUTE_BASE}/dirs?path=${encodeURIComponent(base)}` }))
    assert.equal(listed.statusCode, 200)
    const data = listed.json().data
    assert.deepEqual(data.dirs.map((entry) => entry.name), ['sub-a', 'sub-b'], 'only visible folders, sorted')
    assert.equal(data.parent, path.dirname(base))
    assert.equal(data.dirs[0].path, path.join(base, 'sub-a'))

    const file = await env.call('/dirs', makeReq({ url: `${ROUTE_BASE}/dirs?path=${encodeURIComponent(path.join(base, 'file.txt'))}` }))
    assert.equal(file.statusCode, 404, 'a file is not a folder')

    const relative = await env.call('/dirs', makeReq({ url: `${ROUTE_BASE}/dirs?path=relative/thing` }))
    assert.equal(relative.statusCode, 400, 'a relative path is refused')

    const fallback = await env.call('/dirs', makeReq({ url: `${ROUTE_BASE}/dirs` }))
    assert.equal(fallback.statusCode, 200, 'no path means a sensible root')
    assert.ok(fallback.json().data.path.length > 0)
  } finally {
    await env.cleanup()
  }
})

test('POST /note and /diagnostics reach the service', async () => {
  const recorded = []
  const env = await harness({ diagnostics: { record: (body) => { recorded.push(body); return { at: 1 } }, recent: () => [{ at: 1, scope: 'call', message: 'boom' }] } })
  try {
    const created = await env.call('/create', makeReq({ method: 'POST', url: `${ROUTE_BASE}/create`, body: JSON.stringify({ title: 'A' }) }))
    const id = created.json().data.todo.id
    const noted = await env.call('/note', makeReq({ method: 'POST', url: `${ROUTE_BASE}/note`, body: JSON.stringify({ id, text: '进展一条' }) }))
    assert.equal(noted.statusCode, 200)
    assert.equal(noted.json().data.note.text, '进展一条')

    const reported = await env.call('/diagnostics', makeReq({ method: 'POST', url: `${ROUTE_BASE}/diagnostics`, body: JSON.stringify({ scope: 'capture', status: 502, message: '没在运行' }) }))
    assert.equal(reported.json().data.recorded, true)
    assert.equal(recorded.length, 1)

    const health = await env.call('/health', makeReq({ url: `${ROUTE_BASE}/health` }))
    assert.equal(health.json().data.clientErrors[0].message, 'boom')
  } finally {
    await env.cleanup()
  }
})
test('a note records the actor that wrote it, and an unknown one is refused', async () => {
  const env = await harness()
  try {
    const created = await env.call('/create', makeReq({ method: 'POST', url: `${ROUTE_BASE}/create`, body: JSON.stringify({ title: 'A' }) }))
    const id = created.json().data.todo.id

    // The panel posts no `by`, so the browser keeps landing on `human`.
    const plain = await env.call('/note', makeReq({ method: 'POST', url: `${ROUTE_BASE}/note`, body: JSON.stringify({ id, text: '人写的' }) }))
    assert.equal(plain.json().data.note.by, 'human')

    // An agent writing through the HTTP surface says so — otherwise the trail credits the person.
    const fromAgent = await env.call('/note', makeReq({ method: 'POST', url: `${ROUTE_BASE}/note`, body: JSON.stringify({ id, text: 'agent 写的', by: 'agent' }) }))
    assert.equal(fromAgent.statusCode, 200)
    assert.equal(fromAgent.json().data.note.by, 'agent')
    assert.equal(fromAgent.json().data.todo.updatedBy, 'agent')

    // A typo is refused rather than absorbed into `human`: that is the bug actorOf exists to stop.
    const bogus = await env.call('/note', makeReq({ method: 'POST', url: `${ROUTE_BASE}/note`, body: JSON.stringify({ id, text: 'x', by: 'robot' }) }))
    assert.equal(bogus.statusCode, 400)
    assert.equal(bogus.json().reason, 'invalid-body')
  } finally {
    await env.cleanup()
  }
})

test('health reports the idle threshold, so the rule in force is observable', async () => {
  // A check that could not see the threshold could not tell whether the idle gate was
  // deployed at all — which is exactly the mistake this assertion exists to prevent. The
  // write path is covered by the smoke test, which uses the real settings module.
  const env = await harness()
  try {
    const health = await env.call('/health', makeReq({ url: `${ROUTE_BASE}/health` }))
    assert.equal(health.statusCode, 200)
    const settings = health.json().data.settings
    assert.equal(settings.idleMinutes, 30, 'the default idle window must be visible')
    assert.equal(typeof settings.cooldownMinutes, 'number')
  } finally {
    await env.cleanup()
  }
})

test('an agent completion waits for a person, and the review route answers it', async () => {
  const env = await harness()
  try {
    const created = await env.call('/create', makeReq({ method: 'POST', url: `${ROUTE_BASE}/create`, body: JSON.stringify({ title: '交给 Agent' }) }))
    const id = created.json().data.todo.id

    // A script finishing on the agent's behalf leaves the claim open.
    await env.call('/status', makeReq({ method: 'POST', url: `${ROUTE_BASE}/status`, body: JSON.stringify({ id, status: 'done', by: 'agent' }) }))
    let record = await env.service.get(id)
    assert.equal(record.review.pending, true)
    assert.equal((await env.service.stats()).review, 1)

    // Answering twice is refused rather than silently accepted.
    const first = await env.call('/review', makeReq({ method: 'POST', url: `${ROUTE_BASE}/review`, body: JSON.stringify({ id, decision: 'reject' }) }))
    assert.equal(first.statusCode, 200)
    record = await env.service.get(id)
    assert.equal(record.status, 'open', 'a rejected claim goes back on the list')
    assert.equal(record.review, null)

    const again = await env.call('/review', makeReq({ method: 'POST', url: `${ROUTE_BASE}/review`, body: JSON.stringify({ id, decision: 'confirm' }) }))
    assert.equal(again.statusCode, 400, 'there is nothing left to answer')
    assert.equal(again.json().reason, 'invalid-status')

    const missing = await env.call('/review', makeReq({ method: 'POST', url: `${ROUTE_BASE}/review`, body: JSON.stringify({ id: 't-nope', decision: 'confirm' }) }))
    assert.equal(missing.statusCode, 404)
  } finally {
    await env.cleanup()
  }
})

test('the read-back route reports a tail when it has one, and nothing when it does not', async () => {
  const env = await harness({
    sessionTail: (id) => (id === 'session-live' ? { text: '第一步跑完了，正在收尾', at: 1_700_000_000_000, length: 12 } : null),
  })
  try {
    const hit = await env.call('/session', makeReq({ url: `${ROUTE_BASE}/session?id=session-live` }))
    assert.equal(hit.statusCode, 200)
    const session = hit.json().data.session
    assert.equal(session.alive, true, 'the fixture treats session-live as running')
    assert.equal(session.tail.text, '第一步跑完了，正在收尾')

    // A conversation this process has not seen speak: the honest answer is a null tail,
    // not an error and not an empty string pretending to be a message.
    const cold = await env.call('/session', makeReq({ url: `${ROUTE_BASE}/session?id=session-unknown` }))
    assert.equal(cold.statusCode, 200)
    assert.equal(cold.json().data.session.tail, null)
    assert.equal(cold.json().data.session.alive, false)

    // No id at all: nothing to look up.
    const bare = await env.call('/session', makeReq({ url: `${ROUTE_BASE}/session` }))
    assert.equal(bare.json().data.session, null)
  } finally {
    await env.cleanup()
  }
})

test('markdown goes out through export and comes back through import', async () => {
  const env = await harness()
  try {
    await env.service.create({ title: '发版', priority: 'high', tags: ['发布'], dueAt: '2026-10-21' })
    const md = await env.call('/export', makeReq({ url: `${ROUTE_BASE}/export?format=md` }))
    assert.equal(md.statusCode, 200)
    assert.match(md.json().data.markdown, /- \[ \] 发版/)

    // A hand-written file (or a round trip) goes through the same validation as JSON.
    const imported = await env.call('/import', makeReq({
      method: 'POST',
      url: `${ROUTE_BASE}/import`,
      body: JSON.stringify({ markdown: '- [ ] 手写的\n      优先级: 紧急', mode: 'merge' }),
    }))
    assert.equal(imported.statusCode, 200)
    assert.equal(imported.json().data.imported, 1)
    const todos = await env.service.listAll()
    const handwritten = todos.find((todo) => todo.title === '手写的')
    assert.equal(handwritten.priority, 'urgent')
  } finally {
    await env.cleanup()
  }
})

test('the report route summarises the window, and defaults to a week', async () => {
  const env = await harness()
  try {
    const todo = await env.service.create({ title: '由 Agent 完成' })
    await env.service.complete(todo.id, { summary: '做完了', artifacts: ['/repo/a.js'] }, { by: 'agent' })
    const response = await env.call('/report', makeReq({ url: `${ROUTE_BASE}/report` }))
    assert.equal(response.statusCode, 200)
    const report = response.json().data.report
    assert.equal(report.days, 7)
    assert.equal(report.finished.length, 1)
    assert.equal(report.files[0].path, '/repo/a.js')
    assert.equal(report.pendingReview, 1, 'an agent completion is still a claim')
  } finally {
    await env.cleanup()
  }
})

test('a note without text is a bad body, not an empty note', async () => {
  const env = await harness()
  try {
    const created = await env.call('/create', makeReq({ method: 'POST', url: `${ROUTE_BASE}/create`, body: JSON.stringify({ title: '要有备注' }) }))
    const id = created.json().data.todo.id
    const blank = await env.call('/note', makeReq({ method: 'POST', url: `${ROUTE_BASE}/note`, body: JSON.stringify({ id }) }))
    assert.equal(blank.statusCode, 400)
    assert.equal(blank.json().reason, 'invalid-body')

    const spaced = await env.call('/note', makeReq({ method: 'POST', url: `${ROUTE_BASE}/note`, body: JSON.stringify({ id, text: '   ' }) }))
    assert.equal(spaced.statusCode, 400)

    const ok = await env.call('/note', makeReq({ method: 'POST', url: `${ROUTE_BASE}/note`, body: JSON.stringify({ id, text: '一句备注' }) }))
    assert.equal(ok.statusCode, 200)
  } finally {
    await env.cleanup()
  }
})

test('diagnostics needs a scope, because it is the grouping key in /health', async () => {
  const recorded = []
  const env = await harness({ diagnostics: { record: (body) => { recorded.push(body); return { scope: body.scope } }, recent: () => [] } })
  try {
    const missing = await env.call('/diagnostics', makeReq({ method: 'POST', url: `${ROUTE_BASE}/diagnostics`, body: JSON.stringify({ message: 'boom' }) }))
    assert.equal(missing.statusCode, 400)
    assert.equal(missing.json().reason, 'invalid-body')
    assert.equal(recorded.length, 0, 'nothing recorded for a rejected body')

    const ok = await env.call('/diagnostics', makeReq({ method: 'POST', url: `${ROUTE_BASE}/diagnostics`, body: JSON.stringify({ scope: 'list', message: 'boom' }) }))
    assert.equal(ok.statusCode, 200)
    assert.equal(ok.json().data.recorded, true)
  } finally {
    await env.cleanup()
  }
})

test('a dispatch without an id is a malformed request (400), not a missing record (404)', async () => {
  const env = await harness()
  try {
    const response = await env.call('/dispatch', makeReq({ method: 'POST', url: `${ROUTE_BASE}/dispatch`, body: JSON.stringify({ mode: 'auto' }) }))
    assert.equal(response.statusCode, 400)
    assert.equal(response.json().reason, 'invalid-body')
    assert.equal(env.dispatched.length, 0)
  } finally {
    await env.cleanup()
  }
})

test('out-of-range settings are reported instead of silently clamped', async () => {
  const state = { autoCollect: false, idleMinutes: 30, cooldownMinutes: 30, exemptWorkspaces: [], ingest: {} }
  const settings = {
    get: () => state,
    update: async (patch) => {
      Object.assign(state, patch)
      return state
    },
  }
  const env = await harness({ settings })
  try {
    const low = await env.call('/settings', makeReq({ method: 'POST', url: `${ROUTE_BASE}/settings`, body: JSON.stringify({ idleMinutes: -5 }) }))
    assert.equal(low.statusCode, 400)
    assert.match(low.json().error, /idleMinutes/)

    const high = await env.call('/settings', makeReq({ method: 'POST', url: `${ROUTE_BASE}/settings`, body: JSON.stringify({ cooldownMinutes: 99999 }) }))
    assert.equal(high.statusCode, 400)

    const type = await env.call('/settings', makeReq({ method: 'POST', url: `${ROUTE_BASE}/settings`, body: JSON.stringify({ idleMinutes: '30' }) }))
    assert.equal(type.statusCode, 400)

    const ok = await env.call('/settings', makeReq({ method: 'POST', url: `${ROUTE_BASE}/settings`, body: JSON.stringify({ idleMinutes: 45 }) }))
    assert.equal(ok.statusCode, 200)
  } finally {
    await env.cleanup()
  }
})

test('the sync directory is set from the panel, and a relative one is refused', async () => {
  const state = { autoCollect: false, idleMinutes: 30, cooldownMinutes: 30, exemptWorkspaces: [], ingest: {}, syncDir: '', syncMinutes: 5 }
  const settings = {
    get: () => state,
    update: async (patch) => {
      Object.assign(state, patch)
      return state
    },
  }
  const env = await harness({ settings })
  try {
    const post = (body) =>
      env.call('/settings', makeReq({ method: 'POST', url: `${ROUTE_BASE}/settings`, body: JSON.stringify(body) }))

    const relative = await post({ syncDir: 'nas/todo' })
    assert.equal(relative.statusCode, 400, 'a relative path would mean two machines meeting in two places')
    assert.equal(relative.json().reason, 'invalid-body')

    const absolute = await post({ syncDir: '/mnt/nas/agent-rw/global-todo', syncMinutes: 0 })
    assert.equal(absolute.statusCode, 200)
    const saved = absolute.json().data.settings
    assert.equal(saved.syncDir, '/mnt/nas/agent-rw/global-todo')
    assert.equal(saved.syncMinutes, 0, 'zero means manual only, and it must survive the round trip')

    const cleared = await post({ syncDir: '' })
    assert.equal(cleared.statusCode, 200)
    assert.equal(cleared.json().data.settings.syncDir, '', 'an empty field turns the machine back into a single one')
  } finally {
    await env.cleanup()
  }
})

test('restore refuses a partial record instead of inventing defaults', async () => {
  const env = await harness()
  try {
    const partial = await env.call('/restore', makeReq({ method: 'POST', url: `${ROUTE_BASE}/restore`, body: JSON.stringify({ todo: { id: 't-1', title: '只有标题' } }) }))
    assert.equal(partial.statusCode, 400)
    assert.equal(partial.json().reason, 'invalid-body')
    assert.match(partial.json().error, /createdAt/)

    const notObject = await env.call('/restore', makeReq({ method: 'POST', url: `${ROUTE_BASE}/restore`, body: JSON.stringify({ todo: 'nope' }) }))
    assert.equal(notObject.statusCode, 400)
  } finally {
    await env.cleanup()
  }
})

test('one oversized ingest row is skipped, the rest of the batch lands', async () => {
  const state = { ingestEnabled: true, ingestToken: 'secret-token-1234567890', ingestSources: ['mail'], ingestConfirmBelow: 0.8 }
  const env = await harness({ settings: { get: () => state } })
  try {
    const items = [
      { title: '正常的一条', source: { kind: 'mail' }, confidence: 0.9 },
      { title: 'x'.repeat(260), source: { kind: 'mail' }, confidence: 0.9 },
    ]
    const response = await env.call('/ingest', makeReq({
      method: 'POST',
      url: `${ROUTE_BASE}/ingest`,
      headers: { host: '127.0.0.1:3080', authorization: 'Bearer secret-token-1234567890' },
      body: JSON.stringify({ items }),
    }))
    assert.equal(response.statusCode, 200)
    assert.equal(response.json().data.accepted, 1)
    assert.equal(response.json().data.skipped.length, 1)
    assert.match(response.json().data.skipped[0].error, /200/)
  } finally {
    await env.cleanup()
  }
})

test('/health names the finished todos that wait for a person', async () => {
  const env = await harness()
  try {
    const todo = await env.service.create({ title: 'agent 说做完了' }, { by: 'human' })
    await env.service.complete(todo.id, { summary: '做完了' }, { by: 'agent' })

    const health = await env.call('/health', makeReq({ method: 'GET', url: `${ROUTE_BASE}/health` }))
    assert.equal(health.statusCode, 200)
    const data = health.json().data
    assert.equal(data.review.count, 1)
    assert.equal(data.review.items.length, 1)
    assert.equal(data.review.items[0].id, todo.id)
    assert.equal(typeof data.review.items[0].title, 'string')
  } finally {
    await env.cleanup()
  }
})

test('a fractional minute setting is refused instead of falling back to the default', async () => {
  const state = { autoCollect: false, idleMinutes: 30, cooldownMinutes: 30, exemptWorkspaces: [], ingest: {} }
  const env = await harness({ settings: { get: () => state, update: async (patch) => ({ ...state, ...patch }) } })
  try {
    const response = await env.call('/settings', makeReq({ method: 'POST', url: `${ROUTE_BASE}/settings`, body: JSON.stringify({ idleMinutes: 30.5 }) }))
    assert.equal(response.statusCode, 400)
    assert.match(response.json().error, /整数/)
  } finally {
    await env.cleanup()
  }
})

test('settings refuse the wrong shape instead of coercing it', async () => {
  const state = { autoCollect: false, idleMinutes: 30, cooldownMinutes: 30, exemptWorkspaces: [], ingest: {} }
  const env = await harness({ settings: { get: () => state, update: async (patch) => ({ ...state, ...patch }) } })
  const post = (body) => env.call('/settings', makeReq({ method: 'POST', url: `${ROUTE_BASE}/settings`, body: JSON.stringify(body) }))
  try {
    const stringBool = await post({ autoCollect: 'true' })
    assert.equal(stringBool.statusCode, 400, 'a string "true" used to become false silently')
    assert.match(stringBool.json().error, /autoCollect/)

    const typo = await post({ autoCollectt: true })
    assert.equal(typo.statusCode, 400)
    assert.match(typo.json().error, /未知的设置项/)

    const badSources = await post({ ingestSources: ['mail', 'smoke-signal'] })
    assert.equal(badSources.statusCode, 400)
    assert.match(badSources.json().error, /ingestSources/)

    const badExempt = await post({ exemptWorkspaces: '/home/me' })
    assert.equal(badExempt.statusCode, 400)

    const badToken = await post({ ingestToken: 123 })
    assert.equal(badToken.statusCode, 400)

    const ok = await post({ autoCollect: true, ingestSources: ['mail'] })
    assert.equal(ok.statusCode, 200)
  } finally {
    await env.cleanup()
  }
})

test('the capture threshold is a settings field like the others', async () => {
  const state = { autoCollect: false, idleMinutes: 30, cooldownMinutes: 30, exemptWorkspaces: [], captureMinWeight: 0.35 }
  const settings = { get: () => state, update: async (patch) => Object.assign(state, patch) }
  const env = await harness({ settings })
  const post = (body) => env.call('/settings', makeReq({ method: 'POST', url: `${ROUTE_BASE}/settings`, body: JSON.stringify(body) }))
  try {
    const ok = await post({ captureMinWeight: 0.5 })
    assert.equal(ok.statusCode, 200)
    assert.equal(state.captureMinWeight, 0.5)

    const high = await post({ captureMinWeight: 2 })
    assert.equal(high.statusCode, 400)
    assert.match(high.json().error, /captureMinWeight/)

    const type = await post({ captureMinWeight: '0.5' })
    assert.equal(type.statusCode, 400)

    const health = await env.call('/health', makeReq({ method: 'GET', url: `${ROUTE_BASE}/health` }))
    assert.equal(health.json().data.settings.captureMinWeight, 0.5)
  } finally {
    await env.cleanup()
  }
})

test('null is a bad settings body, not zero', async () => {
  const state = { autoCollect: false, idleMinutes: 30, cooldownMinutes: 30, exemptWorkspaces: [], captureMinWeight: 0.35 }
  const settings = { get: () => state, update: async (patch) => Object.assign(state, patch) }
  const env = await harness({ settings })
  const post = (body) => env.call('/settings', makeReq({ method: 'POST', url: `${ROUTE_BASE}/settings`, body: JSON.stringify(body) }))
  try {
    // The bug the Windows sweep found: Number(null) === 0, so a null weight turned the whole
    // capture gate off and answered 200.
    for (const field of ['captureMinWeight', 'idleMinutes', 'cooldownMinutes', 'reminderLeadMinutes', 'ingestConfirmBelow']) {
      const response = await post({ [field]: null })
      assert.equal(response.statusCode, 400, field)
      assert.match(response.json().error, /null/, field)
    }
    assert.equal(state.captureMinWeight, 0.35, 'the stored value must not move')
  } finally {
    await env.cleanup()
  }
})

test('the weight threshold is a two-decimal value or a bad request', async () => {
  const state = { autoCollect: false, idleMinutes: 30, cooldownMinutes: 30, exemptWorkspaces: [], captureMinWeight: 0.35 }
  const settings = { get: () => state, update: async (patch) => Object.assign(state, patch) }
  const env = await harness({ settings })
  const post = (body) => env.call('/settings', makeReq({ method: 'POST', url: `${ROUTE_BASE}/settings`, body: JSON.stringify(body) }))
  try {
    const rounded = await post({ captureMinWeight: 0.345 })
    assert.equal(rounded.statusCode, 400, 'storing 0.35 when 0.345 was sent is the silent adjustment the API refuses elsewhere')
    assert.match(rounded.json().error, /两位小数/)

    const ok = await post({ captureMinWeight: 0.34 })
    assert.equal(ok.statusCode, 200)
    assert.equal(state.captureMinWeight, 0.34)
  } finally {
    await env.cleanup()
  }
})

test('/health says which optional surfaces are on', async () => {
  const env = await harness({
    modulesInfo: () => ({ toolGroups: 'core', registered: ['global_todo_add', 'global_todo_list'], capture: false }),
  })
  try {
    const health = await env.call('/health', makeReq({ method: 'GET', url: `${ROUTE_BASE}/health` }))
    assert.equal(health.statusCode, 200)
    const modules = health.json().data.modules
    assert.equal(modules.toolGroups, 'core')
    assert.equal(modules.capture, false, 'the panel reads this to hide a group action it cannot call')
    assert.deepEqual(modules.registered, ['global_todo_add', 'global_todo_list'])
  } finally {
    await env.cleanup()
  }
})

test('an older host without modules info is assumed fully on', async () => {
  const env = await harness()
  try {
    const health = await env.call('/health', makeReq({ method: 'GET', url: `${ROUTE_BASE}/health` }))
    assert.deepEqual(health.json().data.modules, { toolGroups: 'all', registered: [], capture: true })
  } finally {
    await env.cleanup()
  }
})

test('an image attachment is served from the store path, never from a request path', async () => {
  const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00])
  const dir = await mkdtemp(path.join(tmpdir(), 'gt-asset-'))
  const file = path.join(dir, 'shot.png')
  await writeFile(file, bytes)
  const env = await harness()
  try {
    const todo = await env.service.create({ title: '带截图', links: [{ kind: 'image', value: file }] }, { by: 'human' })
    const response = makeRes()
    const route = env.routes.find((candidate) => candidate.path === `${ROUTE_BASE}/asset`)
    await route.handler(makeReq({ method: 'GET', url: `${ROUTE_BASE}/asset?id=${todo.id}&index=0` }), response)
    assert.equal(response.statusCode, 200)
    assert.equal(response.headers['content-type'], 'image/png')
    assert.equal(response.headers['x-content-type-options'], 'nosniff')

    const doc = await env.service.create({ title: '文档', links: [{ value: '/tmp/notes.md' }] }, { by: 'human' })
    const badKind = await env.call('/asset', makeReq({ method: 'GET', url: `${ROUTE_BASE}/asset?id=${doc.id}&index=0` }))
    assert.equal(badKind.statusCode, 400)
    const badIndex = await env.call('/asset', makeReq({ method: 'GET', url: `${ROUTE_BASE}/asset?id=${todo.id}&index=9` }))
    assert.equal(badIndex.statusCode, 404)
  } finally {
    await env.cleanup()
    await rm(dir, { recursive: true, force: true })
  }
})

test('relink re-points a dead attachment without inventing bytes', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'gt-relink-'))
  const file = path.join(dir, 'doc.md')
  await writeFile(file, '# ok', 'utf8')
  const env = await harness()
  try {
    const todo = await env.service.create({ title: '挂着死链', links: [{ value: path.join(dir, 'gone.md') }] }, { by: 'human' })
    const response = await env.call('/relink', makeReq({ method: 'POST', url: `${ROUTE_BASE}/relink`, body: JSON.stringify({ id: todo.id, index: 0, value: file }) }))
    assert.equal(response.statusCode, 200)
    const updated = response.json().data.todo
    assert.equal(updated.links[0].value, file)
    assert.equal(updated.links[0].kind, 'file', 're-pointing keeps the kind')

    const badIndex = await env.call('/relink', makeReq({ method: 'POST', url: `${ROUTE_BASE}/relink`, body: JSON.stringify({ id: todo.id, index: 5, value: file }) }))
    assert.equal(badIndex.statusCode, 404)
    const blank = await env.call('/relink', makeReq({ method: 'POST', url: `${ROUTE_BASE}/relink`, body: JSON.stringify({ id: todo.id, index: 0, value: '  ' }) }))
    assert.equal(blank.statusCode, 400)
  } finally {
    await env.cleanup()
    await rm(dir, { recursive: true, force: true })
  }
})

test('no two routes claim the same path', async () => {
  // The Host's route table is keyed by path alone and routes are registered in one pass:
  // a duplicate path throws at registration, and every route declared after it silently
  // disappears — reads keep answering while writes return a bare 404. `/sync` was once
  // registered twice (GET and POST) and cost eighteen routes; see `verbs` in routes.js.
  const env = await harness()
  try {
    const paths = env.routes.map((route) => route.path)
    const duplicates = paths.filter((value, index) => paths.indexOf(value) !== index)
    assert.deepEqual(duplicates, [], 'the Host cannot hold two routes for one path')
  } finally {
    await env.cleanup()
  }
})

test('every route declares anonymous webserver admission', async () => {
  // DSH 0.3.0 added `WebRoute.auth` and defaults it to `required`, which refuses a
  // request *before* the handler runs. Every route here is gated by `route()`'s fence
  // instead — the fence authenticates browsers and lets a credential-less local caller
  // through — so an undeclared policy silently replaced that design with a 401 for the
  // Host's own tooling (observed on 0.3.0-rc.1: /health, /list and /export all 401).
  // One missing `auth` is invisible in this process and fatal on the next Host upgrade,
  // so the invariant is asserted on the table itself rather than per route.
  //
  // `anonymous` is the correct level, not a loosening: the webserver still enforces its
  // trusted Host/Origin allowlist before the policy is consulted, and the fence still
  // rejects stale browser tokens (see the fence tests above).
  const env = await harness()
  try {
    const declared = env.routes.filter((route) => route.auth !== 'anonymous')
    assert.deepEqual(
      declared.map((route) => `${route.method} ${route.path} auth=${String(route.auth)}`),
      [],
      'a route without auth is refused by the 0.3.0 webserver before its fence can judge it',
    )
  } finally {
    await env.cleanup()
  }
})
