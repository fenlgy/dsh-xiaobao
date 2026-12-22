/**
 * Framework-free core of the browser half: the bridge transport, mention
 * grammar and small formatting helpers. Kept React-free so it can be unit
 * tested in Node and imported by both the page and the input-trigger source.
 */

/** Locale namespace; also the slot `locale` option. */
export const NS = 'kjb'
/** Sidebar entry id and the `main` slot key. */
export const PANEL_ID = 'kjb'
/** Host bridge prefix. */
export const BRIDGE = '/kjb'
/** Header carrying the injected bridge token. */
export const TOKEN_HEADER = 'x-kjb-plugin-token'
/** Default page size for both lists. */
export const PAGE_SIZE = 20

export class BridgeError extends Error {
  constructor(message, status, code) {
    super(message)
    this.name = 'BridgeError'
    this.status = status
    this.code = code
  }
}

/** The bridge token injected into this page, if the host rendered it. */
export function bridgeToken() {
  const injected = globalThis.__KJB_PLUGIN__
  return injected && typeof injected.token === 'string' ? injected.token : undefined
}

/**
 * Candidate bridge roots, most likely first.
 *
 * The plugin page can run on a shell-owned origin that is not the Host HTTP
 * origin (the desktop shell loads `dsh-app://app` and supplies the Host origin
 * through its transport), so a relative URL is not guaranteed to reach it.
 * @returns {string[]} absolute bridge roots such as `http://127.0.0.1:63822/kjb`.
 */
export function bridgeBases() {
  const bases = []
  const push = value => {
    try {
      if (typeof value !== 'string' || value === '') return
      const url = new URL(value)
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return
      const href = `${url.origin}${BRIDGE}`
      if (!bases.includes(href)) bases.push(href)
    } catch {
      /* ignore a malformed candidate */
    }
  }
  if (typeof document !== 'undefined' && typeof document.baseURI === 'string') {
    try {
      push(new URL(BRIDGE, document.baseURI).href)
    } catch {
      /* a document without a usable base falls through */
    }
  }
  const injected = globalThis.__KJB_PLUGIN__
  if (injected && typeof injected.origin === 'string') push(`${injected.origin}${injected.path ?? BRIDGE}`)
  const transport = globalThis.__DSH_TRANSPORT__
  if (transport && typeof transport.streamBaseUrl === 'string') push(new URL(BRIDGE, transport.streamBaseUrl).href)
  return bases
}

/** The bridge root that answered last; tried first on the next call. */
let activeBase

/**
 * Authenticated transport set by the client plugin when DSH's connection RPC is
 * available. Desktop pages cannot fetch the Host's HTTP bridge directly: DSH
 * rejects the dsh-app://app Origin before the route runs. The RPC path uses the
 * same authenticated connection transport as the rest of the Harness UI.
 */
let rpcInvoker

/** Install the RPC bridge transport (client plugin lifecycle owns the cleanup). */
export function setBridgeInvoker(invoker) {
  rpcInvoker = invoker
}

/** Remove the RPC bridge transport. */
export function clearBridgeInvoker() {
  rpcInvoker = undefined
}

/**
 * Call one bridge endpoint, trying each candidate root until one answers.
 * A network failure moves to the next candidate; an HTTP failure stops.
 * @param {string} path - path after `/kjb`, e.g. `/items/work-item`.
 * @param {{method?: string, query?: Record<string, unknown>, body?: unknown}} [options]
 */
export async function api(path, options = {}) {
  if (rpcInvoker !== undefined) {
    try {
      return await rpcInvoker(path, options)
    } catch (error) {
      // A Host that predates the /kjb-rpc channel (or a plugin update that has
      // not reloaded the Host yet) answers 404/405. The HTTP bridge is still
      // valid on served pages and older Desktop builds, so fall back to it.
      if (!(error instanceof BridgeError) || error.code !== 'rpc_unavailable') throw error
      try {
        return await apiHttp(path, options)
      } catch (httpError) {
        // On a 0.3 Desktop shell the HTTP bridge is blocked by the Host/Origin
        // fence, so the only fix is a full DSH restart to load the new Host.
        if (isShellPage()) throw new BridgeError('', 0, 'stale_host')
        throw httpError
      }
    }
  }
  return apiHttp(path, options)
}

/** Whether this page runs in the Desktop shell's privileged scheme. */
function isShellPage() {
  if (typeof window === 'undefined') return false
  const protocol = window.location?.protocol ?? ''
  return protocol === 'dsh-app:' || protocol === 'dsh:' || protocol === 'file:'
}

/**
 * Call the Host's HTTP bridge. Kept as the fallback for Hosts without the RPC
 * channel and for served-web pages.
 * @param {string} path
 * @param {{method?: string, query?: Record<string, unknown>, body?: unknown}} [options]
 */
async function apiHttp(path, options = {}) {
  const { method = 'GET', query, body } = options
  const token = bridgeToken()
  const headers = { accept: 'application/json' }
  if (token !== undefined) headers[TOKEN_HEADER] = token
  if (body !== undefined) headers['content-type'] = 'application/json'
  const candidates = activeBase === undefined
    ? bridgeBases()
    : [activeBase, ...bridgeBases().filter(base => base !== activeBase)]
  const tried = []
  let lastError
  for (const base of candidates) {
    const url = new URL(`${base}${path}`)
    for (const [name, value] of Object.entries(query ?? {})) {
      if (value === undefined || value === null || value === '') continue
      url.searchParams.set(name, String(value))
    }
    tried.push(url.href)
    let response
    try {
      response = await fetch(url.href, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        credentials: 'same-origin',
        cache: 'no-store',
      })
    } catch (error) {
      lastError = error
      continue
    }
    let payload
    try {
      payload = await response.json()
    } catch {
      payload = undefined
    }
    if (!response.ok || payload?.ok !== true) {
      const code = payload?.error?.code ?? `http_${response.status}`
      const message = payload?.error?.message ?? `插件服务返回 HTTP ${response.status}（${url.href}）`
      throw new BridgeError(message, response.status, code)
    }
    activeBase = base
    return payload.data
  }
  const page = typeof document !== 'undefined' && typeof document.baseURI === 'string'
    ? document.baseURI
    : '(unknown)'
  const injected = globalThis.__KJB_PLUGIN__
  throw new BridgeError(
    `无法连接插件服务：${lastError instanceof Error ? lastError.message : 'Failed to fetch'}`
    + `｜页面 ${page}｜token ${injected?.token ? '已注入' : '未注入'}｜已尝试 ${tried.join('、')}`,
    0,
    'network',
  )
}

/** Reset the remembered root (used by tests and after a host restart). */
export function resetBridgeBase() {
  activeBase = undefined
}

/** Make a mention label safe for `@[label](…)`. */
export function mentionLabel(label, fallback = 'KJB') {
  const safe = String(label ?? '').replace(/[\]\[\r\n]/g, ' ').replace(/\s+/g, ' ').trim()
  return safe === '' ? fallback : safe.slice(0, 120)
}

/** Canonical mention text for a record. */
export function mentionFor(kind, id, title) {
  const ref = kind === 'document' ? `kjb:doc/${encodeURIComponent(id)}` : `kjb:work-item/${encodeURIComponent(id)}`
  return `@[${mentionLabel(title)}](${ref})`
}

/** Parse a `kjb:` mention into its kind and id. */
export function parseMention(ref) {
  const match = /^kjb:(work-item|doc)\/(.+)$/.exec(String(ref ?? ''))
  if (match === null) return undefined
  return { kind: match[1] === 'doc' ? 'document' : 'work-item', id: match[2] }
}

/** Short relative time for list rows. */
export function relativeTime(value) {
  if (typeof value !== 'string' || value === '') return ''
  const parsed = Date.parse(value)
  if (!Number.isFinite(parsed)) return value
  const delta = Date.now() - parsed
  if (delta < 60_000) return '刚刚'
  if (delta < 3_600_000) return `${Math.floor(delta / 60_000)} 分钟前`
  if (delta < 86_400_000) return `${Math.floor(delta / 3_600_000)} 小时前`
  if (delta < 30 * 86_400_000) return `${Math.floor(delta / 86_400_000)} 天前`
  const date = new Date(parsed)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

/** Tone of a status label, used by badges. */
export function statusTone(label, value) {
  const text = String(label ?? '')
  if (/已完成|已通过|已修复|done|resolved/i.test(text)) return 'success'
  if (/进行中|开发中|测试中|评审中|修复中|in progress|review/i.test(text)) return 'active'
  if (/紧急|urgent/i.test(text)) return 'destructive'
  if (/已关闭|已拒绝|已取消|closed|cancelled|rejected/i.test(text)) return 'muted'
  if (String(value) === '15' || String(value) === '23') return 'success'
  return 'default'
}

/** Human wording for a failed bridge call. */
export function describeFailure(error, t) {
  if (error instanceof BridgeError) {
    if (error.code === 'bad_token' || (error.code === 'forbidden' && /bridge token/.test(error.message))) {
      return t('errorStalePage')
    }
    if (error.code === 'cross_origin') return error.message
    if (error.code === 'stale_host') return t('errorStaleHost')
    if (error.code === 'config' || error.status === 409) return t('errorNotConfigured')
    // Permission failures carry KJB's own explanation (the document-read scope message).
    if (error.code === 'unauthorized' || error.code === 'forbidden') return error.message
    if (error.code === 'not_found') return error.message
    if (error.code === 'timeout') return t('errorTimeout')
    if (error.code === 'network') return error.status === 0 ? error.message : t('errorNetwork')
    return error.message
  }
  return error instanceof Error ? error.message : String(error)
}
