/**
 * The browser-facing bridge of the plugin.
 *
 * The Web client cannot call the KJB API directly: the API key must never reach
 * a browser, and the KJB server is usually not CORS-enabled for this origin. So
 * the Host owns the only HTTP client and exposes a narrow, same-origin JSON
 * surface under `/kjb` that the plugin's own page and `@` menu call.
 *
 * The handler is transport-neutral: it takes a plain request description and
 * returns a plain response description, which keeps it unit-testable without a
 * DSH web server. `index.js` adapts real sockets to it.
 */
import { KjbApiError } from './api.js'
import { documentPayload, workItemPayload } from './operations.js'
import { sanitizeSettingsPatch } from './settings.js'

/** Public prefix of the bridge. */
export const BRIDGE_PREFIX = '/kjb'

/** Header the client must present; its value is injected into the page only. */
export const TOKEN_HEADER = 'x-kjb-plugin-token'

const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }

/** Build a JSON response description. */
export function jsonResponse(status, payload, extraHeaders = {}) {
  return { status, headers: { ...JSON_HEADERS, ...extraHeaders }, body: JSON.stringify(payload) }
}

function ok(data) {
  return jsonResponse(200, { ok: true, data })
}

function fail(status, code, message) {
  return jsonResponse(status, { ok: false, error: { code, message } })
}

/** Turn any thrown value into a bounded, key-free API response. */
export function fromError(error) {
  if (error instanceof KjbApiError) {
    const status = error.code === 'config' ? 409
      : error.code === 'timeout' ? 504
        : error.code === 'network' ? 502
          : error.code === 'bad_request' && error.status === 400 ? 400
            : (error.status >= 400 ? error.status : 502)
    return fail(status, error.code, error.message)
  }
  return fail(500, 'internal', error instanceof Error ? error.message : String(error))
}

/**
 * Build the bridge.
 * @param {object} options
 * @param {ReturnType<import('./operations.js').createOperations>} options.ops
 * @param {string} options.token - per-process random token.
 * @param {() => Promise<object>} options.status - configuration/credential state.
 * @param {() => object} options.readSettings - non-secret effective settings.
 * @param {(values: object) => void} options.writeSettings - persist non-secret settings.
 * @param {(value: string) => Promise<void>} options.saveKey - store the API key out of configuration.
 * @param {() => Promise<void>} options.clearKey - remove the stored key.
 */
export function createBridge({ ops, token, status, readSettings, writeSettings, saveKey, clearKey }) {
  async function settingsView() {
    return {
      settings: readSettings(),
      status: await status(),
    }
  }

  async function route({ method, pathname, searchParams, headers, body }) {
    if (headers[TOKEN_HEADER] !== token) return fail(403, 'bad_token', 'missing or invalid bridge token')

    const segments = pathname.split('/').filter(Boolean)
    const head = segments[0]

    if (head === undefined || head === 'status') return ok(await status())
    if (head === 'health') return ok({ ok: true })

    if (head === 'settings') {
      if (method === 'GET') return ok(await settingsView())
      if (method === 'PUT' || method === 'POST') {
        const { values, error } = sanitizeSettingsPatch(body)
        if (error !== undefined) return fail(400, 'bad_request', error)
        if (Object.keys(values).length > 0) writeSettings(values)
        if (typeof body?.apiKey === 'string' && body.apiKey.trim() !== '') {
          try {
            await saveKey(body.apiKey.trim())
          } catch (failure) {
            return fail(409, 'config', `无法保存 API Key：${failure instanceof Error ? failure.message : String(failure)}`)
          }
        }
        if (body?.clearApiKey === true) {
          try {
            await clearKey()
          } catch (failure) {
            return fail(409, 'config', `无法清除 API Key：${failure instanceof Error ? failure.message : String(failure)}`)
          }
        }
        return ok(await settingsView())
      }
      return fail(405, 'method_not_allowed', '只支持 GET / PUT')
    }

    if (head === 'test' && method === 'GET') return ok(await ops.test())
    if (head === 'meta' && method === 'GET') return ok(await ops.meta())

    if (head === 'search') {
      const query = method === 'POST'
        ? String(body?.query ?? body?.q ?? '')
        : String(searchParams.get('q') ?? '')
      return ok(await ops.search(query, Number(searchParams.get('limit') ?? body?.limit ?? 8)))
    }

    if (head === 'resolve' && method === 'GET') {
      return ok(await ops.resolve(String(searchParams.get('ref') ?? '')))
    }

    if (head !== 'items') return fail(404, 'not_found', `no route for ${method} /kjb/${segments.join('/')}`)

    const kind = normalizeKind(segments[1])
    if (kind === undefined) return fail(400, 'bad_request', 'kind must be work-item or document')
    const id = segments[2] === undefined ? undefined : decodeURIComponent(segments[2])

    if (id === undefined) {
      if (method === 'GET') {
        const params = {
          keyword: searchParams.get('keyword') ?? undefined,
          pageNum: searchParams.get('pageNum') ?? 1,
          pageSize: searchParams.get('pageSize') ?? 20,
          itemType: searchParams.get('itemType') ?? undefined,
          status: searchParams.get('status') ?? undefined,
          priority: searchParams.get('priority') ?? undefined,
          owner: searchParams.get('owner') ?? undefined,
          categoryId: searchParams.get('categoryId') ?? undefined,
        }
        return ok(await ops.list(kind, params))
      }
      if (method === 'POST') {
        const payload = kind === 'document' ? documentPayload(body) : workItemPayload(body)
        return ok(await ops.create(kind, payload))
      }
      return fail(405, 'method_not_allowed', `${method} is not supported on this path`)
    }

    if (method === 'GET') return ok(await ops.get(kind, id))
    if (method === 'PUT') {
      const payload = kind === 'document' ? documentPayload(body) : workItemPayload(body)
      return ok(await ops.update(kind, id, payload))
    }
    if (method === 'DELETE') return ok(await ops.remove(kind, id))
    return fail(405, 'method_not_allowed', `${method} is not supported on this path`)
  }

  /** Route one request, mapping every failure to a JSON error response. */
  async function handle(request) {
    try {
      return await route(request)
    } catch (error) {
      return fromError(error)
    }
  }

  return { handle, settingsView }
}

function normalizeKind(segment) {
  if (segment === 'work-item' || segment === 'work-items') return 'work-item'
  if (segment === 'document' || segment === 'documents' || segment === 'doc') return 'document'
  return undefined
}
