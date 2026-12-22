/**
 * Host half of `dsh-xiaobao`.
 *
 * Three jobs, all on the Node side of the harness:
 *
 *   1. One HTTP client for the KJB open API. The API key is resolved from the
 *      credentials seam per request, so it never reaches configuration, the
 *      browser, a log line or the model context.
 *   2. A same-origin JSON bridge under `/kjb` for this plugin's page and `@`
 *      menu. The bridge requires a per-process token that is injected into the
 *      page HTML at render time, and it is the only thing the browser can call.
 *   3. Five model-facing tools (`kjb_search`, `kjb_get`, `kjb_meta`,
 *      `kjb_create`, `kjb_update`) plus a short prompt section that explains
 *      how to treat `kjb:` references.
 *
 * The plugin intentionally declares no `Config` schema and imports no
 * `@deepseek-ai/*` package: configuration is read defensively from the row and
 * from `$DSH_HOME/kjb/config.json`, which keeps the bundle portable across DSH
 * patch releases. See README.md.
 */
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

import { KjbApiError, KjbClient } from './lib/api.js'
import { BRIDGE_PREFIX, TOKEN_HEADER, createBridge } from './lib/bridge.js'
import { createOperations } from './lib/operations.js'
import { effectiveSettings, settingsFile, writeSettings } from './lib/settings.js'
import { createTools } from './lib/tools.js'

/** Plugin version, read from the manifest so one place owns it. */
const VERSION = (() => {
  try {
    return JSON.parse(fs.readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version ?? '0.0.0'
  } catch {
    return '0.0.0'
  }
})()

const MAX_BODY_BYTES = 1024 * 1024
const PROMPT_SECTION_NAME = 'kjb:usage'
const PROMPT_ORDER = 1050

/**
 * Mount the Host half.
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @param {Record<string, unknown>} config - the plugin row's config.
 */
export function apply(ctx, config = {}) {
  const log = ctx.logger?.('kjb')
  const token = randomUUID()
  const rowConfig = config && typeof config === 'object' ? config : {}

  const credentials = () => {
    try {
      return ctx.get('credentials')
    } catch {
      return undefined
    }
  }

  /**
   * Resolve the API key for one request. The credentials seam layers the
   * stored file, the launch environment and both `.env` files; a raw
   * `process.env` read is the fallback when the seam is absent.
   * @param {string} name - credential reference.
   */
  async function resolveKey(name) {
    const service = credentials()
    if (typeof service?.resolve === 'function') {
      try {
        const hit = await service.resolve(name)
        if (hit?.value) return hit.value
      } catch {
        /* fall through to the environment */
      }
    }
    const fromEnv = process.env[name]
    return typeof fromEnv === 'string' && fromEnv !== '' ? fromEnv : undefined
  }

  /** Describe the key without disclosing it. */
  async function describeKey(name) {
    const service = credentials()
    if (typeof service?.describe === 'function') {
      try {
        const info = await service.describe(name)
        return {
          configured: info?.configured === true,
          source: info?.source,
          writable: info?.writable !== false,
          masked: typeof info?.masked === 'string' ? info.masked : undefined,
        }
      } catch {
        /* fall through */
      }
    }
    const fromEnv = process.env[name]
    const configured = typeof fromEnv === 'string' && fromEnv !== ''
    return { configured, source: configured ? 'env' : undefined, writable: false }
  }

  async function saveKey(name, value) {
    const service = credentials()
    if (typeof service?.set !== 'function') {
      throw new Error('当前 profile 没有可写的凭据服务；请改用 $DSH_HOME/.env 或启动环境变量。')
    }
    await service.set(name, value)
  }

  async function clearKey(name) {
    const service = credentials()
    if (typeof service?.unset !== 'function') return
    await service.unset(name)
  }

  function client() {
    const settings = effectiveSettings(rowConfig)
    return new KjbClient({
      baseUrl: settings.baseUrl,
      timeoutMs: settings.timeoutMs,
      apiKey: () => resolveKey(settings.apiKeyEnv),
    })
  }

  async function status() {
    const settings = effectiveSettings(rowConfig)
    const key = await describeKey(settings.apiKeyEnv)
    return {
      configured: settings.baseUrl !== '' && key.configured === true,
      baseUrl: settings.baseUrl,
      apiKeyEnv: settings.apiKeyEnv,
      apiKeyConfigured: key.configured === true,
      apiKeySource: key.source,
      apiKeyMasked: key.masked,
      apiKeyWritable: key.writable !== false,
      timeoutMs: settings.timeoutMs,
      settingsFile: settingsFile(),
      version: VERSION,
    }
  }

  const ops = createOperations({ getClient: client, status })

  // ---- tools --------------------------------------------------------------

  ctx.inject(['tools'], (toolCtx) => {
    toolCtx.effect(() => {
      const definitions = createTools({ ops: () => ops, status })
      const disposers = definitions.map(definition => toolCtx.tools.register(definition))
      log?.info?.(`kjb: registered tools ${definitions.map(definition => definition.name).join(', ')}`)
      return () => {
        for (const dispose of disposers) dispose()
      }
    }, 'kjb: tools')
  })

  // ---- prompt guidance ----------------------------------------------------

  ctx.inject(['systemPrompt'], (promptCtx) => {
    promptCtx.effect(() => promptCtx.systemPrompt.section({
      name: PROMPT_SECTION_NAME,
      order: typeof promptCtx.systemPrompt.getSectionOrder === 'function'
        ? promptCtx.systemPrompt.getSectionOrder('TOOL_BASH') + 1
        : PROMPT_ORDER,
      interpolate: false,
      text: [
        'KJB 需求与文档（插件 dsh-xiaobao）：',
        '- 用户消息里 `@[标题](kjb:work-item/166)`、`@[标题](kjb:doc/45)` 或 `REQ-166` 指向 KJB 记录；',
        '  先调用 kjb_get 读取原文，再引用、总结或修改，不要凭标题猜测内容。',
        '- 没有编号时用 kjb_search 搜索；写需求或文档前用 kjb_meta 确认 itemType / status / priority / categoryId。',
        '- 新建或更新后，在回复里给出记录标题与引用（如 REQ-166、kjb:doc/45），并说明改了什么。',
        '- 只修改用户明确要求修改的记录；替换文档正文时保留原有结构，并用 changeNote 说明变更。',
        '- KJB 未配置时，先告知用户在插件页填写服务地址与 API Key，不要编造记录。',
      ].join('\n'),
    }), 'kjb: prompt section')
  })

  // ---- browser bridge -----------------------------------------------------

  const bridge = createBridge({
    ops,
    token,
    status,
    readSettings: () => effectiveSettings(rowConfig),
    writeSettings: (values) => {
      writeSettings(values)
      ops.invalidate()
    },
    saveKey: (value) => saveKey(effectiveSettings(rowConfig).apiKeyEnv, value),
    clearKey: () => clearKey(effectiveSettings(rowConfig).apiKeyEnv),
  })

  ctx.inject(['webServer'], (webCtx) => {
    webCtx.effect(() => webCtx.on('webserver/index-inject', (table) => {
      table.push({
        kind: 'global',
        name: '__KJB_PLUGIN__',
        value: { token, path: BRIDGE_PREFIX, version: VERSION, origin: serverOrigin(webCtx) },
      })
    }), 'kjb: bridge token injection')

    webCtx.effect(() => webCtx.webServer.register({
      kind: 'prefix',
      path: BRIDGE_PREFIX,
      // DSH 0.2.2-rc.2+ defaults every web route to authenticated. The bridge
      // is called from the plugin page with its own per-process token and has
      // its own origin + token checks, so it must stay reachable anonymously;
      // without this every /kjb request returns 401 before the handler runs.
      auth: 'anonymous',
      handler: async (req, res) => {
        const url = new URL(req.url ?? '/', 'http://127.0.0.1')
        const sub = url.pathname.slice(BRIDGE_PREFIX.length) || '/'
        const method = req.method ?? 'GET'
        const headers = normalizeHeaders(req.headers)
        const origin = headers.origin
        const expected = serverOrigin(webCtx)
        // Preflight never carries the token, so it is answered before the token
        // check with the CORS metadata the browser needs for the real request.
        if (method === 'OPTIONS') {
          res.writeHead(204, corsHeaders(origin))
          res.end()
          return
        }
        if (origin !== undefined && expected !== undefined && !isShellOrigin(origin) && !sameOrigin(origin, expected)) {
          send(res, {
            status: 403,
            headers: { 'content-type': 'application/json', ...corsHeaders(origin) },
            body: JSON.stringify({
              ok: false,
              error: {
                code: 'cross_origin',
                message: `页面来源 ${origin} 与插件监听地址 ${expected} 不一致；请用同一个地址打开 DSH（localhost 与 127.0.0.1 视为同一台机器，桌面端 dsh-app://app 已放行）。`,
              },
            }),
          })
          return
        }
        let body
        if (method === 'POST' || method === 'PUT') {
          try {
            body = JSON.parse(await readBody(req))
          } catch (error) {
            send(res, {
              status: 400,
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ ok: false, error: { code: 'bad_request', message: `请求体必须是 JSON：${String(error?.message ?? error)}` } }),
            })
            return
          }
        }
        // The Desktop window cannot always receive the page token (its boot
        // injections are a snapshot), but `dsh-app://app` is app-owned and its
        // requests already passed the origin gate above. Treat that origin as
        // the page the token names, so the Desktop keeps working across a
        // plugin install that happened after the Host booted.
        if (isShellOrigin(origin) && headers[TOKEN_HEADER] === undefined) {
          headers[TOKEN_HEADER] = token
        }
        // Support probe: what the client-module graph currently advertises for
        // this package. Cheap to answer and the fastest way to tell "the page is
        // stale" from "the bundle was never composed".
        if (sub === '/diag' && method === 'GET') {
          const modules = safeGet(ctx, 'clientModules')
          const graph = typeof modules?.graph === 'function' ? modules.graph() : undefined
          const row = graph?.entries?.find?.(entry => entry.id === 'dsh-xiaobao')
          const inBatch = (graph?.batches ?? []).some(batch => batch.entries?.includes('dsh-xiaobao'))
          const payload = {
            ok: true,
            data: {
              version: VERSION,
              clientPath: typeof modules?.clientPath === 'function' ? modules.clientPath('dsh-xiaobao') ?? null : null,
              graphRev: graph?.rev ?? null,
              inGraph: row !== undefined || inBatch,
              row: row ?? null,
            },
          }
          send(res, {
            status: 200,
            headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...corsHeaders(origin) },
            body: JSON.stringify(payload),
          })
          return
        }
        const response = await bridge.handle({
          method,
          pathname: sub === '/' ? '' : sub.replace(/\/$/, ''),
          searchParams: url.searchParams,
          headers,
          body,
        })
        send(res, { ...response, headers: { ...corsHeaders(origin), ...response.headers } })
      },
    }), 'kjb: bridge route')

    try {
      log?.info?.(`kjb: bridge listening at ${webCtx.webServer.getOrigin()}${BRIDGE_PREFIX}`)
    } catch {
      /* getOrigin throws before the listener has a port; not worth a warning. */
    }
  })

  // ---- authenticated connection RPC bridge -------------------------------
  //
  // DSH's desktop page runs on dsh-app://app. Its raw HTTP fetches are refused
  // by the Host/Origin fence before reaching any route handler (0.3 rejects
  // every non-http(s) Origin even for anonymous routes), so the page must use
  // the same authenticated connection transport as the Harness client. The
  // HTTP route above stays for served-web deployments and diagnostics; this
  // channel is the desktop-safe path.
  ctx.inject(['connection', 'webServer'], (connectionCtx) => {
    connectionCtx.effect(() => connectionCtx.connection.rpc.handle('/kjb-rpc', async (endpoint, payload) => {
      if (endpoint !== 'request') {
        return { ok: false, error: { code: 'not_found', message: `unknown bridge endpoint ${endpoint}`, details: {} } }
      }
      const method = String(payload?.method ?? 'GET').toUpperCase()
      const path = typeof payload?.path === 'string' && payload.path.startsWith('/') ? payload.path : '/'
      const searchParams = new URLSearchParams()
      for (const [name, value] of Object.entries(payload?.query ?? {})) {
        if (value === undefined || value === null || value === '') continue
        searchParams.set(name, String(value))
      }
      const response = await bridge.handle({
        method,
        pathname: path,
        searchParams,
        headers: { [TOKEN_HEADER]: token },
        body: payload?.body,
      })
      let parsed
      try {
        parsed = JSON.parse(response.body)
      } catch {
        parsed = { ok: false, error: { code: 'internal', message: 'invalid bridge response' } }
      }
      return { ok: true, value: { status: response.status, payload: parsed } }
    }), 'kjb: rpc bridge')
  })

  log?.info?.(`kjb: host ready v${VERSION}`)
}

/** Read an optional service without letting a missing one throw. */
function safeGet(ctx, name) {
  try {
    return ctx.get(name)
  } catch {
    return undefined
  }
}

/** Lower-case headers with single string values. */
function normalizeHeaders(raw) {
  const headers = {}
  for (const [name, value] of Object.entries(raw ?? {})) {
    headers[name.toLowerCase()] = Array.isArray(value) ? value[0] : value
  }
  return headers
}

/**
 * Whether a page origin may call the bridge. `localhost`, `127.0.0.1` and
 * `[::1]` name the same machine on the same port, and a page opened with one
 * spelling must not be rejected because the listener reports another.
 * @param {string} origin - the request's Origin header.
 * @param {string} expected - this server's origin.
 */
export function sameOrigin(origin, expected) {
  try {
    const left = new URL(origin)
    const right = new URL(expected)
    if (left.port !== right.port || left.protocol !== right.protocol) return false
    if (left.hostname === right.hostname) return true
    return isLoopbackHost(left.hostname) && isLoopbackHost(right.hostname)
  } catch {
    return false
  }
}

/**
 * The Desktop application window loads the shell over its own privileged
 * scheme (`dsh-app://app`), so that — not `http://127.0.0.1` — is the Origin a
 * page in that window sends. The Desktop host itself accepts only this origin
 * when it forwards application requests. A `file://` page reports `null`.
 * @param {string} origin - the request's Origin header.
 */
export function isShellOrigin(origin) {
  if (origin === 'null') return true
  try {
    const { protocol } = new URL(origin)
    return protocol === 'dsh-app:' || protocol === 'dsh:' || protocol === 'file:'
  } catch {
    return false
  }
}

function isLoopbackHost(hostname) {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]' || hostname === '::1'
}

/**
 * CORS metadata for one page origin. The bridge still requires the page token
 * on every real request, so allowing the browser to read a cross-origin answer
 * grants a foreign page nothing beyond the error it would otherwise not see.
 */
function corsHeaders(origin) {
  if (typeof origin !== 'string' || origin === '') return {}
  return {
    'access-control-allow-origin': origin,
    'access-control-allow-methods': 'GET,POST,PUT,DELETE,OPTIONS',
    'access-control-allow-headers': 'content-type,x-kjb-plugin-token',
    'access-control-max-age': '600',
    vary: 'Origin',
  }
}

/** The origin the page was served from, or `undefined` before the bind. */
function serverOrigin(webCtx) {
  try {
    return webCtx.webServer.getOrigin()
  } catch {
    return undefined
  }
}

/** Read a bounded JSON request body. */
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error('请求体过大'), { status: 413 }))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

/** Write one bridge response. */
function send(res, response) {
  const body = Buffer.from(response.body ?? '', 'utf8')
  res.writeHead(response.status, {
    ...response.headers,
    'content-length': String(body.byteLength),
    'x-content-type-options': 'nosniff',
  })
  res.end(body)
}

export { VERSION }
