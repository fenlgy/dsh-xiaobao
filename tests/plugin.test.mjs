/**
 * End-to-end wiring test for `index.js`: build a minimal Cordis-like context,
 * call the real `apply()`, then drive the registered tools and the registered
 * HTTP route exactly as the harness would. Everything below the plugin (mock
 * KJB server, fetch) is real.
 */
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { after, before, describe, it } from 'node:test'

process.env.KJB_MOCK_PORT = '18997'
process.env.KJB_MOCK_HOST = '127.0.0.1'
process.env.DSH_HOME = '/tmp/kjb-plugin-test-home'

const { server: mock } = await import('../scripts/mock-api/server.mjs')
const { apply, sameOrigin } = await import('../index.js')

const BASE = 'http://127.0.0.1:18997'
const KEY = 'plugin-test-key'

/** A tiny context exposing just the services this plugin looks up. */
function createFakeCtx() {
  const tools = new Map()
  const routes = []
  const sections = []
  const listeners = new Map()
  const effects = []
  const services = new Map()
  const rpcHandlers = new Map()

  const ctx = {
    logger: () => ({ info() {}, warn() {}, debug() {}, error() {} }),
    get: name => services.get(name),
    inject(names, callback) {
      if (names.every(name => services.has(name))) callback(ctx)
    },
    effect(fn) {
      const disposer = fn()
      effects.push(disposer)
      return disposer
    },
    on(event, fn) {
      listeners.set(event, fn)
      return () => listeners.delete(event)
    },
    tools: {
      register(definition) {
        tools.set(definition.name, definition)
        return () => tools.delete(definition.name)
      },
    },
    systemPrompt: {
      section(section) {
        sections.push(section)
        return () => {}
      },
      getSectionOrder() {
        return 1000
      },
    },
    webServer: {
      register(route) {
        routes.push(route)
        return () => {}
      },
      getOrigin() {
        return 'http://127.0.0.1:12345'
      },
    },
    credentials: {
      async resolve(reference) {
        return reference === 'KJB_TEST_KEY' ? { value: KEY, source: 'env' } : undefined
      },
      async describe(reference) {
        return reference === 'KJB_TEST_KEY'
          ? { configured: true, source: 'env', writable: true }
          : { configured: false, writable: true }
      },
      async set() {},
      async unset() {},
    },
    connection: {
      rpc: {
        handle(channel, handler) {
          rpcHandlers.set(channel, handler)
          return () => { rpcHandlers.delete(channel) }
        },
      },
    },
  }
  for (const name of ['tools', 'systemPrompt', 'webServer', 'credentials', 'connection']) services.set(name, ctx[name])
  return { ctx, tools, routes, sections, listeners, effects, rpcHandlers }
}

/** Build a readable mock request for the route handler. */
function createRequest({ method = 'GET', url = '/kjb/status', headers = {}, body } = {}) {
  const stream = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))])
  stream.method = method
  stream.url = url
  stream.headers = headers
  return stream
}

/** Capture a mock response. */
function createResponse() {
  const captured = { status: 0, headers: {}, body: '' }
  const res = {
    writeHead(status, headers) {
      captured.status = status
      captured.headers = headers
    },
    end(buffer) {
      captured.body = buffer === undefined ? '' : buffer.toString()
    },
  }
  return { res, captured }
}

let fake
let route
let token

before(async () => {
  if (!mock.listening) await new Promise(resolve => mock.once('listening', resolve))
  fake = createFakeCtx()
  apply(fake.ctx, { baseUrl: BASE, apiKeyEnv: 'KJB_TEST_KEY', timeoutMs: 5000 })
  route = fake.routes.find(entry => entry.path === '/kjb')
  assert.ok(route, 'the bridge route must be registered')
  const table = []
  fake.listeners.get('webserver/index-inject')(table)
  token = table[0]?.value?.token
  assert.ok(token, 'the page token must be injected')
})

after(async () => {
  await new Promise(resolve => mock.close(resolve))
})

/** Call the real route handler with the injected token. */
async function callRoute({ method = 'GET', path = '/kjb/status', headers = {}, body } = {}) {
  const request = createRequest({
    method,
    url: path,
    headers: { 'x-kjb-plugin-token': token, ...headers },
    body,
  })
  const { res, captured } = createResponse()
  await route.handler(request, res)
  return { ...captured, json: captured.body === '' ? undefined : JSON.parse(captured.body) }
}

describe('registration', () => {
  it('registers the five tools and one prompt section', () => {
    assert.deepEqual([...fake.tools.keys()].sort(), ['kjb_create', 'kjb_get', 'kjb_meta', 'kjb_search', 'kjb_update'])
    assert.equal(fake.sections.length, 1)
    assert.equal(fake.sections[0].name, 'kjb:usage')
    assert.match(fake.sections[0].text, /kjb:work-item\/166/)
  })

  it('registers a prefix route and injects the page token and origin', () => {
    assert.equal(route.kind, 'prefix')
    assert.equal(route.path, '/kjb')
    assert.equal(route.auth, 'anonymous', 'DSH authenticates web routes by default')
    assert.equal(typeof token, 'string')
    assert.ok(token.length > 20)
    const table = []
    fake.listeners.get('webserver/index-inject')(table)
    assert.equal(table[0].value.origin, 'http://127.0.0.1:12345')
    assert.equal(table[0].value.path, '/kjb')
  })
})

describe('bridge route', () => {
  it('registers an authenticated RPC bridge for the desktop shell', async () => {
    const handler = fake.rpcHandlers.get('/kjb-rpc')
    assert.equal(typeof handler, 'function')
    const result = await handler('request', { method: 'GET', path: '/settings' }, new AbortController().signal, {})
    assert.equal(result.ok, true)
    assert.equal(result.value.status, 200)
    assert.equal(result.value.payload.ok, true)
    assert.equal(result.value.payload.data.settings.baseUrl, BASE)
  })

  it('rejects a request without the token', async () => {
    const response = await callRoute({ headers: { 'x-kjb-plugin-token': 'wrong' } })
    assert.equal(response.status, 403)
  })

  it('reports status from the row config and credentials', async () => {
    const response = await callRoute()
    assert.equal(response.status, 200)
    assert.equal(response.json.data.configured, true)
    assert.equal(response.json.data.baseUrl, BASE)
    assert.equal(response.json.data.apiKeyConfigured, true)
  })

  it('lists and reads records through the real API', async () => {
    const list = await callRoute({ path: '/kjb/items/work-item?pageSize=3' })
    assert.equal(list.status, 200)
    assert.equal(list.json.data.items.length, 3)

    const one = await callRoute({ path: '/kjb/items/document/102' })
    assert.equal(one.status, 200)
    assert.match(one.json.data.item.content, /信用评分体系设计/)
  })

  it('creates and updates through the bridge', async () => {
    const created = await callRoute({
      method: 'POST',
      path: '/kjb/items/work-item',
      body: { title: '桥接层创建的需求', itemType: 10, priority: 2 },
    })
    assert.equal(created.status, 200)
    const id = created.json.data.item.id

    const updated = await callRoute({
      method: 'PUT',
      path: `/kjb/items/work-item/${id}`,
      body: { status: 13 },
    })
    assert.equal(updated.status, 200)
    assert.equal(updated.json.data.item.status, 13)
  })

  it('maps an upstream 404 to a 404 bridge reply', async () => {
    const response = await callRoute({ path: '/kjb/items/document/999999' })
    assert.equal(response.status, 404)
    assert.equal(response.json.error.code, 'not_found')
  })

  it('probes the deployment for the settings dialog', async () => {
    const response = await callRoute({ path: '/kjb/test' })
    assert.equal(response.status, 200)
    assert.equal(response.json.data.ok, true)
    assert.equal(response.json.data.workItems.ok, true)
    assert.equal(response.json.data.documents.ok, true)
    assert.ok(response.json.data.latencyMs >= 0)
  })

  it('rejects a cross-origin request even with a valid token', async () => {
    const response = await callRoute({ headers: { origin: 'https://evil.example' } })
    assert.equal(response.status, 403)
  })

  it('accepts the page origin', async () => {
    const response = await callRoute({ headers: { origin: 'http://127.0.0.1:12345' } })
    assert.equal(response.status, 200)
  })

  it('accepts the localhost spelling and a file:// (null) page origin', async () => {
    const alias = await callRoute({ headers: { origin: 'http://localhost:12345' } })
    assert.equal(alias.status, 200)
    const fileOrigin = await callRoute({ headers: { origin: 'null' } })
    assert.equal(fileOrigin.status, 200)
  })

  it('accepts the Desktop application window origin', async () => {
    const response = await callRoute({ headers: { origin: 'dsh-app://app' } })
    assert.equal(response.status, 200)
    assert.equal(response.json.data.configured, true)
  })

  it('accepts the Desktop window before it has a page token', async () => {
    const request = createRequest({
      method: 'GET',
      url: '/kjb/status',
      headers: { origin: 'dsh-app://app' },
    })
    const { res, captured } = createResponse()
    await route.handler(request, res)
    assert.equal(captured.status, 200)
    assert.equal(JSON.parse(captured.body).data.configured, true)
  })

  it('answers a CORS preflight before the token check', async () => {
    const request = createRequest({
      method: 'OPTIONS',
      url: '/kjb/settings',
      headers: { origin: 'http://localhost:12345' },
    })
    const { res, captured } = createResponse()
    await route.handler(request, res)
    assert.equal(captured.status, 204)
    assert.equal(captured.headers['access-control-allow-origin'], 'http://localhost:12345')
    assert.match(captured.headers['access-control-allow-headers'], /x-kjb-plugin-token/)
  })

  it('lets a cross-origin page read its own rejection', async () => {
    const response = await callRoute({ headers: { origin: 'https://evil.example' } })
    assert.equal(response.status, 403)
    assert.equal(response.headers['access-control-allow-origin'], 'https://evil.example')
    assert.equal(response.json.error.code, 'cross_origin')
  })

  it('rejects a malformed JSON body', async () => {
    const request = createRequest({
      method: 'POST',
      url: '/kjb/items/work-item',
      headers: { 'x-kjb-plugin-token': token },
    })
    // Simulate a body that is not JSON.
    const broken = new Readable({ read() {} })
    broken.method = 'POST'
    broken.url = '/kjb/items/work-item'
    broken.headers = { 'x-kjb-plugin-token': token }
    const { res, captured } = createResponse()
    const pending = route.handler(broken, res)
    broken.push('{not json')
    broken.push(null)
    await pending
    assert.equal(captured.status, 400)
    assert.match(captured.body, /bad_request/)
    assert.equal(request.method, 'POST')
  })
})

describe('origin aliases', () => {
  it('treats localhost and 127.0.0.1 on the same port as one origin', () => {
    assert.equal(sameOrigin('http://localhost:63822', 'http://127.0.0.1:63822'), true)
    assert.equal(sameOrigin('http://127.0.0.1:63822', 'http://127.0.0.1:63822'), true)
    assert.equal(sameOrigin('http://[::1]:63822', 'http://127.0.0.1:63822'), true)
  })

  it('rejects another port, scheme or host', () => {
    assert.equal(sameOrigin('http://localhost:5174', 'http://127.0.0.1:63822'), false)
    assert.equal(sameOrigin('https://localhost:63822', 'http://127.0.0.1:63822'), false)
    assert.equal(sameOrigin('https://evil.example', 'http://127.0.0.1:63822'), false)
    assert.equal(sameOrigin('null', 'http://127.0.0.1:63822'), false)
  })
})

describe('tools through the plugin', () => {
  it('runs kjb_meta and kjb_search against the configured server', async () => {
    const meta = await fake.tools.get('kjb_meta').execute({}, { signal: new AbortController().signal })
    assert.equal(meta.configured, true)
    assert.ok(meta.statuses.includes('已完成=13'))

    const found = await fake.tools.get('kjb_search').execute(
      { query: '集团', limit: 4 },
      { signal: new AbortController().signal },
    )
    assert.ok(found.count > 0)
    assert.ok(found.rows.some(row => row.ref === 'kjb:work-item/166'))
  })

  it('runs kjb_get and renders a bounded body', async () => {
    const tool = fake.tools.get('kjb_get')
    const value = await tool.execute({ ref: 'kjb:doc/107' }, { signal: new AbortController().signal })
    assert.equal(value.title, 'CRM 需求文档')
    const blocks = tool.output.render({ ref: 'kjb:doc/107' }, value)
    assert.match(blocks[0].text, /销售线索/)
  })
})
