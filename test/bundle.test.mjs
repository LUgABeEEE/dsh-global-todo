/**
 * Bundle contract tests.
 *
 * The browser half cannot run under `node --test`, but the properties that
 * break silently in the GUI are checkable here:
 *
 *  1. the bundle is a classic script registering a factory under the package id,
 *     with no imports and no side effects outside `apply`;
 *  2. it registers the slots that make the sidebar entry open its panel;
 *  3. mounting that panel runs its effects without throwing — the failure mode
 *     that made the panel blank in a real host, because the shell retires a
 *     slot entry whose component crashes;
 *  4. it only uses theme tokens that exist;
 *  5. every route it calls exists on the host.
 *
 * A tiny hook runtime stands in for React, so `mount` really executes the
 * components and their effects. It carries no dependency, so it also runs in CI.
 */

import { strict as assert } from 'node:assert'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { createTodo } from '../lib/model.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

async function read(relative) {
  return readFile(path.join(root, relative), 'utf8')
}

const manifest = JSON.parse(await read('package.json'))
const source = await read('lib/client.js')

/** Minimal React stand-in for the tests that only register slots, never render. */
const reactStub = {
  createElement: (type, props, ...children) => ({ type, props, children }),
  useState: (initial) => [initial, () => {}],
  useEffect: () => {},
  useRef: (initial) => ({ current: initial }),
  useCallback: (callback) => callback,
  Component: class {},
}

/**
 * A tiny hook runtime: expands function and class components, keeps one hook
 * array per component type, and returns the collected effects so a test can run
 * them. Effects are where the browser-only failures live, and a plain render
 * never executes them.
 */
function createRuntime() {
  const stores = new Map()
  const classTypes = []
  let hooks = []
  let cursor = 0

  class Component {
    constructor(props) {
      this.props = props ?? {}
      this.state = {}
    }
  }

  const React = {
    Component,
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    useState(initial) {
      const index = cursor++
      // Capture the owning store: the setter runs later, when the shared
      // `hooks` cursor points at a different component.
      const store = hooks
      if (store[index] === undefined) {
        store[index] = { value: typeof initial === 'function' ? initial() : initial }
      }
      return [
        store[index].value,
        (next) => {
          store[index].value = typeof next === 'function' ? next(store[index].value) : next
        },
      ]
    },
    useRef(initial) {
      const index = cursor++
      if (hooks[index] === undefined) hooks[index] = { value: { current: initial } }
      return hooks[index].value
    },
    useCallback(callback) {
      return callback
    },
    useMemo(factory) {
      return factory()
    },
    useEffect(effect) {
      const index = cursor++
      // The closure is replaced on every render, the way React replaces it: the
      // test decides *when* an effect runs, not which render's closure it runs.
      // Keeping the first closure made an effect see the props of the mount that
      // first rendered it — a stale `open: false` — which is precisely the state
      // a regression test is trying to leave behind.
      hooks[index] = { effect }
    },
  }

  /**
   * Expand one element in place, keeping the tree linked so callers can walk
   * the rendered result, and collect every effect body encountered.
   *
   * @param {object} element
   * @param {Function[]} effects
   */
  function expand(element, effects) {
    if (element === null || element === undefined || typeof element !== 'object') return element
    // Children arrive as arrays; an array node has no `type`, so it must be
    // descended into explicitly or its component children never render.
    if (Array.isArray(element)) return element.map((child) => expand(child, effects))
    const { type, props, children } = element
    if (type !== undefined && type.prototype instanceof Component) {
      // Class components are functions too, so they are matched first.
      classTypes.push(type)
      const instance = new type(props)
      element.children = [expand(instance.render(), effects)]
      return element
    }
    if (typeof type === 'function') {
      let store = stores.get(type)
      if (store === undefined) {
        store = []
        stores.set(type, store)
      }
      const outerHooks = hooks
      const outerCursor = cursor
      hooks = store
      cursor = 0
      let rendered
      try {
        rendered = type({ ...props, children })
      } finally {
        hooks = outerHooks
        cursor = outerCursor
      }
      element.children = [expand(rendered, effects)]
      for (const hook of store) if (hook?.effect !== undefined) effects.push(hook.effect)
      return element
    }
    if (Array.isArray(children)) {
      element.children = children.map((child) => expand(child, effects))
    }
    return element
  }

  return {
    React,
    classTypes,
    /** @returns {{ tree: object, effects: Function[], classTypes: Function[] }} */
    mount(component, props) {
      const effects = []
      const tree = expand({ type: component, props: props ?? {}, children: [] }, effects)
      return { tree, effects, classTypes }
    },
  }
}

/** @returns {string[]} every string in a rendered tree */
function textsOf(node, out = []) {
  if (node === null || node === undefined) return out
  if (typeof node === 'string' || typeof node === 'number') {
    out.push(String(node))
    return out
  }
  if (Array.isArray(node)) {
    for (const child of node) textsOf(child, out)
    return out
  }
  if (typeof node === 'object') textsOf(node.children ?? [], out)
  return out
}

/**
 * The first element in a rendered tree whose props include `name`.
 *
 * A test that has to press something in the panel cannot address it by name, so
 * it addresses it by the prop the call site passed to that component.
 *
 * @returns {object|undefined}
 */
function firstWithProp(node, name) {
  if (node === null || node === undefined || typeof node !== 'object') return undefined
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = firstWithProp(child, name)
      if (hit !== undefined) return hit
    }
    return undefined
  }
  if (node.props !== undefined && node.props[name] !== undefined) return node
  return firstWithProp(node.children ?? [], name)
}

/** @returns {string[]} every className in a rendered tree */
function classesOf(node, out = []) {
  if (node === null || node === undefined || typeof node !== 'object') return out
  if (Array.isArray(node)) {
    for (const child of node) classesOf(child, out)
    return out
  }
  if (typeof node.props?.className === 'string') out.push(node.props.className)
  classesOf(node.children ?? [], out)
  return out
}

/**
 * A locale service written the way the real one is: every method touches
 * `this`, so a detached call throws exactly as the host's does.
 */
function methodOnlyLocale(localeId = 'zh-CN') {
  return {
    listeners: new Set(),
    register() {
      return () => {}
    },
    getLocale() {
      return { locale: localeId }
    },
    subscribe(fn) {
      this.listeners.add(fn)
      return () => this.listeners.delete(fn)
    },
  }
}

/**
 * Execute the bundle in a captured "browser".
 *
 * @param {object} [documentStub]
 * @returns {{ id: string, factory: Function }}
 */
function loadBundle(documentStub) {
  let entry = null
  const windowStub = {
    __ModuleLoader__: {
      load(registration) {
        entry = registration
      },
    },
    // The panel subscribes to `resize` while a row is expanded. A render test
    // that opens a row runs that effect, so the double has to accept a listener
    // and hand back nothing when it is removed.
    addEventListener() {},
    removeEventListener() {},
  }
  const run = new Function('window', 'document', 'navigator', source) // eslint-disable-line no-new-func
  run(windowStub, documentStub, { language: 'zh-CN' })
  assert.ok(entry !== null, 'the bundle must register itself with window.__ModuleLoader__')
  return entry
}

/** A document double that records the stylesheet tags the bundle manages. */
function fakeDocument() {
  const tags = []
  return {
    tags,
    querySelectorAll(selector) {
      if (!selector.includes('data-plugin-css')) return []
      return tags.filter((tag) => tag.attrs['data-plugin-css'] !== undefined)
    },
    createElement() {
      return {
        attrs: {},
        textContent: '',
        parentNode: null,
        setAttribute(name, value) {
          this.attrs[name] = value
        },
      }
    },
    head: {
      appendChild(tag) {
        tag.parentNode = {
          removeChild() {
            const index = tags.indexOf(tag)
            if (index >= 0) tags.splice(index, 1)
          },
        }
        tags.push(tag)
      },
    },
  }
}

/**
 * Mount the plugin's client half against a recording context.
 *
 * @param {Function} ReactImpl
 * @returns {{ registered: Map<string, {options: object, component: Function}>, effects: string[] }}
 */
function mountPlugin(ReactImpl) {
  const entry = loadBundle()
  const plugin = entry.factory((name) => (name === 'react' ? ReactImpl : undefined))
  const registered = new Map()
  const effects = []
  const ctx = {
    effect(callback, label) {
      effects.push(label)
      const dispose = callback()
      return typeof dispose === 'function' ? dispose : () => {}
    },
    locale: methodOnlyLocale(),
    slots: {
      inject(_name, callback) {
        callback()
        return () => {}
      },
      register(options, component) {
        registered.set(options.name, { options, component })
        return () => {}
      },
    },
  }
  plugin.apply(ctx)
  return { registered, effects }
}

test('the bundle registers itself under the package name', () => {
  const entry = loadBundle()
  assert.equal(entry.id, manifest.name)
  assert.equal(typeof entry.factory, 'function')
})

test('the bundle is a classic script: no module syntax, no stray imports', () => {
  assert.doesNotMatch(source, /^\s*import\s/m, 'the client half is not an ES module')
  assert.doesNotMatch(source, /^\s*export\s/m, 'the client half must not export')
  // The only module request is the frozen platform table's `react`.
  const requires = [...source.matchAll(/require\(\s*['"]([^'"]+)['"]\s*\)/g)].map((match) => match[1])
  assert.deepEqual([...new Set(requires)], ['react'])
})

test('the factory returns a mountable plugin declaring its services', () => {
  const entry = loadBundle()
  const plugin = entry.factory((name) => {
    if (name === 'react') return reactStub
    throw new Error(`unexpected module request: ${name}`)
  })
  // The declared dependencies are load-bearing: client services reach a plugin
  // through `inject` (the shipped panels declare the same list), and a service
  // that is used but not declared is exactly how the hand-off picker rendered
  // empty and the receipt's jump button did nothing.
  // `workspaces` used to be declared here and never read; a declared-but-unused
  // service makes the panel harder to mount in a lean client composition.
  assert.deepEqual(plugin.inject, ['sessions', 'uiWorkspace', 'slots', 'locale'])
  assert.equal(typeof plugin.apply, 'function')
})

test('apply registers the dictionary, the stylesheet and both slots', () => {
  const { registered, effects } = mountPlugin(reactStub)
  assert.ok(effects.some((label) => /dictionaries/.test(label)))
  assert.ok(effects.some((label) => /styles/.test(label)))

  const sidebar = registered.get('sidebar.panellist')
  const main = registered.get('main')
  assert.ok(sidebar !== undefined, 'the sidebar entry must be registered')
  assert.ok(main !== undefined, 'the main panel must be registered')
  assert.equal(typeof sidebar.component, 'function')
  assert.equal(typeof main.component, 'function')
  assert.equal(sidebar.options.id, main.options.key, 'the sidebar id and the panel key must match')
  assert.equal(typeof sidebar.options.label, 'function')
  assert.equal(sidebar.options.label(), '待办')
})

test('the sidebar entry carries the unfinished count through the 0.3 trailing slot', async () => {
  // DSH 0.3 added `sidebar.panellist.trailing`, an inline count beside a panel entry. The
  // badge reads /health while the panel is closed and renders the number (warning colour when
  // something is overdue). The slot itself is optional: a 0.2.x host never calls the inject
  // callback, so the test only checks that the registration exists and renders.
  const runtime = createRuntime()
  const { registered } = mountPlugin(runtime.React)
  const sidebar = registered.get('sidebar.panellist')
  const trailing = registered.get('sidebar.panellist.trailing')
  assert.ok(trailing !== undefined, 'the trailing count must be registered')
  assert.equal(trailing.options.id, sidebar.options.id, 'same id as the sidebar entry, or it attaches to nothing')

  const originalFetch = globalThis.fetch
  globalThis.fetch = async () => ({
    status: 200,
    json: async () => ({ ok: true, data: { counts: { open: 2, doing: 1, overdue: 1 } } }),
  })
  const disposers = []
  const t = (key, params) => `${key}:${params?.n ?? ''}:${params?.overdue ?? ''}`
  try {
    const first = runtime.mount(trailing.component, { t, wide: true, active: false })
    for (const effect of first.effects) {
      const dispose = effect()
      if (typeof dispose === 'function') disposers.push(dispose)
    }
    await new Promise((resolve) => setTimeout(resolve, 0))
    const second = runtime.mount(trailing.component, { t, wide: true, active: false })
    assert.match(textsOf(second.tree).join(' '), /^3$/, 'open + doing is the number shown')
    const badge = firstWithProp(second.tree, 'title')
    assert.match(badge.props.title, /nav\.countOverdue:3:1/, 'the hover sentence names the overdue part')
    assert.equal(badge.props['data-overdue'], '1')
  } finally {
    for (const dispose of disposers) dispose()
    globalThis.fetch = originalFetch
  }
})

test('the main panel mounts and runs its effects against method-only services', () => {
  // Regression: `ctx.locale.subscribe` touches `this.listeners`, so extracting
  // it into a local variable threw inside an effect. The shell retires a
  // crashing slot entry, so the panel went blank — and stayed blank.
  const runtime = createRuntime()
  const { registered } = mountPlugin(runtime.React)

  const originalFetch = globalThis.fetch
  globalThis.fetch = async () => ({
    status: 200,
    json: async () => ({
      ok: true,
      data: { todos: [], counts: { total: 0, open: 0, doing: 0, done: 0, cancelled: 0, overdue: 0 } },
    }),
  })
  const disposers = []
  try {
    const { tree, effects } = runtime.mount(registered.get('main').component, {})
    for (const effect of effects) {
      assert.doesNotThrow(() => {
        const dispose = effect()
        if (typeof dispose === 'function') disposers.push(dispose)
      }, 'an effect must not throw while the panel mounts')
    }
    const texts = textsOf(tree).join(' ')
    assert.match(texts, /全局待办/)
    assert.ok(classesOf(tree).includes('gt-root'), 'the panel root must render')
  } finally {
    // The panel polls while it is mounted; leave no timer behind.
    for (const dispose of disposers) dispose()
    globalThis.fetch = originalFetch
  }
})

test('a panel crash is contained and reported instead of blanking the entry', () => {
  const runtime = createRuntime()
  const { registered } = mountPlugin(runtime.React)

  // Mounting the wrapper is what captures the boundary class it renders.
  runtime.mount(registered.get('main').component, {})
  const Boundary = runtime.classTypes.at(-1)
  assert.equal(typeof Boundary, 'function', 'the locale wrapper must render an error boundary')

  const healthy = new Boundary({ component: () => null, componentProps: {} })
  assert.equal(textsOf(healthy.render()).length, 0, 'no error means no fallback')

  healthy.state = Boundary.getDerivedStateFromError(new Error('boom'))
  const texts = textsOf(healthy.render()).join(' ')
  assert.match(texts, /面板出错了/)
  assert.match(texts, /boom/)
  assert.equal(typeof healthy.retry, 'function', 'the fallback must offer a retry')
})

test('expanding a row renders its details without an unbound identifier', async () => {
  // Regression (issue #14): the readback block was guarded by
  // `ctx?.uiWorkspace?.openSession`, but `TodoItem` never received `ctx` — it was
  // neither destructured from props nor passed at the call site. Optional chaining
  // cannot rescue an unbound identifier, so opening any row threw `ReferenceError`
  // and the boundary replaced the whole panel with its fallback. A handful of
  // hook state is enough to reproduce it: mount, let the first load land, then
  // press the row.
  const runtime = createRuntime()
  const { registered } = mountPlugin(runtime.React)
  const panel = registered.get('main').component
  const todo = { ...createTodo({ title: 'expand me', description: 'a row that opens' }), sessionId: 'sess-1' }

  const originalFetch = globalThis.fetch
  globalThis.fetch = async (url) => {
    const target = String(url)
    return {
      status: 200,
      json: async () => ({
        ok: true,
        data: target.includes('/session')
          ? { session: { alive: true, tail: { at: Date.now(), text: 'the agent said something' } } }
          : {
              todos: [todo],
              counts: { total: 1, open: 1, doing: 0, done: 0, cancelled: 0, overdue: 0, stale: 0, inbox: 0, review: 0 },
            },
      }),
    }
  }
  const disposers = []
  const runEffects = (mounted) => {
    for (const effect of mounted.effects) {
      const dispose = effect()
      if (typeof dispose === 'function') disposers.push(dispose)
    }
  }
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0))
  try {
    // 1. empty panel: the load effect fills the hook store the runtime keeps for it.
    runEffects(runtime.mount(panel, {}))
    await settle()

    // 2. the record is on the board now; press it.
    const loaded = runtime.mount(panel, {})
    const row = firstWithProp(loaded.tree, 'onToggleOpen')
    assert.ok(row !== undefined, 'a loaded record renders as a row')
    row.props.onToggleOpen(todo.id)

    // 3. open: the detail renders and asks the host for the conversation tail.
    const opened = runtime.mount(panel, {})
    assert.match(textsOf(opened.tree).join(' '), /会话回读/, 'the row is open, so its detail section has to render')
    runEffects(opened)
    await settle()
    // 4. the tail arrives: the readback now renders the button that needs `ctx`.
    let settled
    assert.doesNotThrow(() => {
      settled = runtime.mount(panel, {})
    }, 'the readback must not throw on an identifier the item never received')
    assert.match(textsOf(settled.tree).join(' '), /the agent said something/, 'the tail is on screen')
  } finally {
    for (const dispose of disposers) dispose()
    globalThis.fetch = originalFetch
  }
})

test('opening the menu on a finished card lifts the card above the cards after it', async () => {
  // Issue #56: a finished card carries opacity: .72, which makes it its own stacking context.
  // The menu's z-index (3) only orders it inside that card, so the next card (same stacking
  // level, later in DOM) paints over the lower half of the menu. The menu reports its open
  // state and the card lifts itself with data-menu-open while the menu is open.
  const runtime = createRuntime()
  const { registered } = mountPlugin(runtime.React)
  const panel = registered.get('main').component
  const now = Date.now()
  const doneCard = (title) => ({
    ...createTodo({ title }, { now }),
    status: 'done',
    doneAt: now,
    review: { pending: true, at: now, by: 'agent' },
  })
  const todos = [doneCard('第一条已完成'), doneCard('第二条已完成')]

  const originalFetch = globalThis.fetch
  globalThis.fetch = async () => ({
    status: 200,
    json: async () => ({
      ok: true,
      data: {
        todos,
        matched: 2,
        counts: { total: 2, open: 0, doing: 0, done: 2, cancelled: 0, archived: 0, overdue: 0, inbox: 0, someday: 0, stale: 0, review: 2 },
      },
    }),
  })
  const disposers = []
  const runEffects = (mounted) => {
    for (const effect of mounted.effects) {
      const dispose = effect()
      if (typeof dispose === 'function') disposers.push(dispose)
    }
  }
  const cardsOf = (tree) => {
    const found = []
    const walk = (node) => {
      if (node === null || node === undefined || typeof node !== 'object') return
      if (Array.isArray(node)) {
        node.forEach(walk)
        return
      }
      if (node.props?.className === 'gt-item') {
        found.push(node)
        return
      }
      walk(node.children)
    }
    walk(tree)
    return found
  }
  try {
    // The stylesheet lifts the card itself; a rule only on .gt-menu could not escape the context.
    const rule = source.match(/^\.gt-item\[data-menu-open="1"\]\s*\{([^}]*)\}/m)?.[1] ?? ''
    assert.match(rule, /z-index:\s*[1-9]\d*/, 'an open menu lifts its card')

    // 1. load (initialFilter all so finished cards are on screen).
    runEffects(runtime.mount(panel, { initialFilter: 'all' }))
    await new Promise((resolve) => setTimeout(resolve, 0))
    const loaded = runtime.mount(panel, { initialFilter: 'all' })
    const loadedCards = cardsOf(loaded.tree)
    assert.equal(loadedCards.length, 2, 'both finished cards render')
    assert.ok(loadedCards.every((card) => card.props['data-menu-open'] === '0'), 'closed by default')

    // 2. press the first card's kebab: its card lifts, the second stays put.
    const kebab = firstWithProp(loadedCards[0], 'aria-haspopup')
    assert.ok(kebab !== undefined, 'the card has a menu button')
    kebab.props.onClick()
    const opened = runtime.mount(panel, { initialFilter: 'all' })
    const openedCards = cardsOf(opened.tree)
    assert.equal(openedCards[0].props['data-menu-open'], '1', 'the card with the open menu is lifted')
    assert.match(textsOf(openedCards[0]).join(' '), /详情/, 'the menu is rendered')

    // Pressing the kebab again puts the card back. (The fake runtime keeps one hook store per
    // component type, not per instance, so both cards share this state here; real React keeps
    // one per card — the assertion above is the wiring this test exists for.)
    firstWithProp(openedCards[0], 'aria-haspopup').props.onClick()
    const closed = runtime.mount(panel, { initialFilter: 'all' })
    assert.equal(cardsOf(closed.tree)[0].props['data-menu-open'], '0', 'closing the menu releases the card')
  } finally {
    for (const dispose of disposers) dispose()
    globalThis.fetch = originalFetch
  }
})

test('the list views say where the records they do not count went', async () => {
  // Issue #33: 「全部」 counts the list, and the inbox and Later are outside it by design — so a
  // person reading 28 with 32 in the file has to be told which four are missing. The chips above
  // open them; this line says they exist.
  const runtime = createRuntime()
  const { registered } = mountPlugin(runtime.React)
  const originalFetch = globalThis.fetch
  globalThis.fetch = async () => ({
    status: 200,
    json: async () => ({
      ok: true,
      data: {
        todos: [],
        matched: 1,
        counts: { total: 1, open: 1, doing: 0, done: 0, cancelled: 0, archived: 0, overdue: 0, inbox: 2, someday: 1, stale: 0, review: 0 },
      },
    }),
  })
  const disposers = []
  try {
    const first = runtime.mount(registered.get('main').component, {})
    for (const effect of first.effects) {
      const dispose = effect()
      if (typeof dispose === 'function') disposers.push(dispose)
    }
    await new Promise((resolve) => setTimeout(resolve, 0))
    const texts = textsOf(runtime.mount(registered.get('main').component, {}).tree).join(' ')
    assert.match(texts, /2 条在收件箱/, 'the inbox count is named')
    assert.match(texts, /1 条在「稍后」/, 'and the parked count')
    assert.match(texts, /不计入这里/, 'and that they are outside this number')
  } finally {
    for (const dispose of disposers) dispose()
    globalThis.fetch = originalFetch
  }
})

test('a hot reload replaces the previous stylesheet instead of reusing it', () => {
  // The module is swapped in place on hot reload; the old <style> tag is not.
  // Reusing it renders the new markup against old rules — new class names have no
  // styles at all — which reads as "the panel did not change".
  const documentStub = fakeDocument()
  const stale = { attrs: { 'data-plugin-css': 'global-todo' }, textContent: '.gt-root{color:red}', parentNode: null }
  documentStub.head.appendChild(stale)

  const entry = loadBundle(documentStub)
  const plugin = entry.factory((name) => (name === 'react' ? reactStub : undefined))
  const effects = []
  plugin.apply({
    effect(callback) {
      const dispose = callback()
      if (typeof dispose === 'function') effects.push(dispose)
      return () => {}
    },
    locale: methodOnlyLocale(),
    slots: {
      inject: (_name, callback) => {
        callback()
        return () => {}
      },
      register: () => () => {},
    },
  })

  assert.equal(documentStub.tags.includes(stale), false, 'the stale tag must be gone')
  assert.equal(documentStub.tags.length, 1, 'exactly the current stylesheet remains')
  const current = documentStub.tags[0]
  assert.match(current.attrs['data-plugin-css-rev'], /^ui\d+$/)
  assert.match(current.textContent, /\.gt-groups/, 'the current build\'s CSS must be installed')
  assert.doesNotMatch(current.textContent, /color:red/)
})

test('full-width textareas include padding and borders in their width', () => {
  const rule = source.match(/^\.gt-textarea\s*\{([^}]*)\}/m)?.[1] ?? ''
  assert.match(rule, /width:\s*100%/)
  assert.match(rule, /box-sizing:\s*border-box/)
})

test('only theme tokens that exist are used', () => {
  const tokens = [...source.matchAll(/var\((--[a-z0-9-]+)\)/g)].map((match) => match[1])
  assert.ok(tokens.length > 20, 'the panel is styled with tokens')
  for (const token of tokens) {
    assert.match(token, /^--dsw-(alias|specific)-/, `unknown token ${token}`)
  }
})

test('a surface token is never used as a text colour', () => {
  // The bug this guards: `.gt-btn-primary` painted its label with `--dsw-alias-bg-base`, the
  // *canvas* token. That reads as "the opposite of the background" in the default themes, and it
  // is exactly why it survived review — but a wallpaper theme sets the canvas transparent so the
  // picture shows through, and then the label is transparent too: the button keeps its white pill
  // and loses its word (reported with a screenshot on 2026-10-28). A surface token belongs in a
  // `background`/`border-color`; text uses a `label-*` token.
  const start = source.indexOf('const CSS = `')
  const css = source.slice(start, source.indexOf('`', start + 'const CSS = `'.length))
  const surfaces = ['--dsw-alias-bg-', '--dsw-alias-border-', '--dsw-alias-menu-', '--dsw-alias-scrollbar-', '--dsw-specific-menu']
  const offenders = []
  for (const match of css.matchAll(/(?:^|[;{\s])(color|fill|stroke)\s*:\s*var\(\s*(--[a-z0-9-]+)/g)) {
    const token = match[2]
    if (surfaces.some((prefix) => token.startsWith(prefix))) offenders.push(`${match[1]}: ${token}`)
  }
  assert.deepEqual(offenders, [], 'text colours must come from label-* / state-* tokens, not from surfaces')
})

test('no literal colors leak into the stylesheet', () => {
  // Slice to the end of the template literal, not to the first '.gt-root' inside it.
  // The old end index sat 14 characters into the CSS, so this guard never actually
  // looked at a single colour and every literal would have passed.
  const start = source.indexOf('const CSS = `')
  const css = source.slice(start, source.indexOf('`', start + 'const CSS = `'.length))
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b/, 'use theme tokens instead of hex colors')
  assert.doesNotMatch(css, /\brgba?\(/, 'use theme tokens instead of rgb()')
})

test('the two dictionaries cover the same keys, and English stays English', () => {
  const block = (marker) => {
    const start = source.indexOf(marker)
    return source.slice(start, source.indexOf('\n    }', start))
  }
  const keys = (marker) => [...block(marker).matchAll(/^ {6}'([^']+)':/gm)].map((match) => match[1])
  const zhKeys = [...new Set(keys('const zh = {'))]
  const enKeys = new Set(keys('const en = {'))
  // A missing key silently falls back to Chinese, which an English reader sees as a bug.
  assert.deepEqual(zhKeys.filter((key) => !enKeys.has(key)), [], 'every Chinese key has an English one')
  const enCjk = [...block('const en = {').matchAll(/^ {6}'([^']+)': '([^']*)'/gm)]
    .filter((match) => /[\u4e00-\u9fff]/.test(match[2]))
    .map((match) => match[1])
  assert.deepEqual(enCjk, [], 'no English value is actually Chinese')
})

test('the panel talks to the host over a document-relative path', () => {
  assert.match(source, /const API = 'api\/global-todo'/)
  assert.doesNotMatch(source, /const API = '\/api\//, 'a root-absolute fetch escapes the deployment prefix')
})

test('every route the client calls exists on the host', async () => {
  const { ROUTE_BASE, createRoutes } = await import('../lib/routes.js')
  const hostPaths = new Set(
    createRoutes({
      service: { list: async () => ({}), get: async () => ({}), describe: async () => ({}), stats: async () => ({}) },
      dispatcher: { capabilities: () => ({}), dispatch: async () => ({}) },
      version: 'test',
    }).map((route) => route.path.replace(`${ROUTE_BASE}/`, '')),
  )
  const called = new Set([...source.matchAll(/call\(\s*'([a-z]+)'/g)].map((match) => match[1]))
  assert.ok(called.size >= 6, 'the panel calls the API')
  for (const suffix of called) {
    assert.ok(hostPaths.has(suffix), `client calls /${suffix} but the host does not serve it`)
  }
  assert.equal(`/${source.match(/const API = '([^']+)'/)[1]}`, ROUTE_BASE)
})
