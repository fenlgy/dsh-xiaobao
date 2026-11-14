/**
 * Integration tests for the API transport and the browser bridge, run against
 * the local mock server in `scripts/mock-api/server.mjs`.
 *
 * `node --test` runs each test file in its own process, so setting the mock
 * port before the dynamic import keeps this file's server isolated.
 */
import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'

process.env.KJB_MOCK_PORT = '18999'
process.env.KJB_MOCK_HOST = '127.0.0.1'

const { server: mock } = await import('../scripts/mock-api/server.mjs')
const { KjbClient, KjbApiError, redact, joinUrl } = await import('../lib/api.js')
const { createBridge } = await import('../lib/bridge.js')
const { createOperations } = await import('../lib/operations.js')

const BASE = 'http://127.0.0.1:18999'
const KEY = 'test-key-0123456789'

function clientFor(key = KEY, extra = {}) {
  return new KjbClient({ baseUrl: BASE, apiKey: () => key, timeoutMs: 4000, ...extra })
}

const TOKEN = 'bridge-token-for-tests'

const status = async () => ({ configured: true, baseUrl: BASE, apiKeyConfigured: true, apiKeyEnv: 'KJB_API_KEY', timeoutMs: 4000 })

function bridgeFor(client = clientFor(), overrides = {}) {
  return createBridge({
    ops: createOperations({ getClient: () => client, status }),
    token: TOKEN,
    status,
    readSettings: () => ({ baseUrl: BASE, apiKeyEnv: 'KJB_API_KEY', timeoutMs: 4000 }),
    writeSettings: () => {},
    saveKey: async () => {},
    clearKey: async () => {},
    ...overrides,
  })
}

function call(bridge, { method = 'GET', path = '', query = {}, body, token = TOKEN } = {}) {
  return bridge.handle({
    method,
    pathname: path,
    searchParams: new URLSearchParams(query),
    headers: { 'x-kjb-plugin-token': token },
    body,
  })
}

async function json(response) {
  return JSON.parse(response.body)
}

before(async () => {
  if (mock.listening) return
  await new Promise(resolve => mock.once('listening', resolve))
})

after(async () => {
  await new Promise(resolve => mock.close(resolve))
})

describe('KjbClient transport', () => {
  it('unwraps the envelope and reads the meta dictionaries', async () => {
    const meta = await clientFor().meta()
    assert.ok(Array.isArray(meta.statuses))
    assert.equal(meta.statuses.find(row => row.value === 13).label, '已完成')
  })

  it('lists, creates, updates and deletes a work item', async () => {
    const client = clientFor()
    const page = await client.listWorkItems({ pageNum: 1, pageSize: 5 })
    assert.ok(Array.isArray(page.list))
    assert.equal(page.list.length, 5)

    const created = await client.createWorkItem({
      itemType: 10,
      title: '客户手机号变更未同步',
      description: 'CRM 侧的号码变更没有推到客服系统',
      priority: 2,
      dueDate: '2026-12-15',
      labels: 'CRM,联调',
    })
    assert.ok(created.id)
    assert.match(created.code, /^REQ-/)

    const updated = await client.updateWorkItem(created.id, { status: 13 })
    assert.equal(updated.status, 13)

    const deleted = await client.deleteWorkItem(created.id)
    assert.equal(deleted.deleted, true)

    await assert.rejects(() => client.getWorkItem(created.id), error => {
      assert.ok(error instanceof KjbApiError)
      assert.equal(error.code, 'not_found')
      assert.equal(error.status, 404)
      return true
    })
  })

  it('rejects a body the API considers invalid', async () => {
    await assert.rejects(
      () => clientFor().createWorkItem({ title: '', itemType: 10 }),
      error => error instanceof KjbApiError && error.code === 'bad_request',
    )
  })

  it('maps a read-only key to a forbidden error', async () => {
    await assert.rejects(
      () => clientFor('ro_readonly').createWorkItem({ itemType: 10, title: 'x' }),
      error => error instanceof KjbApiError && error.code === 'forbidden' && error.status === 403,
    )
  })

  it('maps a rejected key to unauthorized', async () => {
    await assert.rejects(
      () => clientFor('disabled_key').listWorkItems(),
      error => error instanceof KjbApiError && error.code === 'unauthorized',
    )
  })

  it('reports a missing key as configuration, without calling the server', async () => {
    let called = false
    const client = new KjbClient({
      baseUrl: BASE,
      apiKey: () => undefined,
      fetchImpl: async () => {
        called = true
        throw new Error('should not be called')
      },
    })
    await assert.rejects(() => client.meta(), error => error.code === 'config')
    assert.equal(called, false)
  })

  it('reports a missing baseUrl as configuration', async () => {
    const client = new KjbClient({ baseUrl: '', apiKey: () => KEY })
    await assert.rejects(() => client.meta(), error => error.code === 'config')
  })

  it('times out instead of hanging', async () => {
    const client = new KjbClient({
      baseUrl: BASE,
      apiKey: () => KEY,
      timeoutMs: 30,
      fetchImpl: (_url, { signal }) => new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(new Error('aborted')))
      }),
    })
    await assert.rejects(() => client.meta(), error => error.code === 'timeout')
  })

  it('never echoes the API key in an error message', async () => {
    const client = new KjbClient({
      baseUrl: BASE,
      apiKey: () => KEY,
      fetchImpl: async () => {
        throw new Error(`connect failed with header X-API-Key: ${KEY}`)
      },
    })
    await assert.rejects(() => client.meta(), error => {
      assert.ok(!error.message.includes(KEY), 'the key must be redacted')
      assert.match(error.message, /\*\*\*/)
      return true
    })
  })

  it('joins a base URL that carries a path prefix', () => {
    assert.equal(joinUrl('https://example.com/kjb/', '/api/open/v1/meta'), 'https://example.com/kjb/api/open/v1/meta')
    assert.equal(redact('key=abc12345', ['abc12345']), 'key=***')
  })
})

describe('browser bridge', () => {
  it('refuses a request without the bridge token', async () => {
    const response = await call(bridgeFor(), { token: 'wrong' })
    assert.equal(response.status, 403)
  })

  it('reports configuration status', async () => {
    const payload = await json(await call(bridgeFor()))
    assert.equal(payload.ok, true)
    assert.equal(payload.data.configured, true)
    assert.equal(payload.data.baseUrl, BASE)
  })

  it('lists work items and documents with normalized summaries', async () => {
    const bridge = bridgeFor()
    const items = await json(await call(bridge, { path: '/items/work-item', query: { pageSize: '3' } }))
    assert.equal(items.ok, true)
    assert.equal(items.data.items.length, 3)
    assert.match(items.data.items[0].ref, /^kjb:work-item\//)

    const docs = await json(await call(bridge, { path: '/items/document', query: { pageSize: '2' } }))
    assert.equal(docs.ok, true)
    assert.equal(docs.data.kind, 'document')
    assert.match(docs.data.items[0].ref, /^kjb:doc\//)
  })

  it('reads one document with its body', async () => {
    const bridge = bridgeFor()
    const payload = await json(await call(bridge, { path: '/items/document/102' }))
    assert.equal(payload.ok, true)
    assert.match(payload.data.item.content, /信用评分体系设计/)
  })

  it('creates and updates a document, recording a change note', async () => {
    const bridge = bridgeFor()
    const created = await json(await call(bridge, {
      method: 'POST',
      path: '/items/document',
      body: { title: '桥接层测试文档', categoryId: 2, content: '# 草稿' },
    }))
    assert.equal(created.ok, true)
    const id = created.data.item.id

    const updated = await json(await call(bridge, {
      method: 'PUT',
      path: `/items/document/${id}`,
      body: { content: '# 正式', changeNote: '补充背景' },
    }))
    assert.equal(updated.ok, true)
    assert.equal(updated.data.item.content, '# 正式')
    assert.equal(updated.data.item.changeNote, '补充背景')
  })

  it('resolves a kjb ref to a record', async () => {
    const bridge = bridgeFor()
    const payload = await json(await call(bridge, { path: '/resolve', query: { ref: 'kjb:work-item/166' } }))
    assert.equal(payload.ok, true)
    assert.equal(payload.data.item.code, 'REQ-166')
  })

  it('rejects a malformed ref', async () => {
    const bridge = bridgeFor()
    const response = await call(bridge, { path: '/resolve', query: { ref: 'nonsense' } })
    assert.equal(response.status, 400)
    const payload = await json(response)
    assert.equal(payload.ok, false)
    assert.equal(payload.error.code, 'bad_request')
  })

  it('searches both collections', async () => {
    const bridge = bridgeFor()
    const payload = await json(await call(bridge, { method: 'POST', path: '/search', body: { query: '集团' } }))
    assert.equal(payload.ok, true)
    assert.ok(payload.data.workItems.length > 0)
    assert.ok(payload.data.documents.length > 0)
  })

  it('reads settings without ever returning the key', async () => {
    const payload = await json(await call(bridgeFor(), { path: '/settings' }))
    assert.equal(payload.ok, true)
    const text = JSON.stringify(payload)
    assert.ok(!text.includes('sk-'), 'no key material may cross the bridge')
    assert.equal(payload.data.settings.apiKeyEnv, 'KJB_API_KEY')
  })

  it('saves non-secret settings and the key through separate paths', async () => {
    const saved = []
    const keys = []
    let cleared = 0
    const bridge = bridgeFor(clientFor(), {
      writeSettings: values => saved.push(values),
      saveKey: async value => keys.push(value),
      clearKey: async () => { cleared += 1 },
    })
    const response = await call(bridge, {
      method: 'PUT',
      path: '/settings',
      body: { baseUrl: 'https://kjb.example.com', timeoutMs: 9000, apiKey: 'sk-secret-value', clearApiKey: true },
    })
    assert.equal(response.status, 200)
    assert.deepEqual(saved, [{ baseUrl: 'https://kjb.example.com', timeoutMs: 9000 }])
    assert.deepEqual(keys, ['sk-secret-value'])
    assert.equal(cleared, 1)
    assert.ok(!response.body.includes('sk-secret-value'), 'the save reply must not echo the key')
  })

  it('refuses an invalid settings patch', async () => {
    const response = await call(bridgeFor(), { method: 'PUT', path: '/settings', body: { baseUrl: 'ftp://x' } })
    assert.equal(response.status, 400)
    assert.equal((await json(response)).error.code, 'bad_request')
  })

  it('surfaces an API failure as a non-2xx bridge response', async () => {
    const response = await call(bridgeFor(), { path: '/items/work-item/does-not-exist' })
    assert.equal(response.status, 404)
    const payload = JSON.parse(response.body)
    assert.equal(payload.ok, false)
    assert.equal(payload.error.code, 'not_found')
  })
})
