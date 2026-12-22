/**
 * Minimal, dependency-free client for the KJB project-collaboration API
 * (open API v1). Everything secret stays out of this module: the caller hands
 * in a key for the current process only, and every error message is passed
 * through {@link redact} before it can reach a log or a model.
 *
 * The API contract this file follows is documented in `docs/API.md`. Response
 * *envelopes* are fixed (`{ code, data }` with a real HTTP status), while the
 * shape *inside* `data` is not fully specified yet; `lib/normalize.js` owns that
 * tolerance so this transport layer stays boring.
 */

/** Error raised for every failure the transport can distinguish. */
export class KjbApiError extends Error {
  /**
   * @param {string} message - human readable, already redacted by the caller.
   * @param {object} [meta]
   * @param {number} [meta.status] - HTTP status, or the body's `code`, or 0.
   * @param {string} [meta.code] - machine code: `config`, `network`, `timeout`,
   *   `http`, `parse`, or `unauthorized`/`forbidden`/`not_found`/`bad_request`.
   * @param {unknown} [meta.details] - bounded, already-redacted server detail.
   */
  constructor(message, { status = 0, code = 'http', details } = {}) {
    super(message)
    this.name = 'KjbApiError'
    this.status = status
    this.code = code
    this.details = details
  }
}

/** Map an HTTP status to the stable code our tools and bridge expose. */
export function codeForStatus(status) {
  switch (status) {
    case 400: return 'bad_request'
    case 401: return 'unauthorized'
    case 403: return 'forbidden'
    case 404: return 'not_found'
    case 500: return 'server_error'
    default: return 'http'
  }
}

/**
 * Replace every occurrence of a secret with `***`. Error bodies and stack
 * traces from a proxy or a misconfigured gateway can echo request headers, so
 * every string that leaves this module passes through here first.
 * @param {string} text
 * @param {readonly string[]} secrets
 * @returns {string}
 */
export function redact(text, secrets = []) {
  let out = String(text)
  for (const secret of secrets) {
    if (typeof secret === 'string' && secret.length >= 4) out = out.split(secret).join('***')
  }
  return out
}

/** Strip a trailing slash so `baseUrl + path` never doubles it. */
function trimBase(baseUrl) {
  return String(baseUrl ?? '').trim().replace(/\/+$/, '')
}

/**
 * Join a path onto a base URL, preserving any path prefix the base carries
 * (deployments behind a reverse proxy often live under `/kjb`).
 * @param {string} baseUrl
 * @param {string} path - must start with `/`.
 */
export function joinUrl(baseUrl, path) {
  return `${trimBase(baseUrl)}${path}`
}

/**
 * The API client. One instance per resolved configuration is enough; it keeps
 * no connection state beyond an optional `fetch` implementation.
 */
export class KjbClient {
  /**
   * @param {object} options
   * @param {string} options.baseUrl - e.g. `https://kjb.example.com`.
   * @param {() => string | undefined | Promise<string | undefined>} options.apiKey
   *   Resolve the key per request so a rotated credential applies immediately.
   * @param {number} [options.timeoutMs]
   * @param {typeof fetch} [options.fetchImpl]
   */
  constructor({ baseUrl, apiKey, timeoutMs = 15000, fetchImpl = globalThis.fetch }) {
    this.baseUrl = trimBase(baseUrl)
    this.apiKey = apiKey
    this.timeoutMs = timeoutMs
    this.fetchImpl = fetchImpl
  }

  /** True when the plugin has everything it needs to talk to a server. */
  get configured() {
    return this.baseUrl !== ''
  }

  /**
   * Perform one API call and unwrap the `{ code, data }` envelope.
   * @param {string} path - API path beginning with `/api/open/v1/`.
   * @param {object} [options]
   * @param {'GET'|'POST'|'PUT'|'DELETE'} [options.method]
   * @param {Record<string, string | number | boolean | undefined | null>} [options.query]
   * @param {unknown} [options.body]
   * @param {AbortSignal} [options.signal]
   * @returns {Promise<unknown>} the envelope's `data`.
   */
  async request(path, { method = 'GET', query, body, signal } = {}) {
    if (!this.configured) {
      throw new KjbApiError(
        'KJB is not configured yet: set the plugin config `baseUrl` to your KJB server.',
        { code: 'config' },
      )
    }
    const key = await this.apiKey?.()
    if (!key) {
      throw new KjbApiError(
        'No KJB API key found. Set the credential reference named by `apiKeyEnv` (default KJB_API_KEY).',
        { code: 'config' },
      )
    }
    const url = new URL(joinUrl(this.baseUrl, path))
    for (const [name, value] of Object.entries(query ?? {})) {
      if (value === undefined || value === null || value === '') continue
      url.searchParams.set(name, String(value))
    }

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(new Error('kjb timeout')), this.timeoutMs)
    const onAbort = () => controller.abort(signal?.reason)
    signal?.addEventListener('abort', onAbort, { once: true })

    let response
    try {
      response = await this.fetchImpl(url, {
        method,
        headers: {
          'X-API-Key': key,
          Accept: 'application/json',
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
      })
    } catch (error) {
      if (signal?.aborted) throw error
      const timedOut = controller.signal.aborted
      throw new KjbApiError(
        redact(
          timedOut
            ? `KJB request timed out after ${this.timeoutMs} ms: ${method} ${path}`
            : `KJB request failed: ${method} ${path}: ${error?.message ?? error}`,
          [key],
        ),
        { code: timedOut ? 'timeout' : 'network', details: redact(String(error?.message ?? ''), [key]) },
      )
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    }

    const text = await response.text()
    const parsed = parseJson(text)
    if (!response.ok) {
      const serverCode = Number(parsed?.code)
      throw new KjbApiError(
        redact(
          `KJB ${method} ${path} failed with HTTP ${response.status}: ${
            parsed?.message ?? parsed?.error ?? (text.slice(0, 400) || response.statusText)
          }`,
          [key],
        ),
        {
          status: response.status,
          code: codeForStatus(Number.isFinite(serverCode) && serverCode >= 400 ? serverCode : response.status),
          details: redact(text.slice(0, 400), [key]),
        },
      )
    }
    if (parsed === undefined) {
      throw new KjbApiError(`KJB ${method} ${path} returned a non-JSON body.`, {
        status: response.status,
        code: 'parse',
      })
    }
    const envelopeCode = parsed?.code
    if (envelopeCode !== undefined && Number(envelopeCode) !== 200) {
      throw new KjbApiError(
        redact(`KJB ${method} ${path} returned code ${envelopeCode}: ${parsed?.message ?? ''}`, [key]),
        { status: Number(envelopeCode) || 0, code: codeForStatus(Number(envelopeCode)), details: redact(text.slice(0, 400), [key]) },
      )
    }
    return parsed?.data ?? parsed
  }

  // ---- dictionaries -------------------------------------------------------

  /** Types, statuses and priorities. Document categories live on their own endpoint. */
  meta(options = {}) {
    return this.request('/api/open/v1/meta', options)
  }

  /** Document category list; needed before creating a document. */
  listDocCategories(options = {}) {
    return this.request('/api/open/v1/doc-categories', options)
  }

  // ---- work items ---------------------------------------------------------

  /**
   * @param {object} [params] - list-page filters (`pageNum`, `pageSize`, `keyword`,
   *   `itemType`, `status`, `priority`, `categoryId`, `iterationId`).
   */
  listWorkItems(params = {}, options = {}) {
    return this.request('/api/open/v1/work-items', { ...options, query: params })
  }

  getWorkItem(id, options = {}) {
    return this.request(`/api/open/v1/work-items/${encodeURIComponent(String(id))}`, options)
  }

  createWorkItem(payload, options = {}) {
    return this.request('/api/open/v1/work-items', { ...options, method: 'POST', body: payload })
  }

  updateWorkItem(id, payload, options = {}) {
    return this.request(`/api/open/v1/work-items/${encodeURIComponent(String(id))}`, {
      ...options,
      method: 'PUT',
      body: payload,
    })
  }

  deleteWorkItem(id, options = {}) {
    return this.request(`/api/open/v1/work-items/${encodeURIComponent(String(id))}`, {
      ...options,
      method: 'DELETE',
    })
  }

  // ---- documents ----------------------------------------------------------

  listDocuments(params = {}, options = {}) {
    return this.request('/api/open/v1/doc-documents', { ...options, query: params })
  }

  getDocument(id, options = {}) {
    return this.request(`/api/open/v1/doc-documents/${encodeURIComponent(String(id))}`, options)
  }

  createDocument(payload, options = {}) {
    return this.request('/api/open/v1/doc-documents', { ...options, method: 'POST', body: payload })
  }

  updateDocument(id, payload, options = {}) {
    return this.request(`/api/open/v1/doc-documents/${encodeURIComponent(String(id))}`, {
      ...options,
      method: 'PUT',
      body: payload,
    })
  }

  deleteDocument(id, options = {}) {
    return this.request(`/api/open/v1/doc-documents/${encodeURIComponent(String(id))}`, {
      ...options,
      method: 'DELETE',
    })
  }
}

/** Parse JSON without throwing; `undefined` means "not JSON". */
export function parseJson(text) {
  if (typeof text !== 'string' || text.trim() === '') return undefined
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}
