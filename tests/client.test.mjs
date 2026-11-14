/**
 * Browser-half smoke test without a browser: execute `client.js` with a fake
 * module loader, fake React and fake Cordis context, then drive the pieces the
 * shell would drive — slot registrations, the `@` source and the mention rule.
 *
 * Rendering itself is not exercised here; the page is verified in the GUI.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { before, describe, it } from 'node:test'

const PLUGIN_ID = 'kjb-in-dsh'

/** Minimal React stand-in: only createElement is used at registration time. */
const ReactStub = {
  createElement: (type, props, ...children) => ({ type, props, children }),
  Fragment: 'Fragment',
  useState: value => [value, () => {}],
  useEffect: () => {},
  useMemo: fn => fn(),
  useRef: () => ({ current: null }),
  useCallback: fn => fn,
}

let plugin
let captured
const calls = { sources: [], rules: [], slots: [], sessions: [] }

function createFakeCtx() {
  const services = new Map()
  const ctx = {
    effect(fn) {
      const disposer = fn()
      return typeof disposer === 'function' ? disposer : () => {}
    },
    inject(names, callback) {
      if (names.every(name => services.has(name))) callback(ctx)
    },
    get: name => services.get(name),
    locale: {
      register(namespace, dictionaries) {
        captured.dictionaries[namespace] = dictionaries
        return () => {}
      },
      bind: namespace => (key, params) => {
        const table = captured.dictionaries[namespace]?.zh ?? {}
        const template = table[key] ?? key
        return params === undefined
          ? template
          : template.replace(/\{(\w+)\}/g, (_match, name) => String(params[name] ?? ''))
      },
    },
    slots: {
      inject(name, factory) {
        const disposer = factory()
        return typeof disposer === 'function' ? disposer : () => {}
      },
      register(options, component) {
        calls.slots.push({ ...options, component })
        return () => {}
      },
    },
    inputTriggers: {
      registerSource(source) {
        calls.sources.push(source)
        return () => {}
      },
    },
    uiConversation: {
      userText: {
        register(rule) {
          calls.rules.push(rule)
          return () => {}
        },
      },
    },
    uiWorkspace: {
      startSession(...args) {
        calls.sessions.push(args)
      },
    },
  }
  for (const name of ['inputTriggers', 'uiConversation', 'uiWorkspace']) services.set(name, ctx[name])
  return ctx
}

before(async () => {
  captured = { dictionaries: {} }
  globalThis.window = {
    __ModuleLoader__: {
      load(definition) {
        captured.definition = definition
      },
    },
  }
  globalThis.__KJB_PLUGIN__ = { token: 'page-token', path: '/kjb', version: '0.1.0' }
  globalThis.__DSH_TRANSPORT__ = { streamBaseUrl: 'http://127.0.0.1:12345/' }
  globalThis.fetch = async (url, init) => {
    captured.lastFetch = { url: String(url), init }
    return {
      ok: true,
      status: 200,
      async json() {
        return {
          ok: true,
          data: {
            query: '集团',
            workItems: [
              { kind: 'work-item', ref: 'kjb:work-item/166', id: '166', code: 'REQ-166', title: 'BOSS 端支持集团架构', statusLabel: '待规划', priorityLabel: '高', owner: 'li', snippet: '集团客户需要三级架构' },
            ],
            documents: [
              { kind: 'document', ref: 'kjb:doc/103', id: '103', title: '集团架构', categoryName: '会员', statusLabel: '草稿', snippet: '集团 - 子公司' },
            ],
            errors: [],
          },
        }
      },
    }
  }

  await import(pathToFileURL(path.resolve('client.js')).href)
  assert.equal(captured.definition.id, PLUGIN_ID, 'module id must equal the package name')
  plugin = captured.definition.factory(name => {
    if (name === 'react') return ReactStub
    throw new Error(`unexpected require(${name})`)
  })
  plugin.apply(createFakeCtx())
})

describe('client module', () => {
  it('declares the package id, slots and services', () => {
    assert.equal(plugin.name, PLUGIN_ID)
    assert.deepEqual(plugin.inject, ['slots', 'locale'])
  })

  it('registers the main page before the sidebar entry', () => {
    const main = calls.slots.find(entry => entry.name === 'main')
    const panel = calls.slots.find(entry => entry.name === 'sidebar.panellist')
    assert.ok(main, 'main page registration missing')
    assert.equal(main.key, 'kjb')
    assert.ok(panel, 'sidebar entry registration missing')
    assert.equal(panel.id, 'kjb')
    assert.equal(typeof panel.label, 'function')
  })

  it('registers the mention chip and locale dictionaries', () => {
    const chip = calls.slots.find(entry => entry.name === 'conversation.user.text.node')
    assert.ok(chip, 'chip renderer missing')
    assert.equal(chip.key, 'kjb')
    assert.ok(captured.dictionaries.kjb.zh, 'zh dictionary missing')
    assert.ok(captured.dictionaries.kjb.en, 'en dictionary missing')
  })
})

describe('@ reference source', () => {
  it('registers exactly one source on @', () => {
    assert.equal(calls.sources.length, 1)
    assert.equal(calls.sources[0].trigger, '@')
    assert.equal(calls.sources[0].name, 'kjb')
  })

  it('maps bridge search results into grouped candidate rows', async () => {
    const rows = await calls.sources[0].candidates(
      { sessionId: 's1' },
      { query: '集团', signal: new AbortController().signal },
    )
    assert.equal(rows.length, 2)
    assert.equal(rows[0].section, '工作项')
    assert.equal(rows[0].label, 'REQ-166 BOSS 端支持集团架构')
    assert.equal(rows[1].section, '文档')
    assert.match(captured.lastFetch.url, /\/kjb\/search\?q=%E9%9B%86%E5%9B%A2&limit=6/)
    assert.equal(captured.lastFetch.init.headers['x-kjb-plugin-token'], 'page-token')
  })

  it('prefers the injected origin over a shell transport base', async () => {
    const savedInjected = globalThis.__KJB_PLUGIN__
    const savedTransport = globalThis.__DSH_TRANSPORT__
    globalThis.__KJB_PLUGIN__ = { token: 'page-token', path: '/kjb', origin: 'http://127.0.0.1:12345' }
    globalThis.__DSH_TRANSPORT__ = { streamBaseUrl: 'http://127.0.0.1:9/' }
    try {
      await calls.sources[0].candidates({ sessionId: 's1' }, { query: 'x', signal: new AbortController().signal })
      assert.match(captured.lastFetch.url, /^http:\/\/127\.0\.0\.1:12345\/kjb\/search/)
    } finally {
      globalThis.__KJB_PLUGIN__ = savedInjected
      globalThis.__DSH_TRANSPORT__ = savedTransport
    }
  })

  it('falls through to the next candidate when a root does not answer', async () => {
    const savedFetch = globalThis.fetch
    const savedInjected = globalThis.__KJB_PLUGIN__
    const savedTransport = globalThis.__DSH_TRANSPORT__
    const attempts = []
    globalThis.__KJB_PLUGIN__ = { token: 'page-token', path: '/kjb' }
    globalThis.__DSH_TRANSPORT__ = { streamBaseUrl: 'http://127.0.0.1:9/' }
    globalThis.fetch = async url => {
      attempts.push(String(url))
      if (attempts.length === 1) throw new TypeError('Failed to fetch')
      return {
        ok: true,
        status: 200,
        async json() {
          return { ok: true, data: { query: '', workItems: [], documents: [], errors: [] } }
        },
      }
    }
    try {
      await calls.sources[0].candidates({ sessionId: 's1' }, { query: 'x', signal: new AbortController().signal })
      assert.equal(attempts.length, 2)
      assert.match(attempts[1], /^http:\/\/127\.0\.0\.1:9\/kjb\/search/)
    } finally {
      globalThis.fetch = savedFetch
      globalThis.__KJB_PLUGIN__ = savedInjected
      globalThis.__DSH_TRANSPORT__ = savedTransport
    }
  })

  it('omits the token when the page was not injected', async () => {
    const saved = globalThis.__KJB_PLUGIN__
    globalThis.__KJB_PLUGIN__ = undefined
    await calls.sources[0].candidates({ sessionId: 's1' }, { query: 'x', signal: new AbortController().signal })
    assert.equal(captured.lastFetch.init.headers['x-kjb-plugin-token'], undefined)
    globalThis.__KJB_PLUGIN__ = saved
  })

  it('inserts a canonical mention for a picked requirement', () => {
    const outcome = calls.sources[0].onPick({
      candidate: { value: JSON.stringify({ kind: 'work-item', id: '166', title: 'BOSS 端支持集团架构' }) },
      action: 'pick',
    })
    assert.equal(outcome.insert.source, 'kjb')
    assert.equal(outcome.insert.ref, '@[BOSS 端支持集团架构](kjb:work-item/166)')
    assert.equal(outcome.insert.clipboardText, outcome.insert.ref)
    assert.equal(outcome.insert.appearance, 'file')
  })

  it('inserts a document mention and survives a malformed candidate', () => {
    const doc = calls.sources[0].onPick({
      candidate: { value: JSON.stringify({ kind: 'document', id: '103', title: '集团架构' }) },
      action: 'pick',
    })
    assert.equal(doc.insert.ref, '@[集团架构](kjb:doc/103)')
    assert.equal(calls.sources[0].onPick({ candidate: { value: '{' }, action: 'pick' }), undefined)
  })
})

describe('mention rule', () => {
  it('matches a requirement mention and exposes its label and ref', () => {
    const text = '帮我看下 @[BOSS 端支持集团架构](kjb:work-item/166) 这个需求'
    const rule = calls.rules[0]
    const match = rule.match(text, 0)
    assert.ok(match, 'mention not matched')
    assert.equal(match.id, 'kjb')
    assert.equal(text.slice(match.start, match.end), '@[BOSS 端支持集团架构](kjb:work-item/166)')
    assert.equal(match.data.label, 'BOSS 端支持集团架构')
  })

  it('matches a document mention later in the text', () => {
    const text = '参考 @[集团架构](kjb:doc/103) 的结构'
    const match = calls.rules[0].match(text, 0)
    assert.equal(match.data.ref, '@[集团架构](kjb:doc/103)')
  })

  it('ignores ordinary text and unrelated mentions', () => {
    assert.equal(calls.rules[0].match('没有引用', 0), undefined)
    assert.equal(calls.rules[0].match('看 @[文件](file:///tmp/a.md)', 0), undefined)
  })
})
