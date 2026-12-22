/**
 * Smoke test for the built browser artifact: it must register the plugin, the
 * page, the sidebar entry, the `@` source and the mention chip using the host
 * React facade — without a build step at test time.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import * as HostReact from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import path from 'node:path'
import { before, describe, it } from 'node:test'

const bundlePath = path.resolve('client.js')
let captured
const calls = { sources: [], rules: [], slots: [], dictionaries: {} }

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
        calls.dictionaries[namespace] = dictionaries
        return () => {}
      },
      bind: namespace => (key, params) => {
        const template = calls.dictionaries[namespace]?.zh?.[key] ?? key
        return params === undefined ? template : template.replace(/\{(\w+)\}/g, (_m, name) => String(params[name] ?? ''))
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
    uiConversation: { userText: { register(rule) { calls.rules.push(rule); return () => {} } } },
    uiWorkspace: { startSession() {} },
    connection: {
      rpc: {
        async call(channel, endpoint, payload) {
          return { ok: false, error: { code: 'test', message: `${channel}/${endpoint}` } }
        },
      },
    },
  }
  for (const name of ['inputTriggers', 'uiConversation', 'uiWorkspace', 'connection']) services.set(name, ctx[name])
  return ctx
}

before(() => {
  assert.ok(fs.existsSync(bundlePath), 'client.js must be built and committed')
  globalThis.window = { __ModuleLoader__: { load(definition) { captured = definition } } }
  globalThis.__KJB_PLUGIN__ = { token: 'page-token', path: '/kjb', origin: 'http://127.0.0.1:63822' }
  globalThis.__DSH_TRANSPORT__ = { streamBaseUrl: 'http://127.0.0.1:63822/' }
  // The bundle brings its own React; the slot shell still uses the host copy.
  return import(bundlePath)
})

describe('browser bundle', () => {
  it('registers itself under the package name', () => {
    assert.ok(captured, 'the bundle must call window.__ModuleLoader__.load')
    assert.equal(captured.id, 'dsh-xiaobao')
    assert.equal(typeof captured.factory, 'function')
  })

  it('contributes the page, the sidebar row and the dictionaries', () => {
    const plugin = captured.factory(name => {
      if (name === 'react') return HostReact
      throw new Error(`unexpected require(${name})`)
    })
    assert.equal(plugin.name, 'dsh-xiaobao')
    assert.deepEqual(plugin.inject, ['slots', 'locale', 'uiWorkspace', 'connection'])
    plugin.apply(createFakeCtx())

    const main = calls.slots.find(entry => entry.name === 'main')
    const panel = calls.slots.find(entry => entry.name === 'sidebar.panellist')
    const chip = calls.slots.find(entry => entry.name === 'conversation.user.text.node')
    assert.equal(main.key, 'kjb')
    assert.equal(panel.id, 'kjb')
    assert.equal(typeof panel.label, 'function')
    assert.equal(chip.key, 'kjb')
    assert.ok(calls.dictionaries.kjb.zh && calls.dictionaries.kjb.en)
    assert.equal(calls.sources.length, 1)
    assert.equal(calls.sources[0].name, 'kjb')
    assert.equal(calls.rules.length, 1)
  })

  it('renders the sidebar icon instead of crashing the slot', () => {
    const panel = calls.slots.find(entry => entry.name === 'sidebar.panellist')
    const html = renderToStaticMarkup(HostReact.createElement(panel.component, { size: 18, active: true }))
    assert.match(html, /<svg[\s>]/)
  })

  it('renders a requirement and a document mention chip', () => {
    const chip = calls.slots.find(entry => entry.name === 'conversation.user.text.node').component
    const requirement = renderToStaticMarkup(HostReact.createElement(chip, {
      node: { data: { label: 'BOSS 端支持集团架构' } },
      raw: '@[BOSS 端支持集团架构](kjb:work-item/322)',
      t: key => (key === 'tabDocuments' ? '文档' : key),
    }))
    assert.match(requirement, /BOSS 端支持集团架构/)
    assert.match(requirement, /kjb-chip/)
    const document = renderToStaticMarkup(HostReact.createElement(chip, {
      node: { data: { label: '集团架构' } },
      raw: '@[集团架构](kjb:doc/103)',
      t: key => (key === 'tabDocuments' ? '文档' : key),
    }))
    assert.match(document, /文档/)
  })

  it('builds a mention through the @ source', () => {
    const source = calls.sources[0]
    const outcome = source.onPick({
      candidate: { value: JSON.stringify({ kind: 'work-item', id: '322', title: 'BOSS 端支持集团架构' }) },
      action: 'pick',
    })
    assert.equal(outcome.insert.ref, '@[BOSS 端支持集团架构](kjb:work-item/322)')
    assert.equal(outcome.insert.appearance, 'file')
  })
})
