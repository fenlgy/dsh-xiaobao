/** Framework-free browser-half core: transport, mention grammar, formatting. */
import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, it } from 'node:test'

const core = await import('../src/client/core.js')

const originalFetch = globalThis.fetch

beforeEach(() => {
  core.resetBridgeBase()
  globalThis.__KJB_PLUGIN__ = { token: 'page-token', path: '/kjb', origin: 'http://127.0.0.1:63822' }
  globalThis.__DSH_TRANSPORT__ = { streamBaseUrl: 'http://127.0.0.1:9/' }
  delete globalThis.document
})

afterEach(() => {
  globalThis.fetch = originalFetch
  delete globalThis.__KJB_PLUGIN__
  delete globalThis.__DSH_TRANSPORT__
  delete globalThis.window
  core.clearBridgeInvoker()
  core.resetBridgeBase()
})

describe('mentions', () => {
  it('formats a requirement and a document mention', () => {
    assert.equal(core.mentionFor('work-item', 322, 'BOSS 端支持集团架构'), '@[BOSS 端支持集团架构](kjb:work-item/322)')
    assert.equal(core.mentionFor('document', 45, '集团架构'), '@[集团架构](kjb:doc/45)')
  })

  it('sanitises a label that would break the grammar', () => {
    assert.equal(core.mentionFor('document', 1, 'a[b]\nc'), '@[a b c](kjb:doc/1)')
    assert.equal(core.mentionFor('document', 1, ''), '@[KJB](kjb:doc/1)')
  })

  it('parses a mention back into kind and id', () => {
    assert.deepEqual(core.parseMention('kjb:work-item/322'), { kind: 'work-item', id: '322' })
    assert.deepEqual(core.parseMention('kjb:doc/45'), { kind: 'document', id: '45' })
    assert.equal(core.parseMention('@[x](kjb:doc/1)'), undefined)
  })
})

describe('formatting', () => {
  it('tones statuses for badges', () => {
    assert.equal(core.statusTone('已完成'), 'success')
    assert.equal(core.statusTone('开发中'), 'active')
    assert.equal(core.statusTone('已关闭'), 'muted')
    assert.equal(core.statusTone('待规划'), 'default')
  })

  it('renders a short relative age', () => {
    const now = Date.now()
    assert.equal(core.relativeTime(new Date(now - 30_000).toISOString()), '刚刚')
    assert.equal(core.relativeTime(new Date(now - 2 * 3_600_000).toISOString()), '2 小时前')
    assert.equal(core.relativeTime('2023-01-02T03:04:05.000Z'), '2023-01-02')
    assert.equal(core.relativeTime(''), '')
  })
})

describe('bridge transport', () => {
  it('prefers the injected host origin', () => {
    assert.equal(core.bridgeBases()[0], 'http://127.0.0.1:63822/kjb')
  })

  it('sends the page token and unwraps the envelope', async () => {
    let seen
    globalThis.fetch = async (url, init) => {
      seen = { url: String(url), init }
      return { ok: true, status: 200, async json() { return { ok: true, data: { configured: true } } } }
    }
    const data = await core.api('/settings')
    assert.deepEqual(data, { configured: true })
    assert.match(seen.url, /^http:\/\/127\.0\.0\.1:63822\/kjb\/settings$/)
    assert.equal(seen.init.headers['x-kjb-plugin-token'], 'page-token')
  })

  it('falls back to HTTP when the Host has no RPC channel yet', async () => {
    globalThis.window = { location: { protocol: 'http:' } }
    let fetched = false
    globalThis.fetch = async () => {
      fetched = true
      return { ok: true, status: 200, async json() { return { ok: true, data: { configured: true } } } }
    }
    core.setBridgeInvoker(async () => { throw new core.BridgeError('HTTP 405', 0, 'rpc_unavailable') })
    assert.deepEqual(await core.api('/settings'), { configured: true })
    assert.equal(fetched, true)
  })

  it('reports a stale Host when a Desktop shell cannot fall back to HTTP', async () => {
    globalThis.window = { location: { protocol: 'dsh-app:' } }
    globalThis.fetch = async () => { throw new TypeError('Failed to fetch') }
    core.setBridgeInvoker(async () => { throw new core.BridgeError('HTTP 405', 0, 'rpc_unavailable') })
    await assert.rejects(() => core.api('/settings'), error => error.code === 'stale_host')
  })

  it('falls through to the next candidate after a network failure', async () => {
    const attempts = []
    globalThis.fetch = async url => {
      attempts.push(String(url))
      if (attempts.length === 1) throw new TypeError('Failed to fetch')
      return { ok: true, status: 200, async json() { return { ok: true, data: { ok: true } } } }
    }
    await core.api('/status')
    assert.equal(attempts.length, 2)
    assert.match(attempts[1], /^http:\/\/127\.0\.0\.1:9\/kjb\/status$/)
  })

  it('stops on an HTTP failure and keeps the server message', async () => {
    let attempts = 0
    globalThis.fetch = async () => {
      attempts += 1
      return {
        ok: false,
        status: 403,
        async json() { return { ok: false, error: { code: 'forbidden', message: '该 API Key 没有文档读权限' } } },
      }
    }
    await assert.rejects(() => core.api('/items/document'), error => {
      assert.equal(error.code, 'forbidden')
      assert.equal(error.status, 403)
      assert.match(error.message, /文档读/)
      return true
    })
    assert.equal(attempts, 1, 'an HTTP answer must not be retried on another root')
  })

  it('reports every attempted URL when nothing answers', async () => {
    globalThis.fetch = async () => { throw new TypeError('Failed to fetch') }
    await assert.rejects(() => core.api('/status'), error => {
      assert.equal(error.code, 'network')
      assert.match(error.message, /无法连接插件服务/)
      assert.match(error.message, /token 已注入/)
      assert.match(error.message, /http:\/\/127\.0\.0\.1:63822\/kjb\/status/)
      return true
    })
  })

  it('maps failures to human wording', () => {
    const t = key => key
    assert.equal(core.describeFailure(new core.BridgeError('x', 403, 'bad_token'), t), 'errorStalePage')
    assert.equal(core.describeFailure(new core.BridgeError('权限不足', 403, 'forbidden'), t), '权限不足')
    assert.equal(core.describeFailure(new core.BridgeError('x', 409, 'config'), t), 'errorNotConfigured')
  })
})
