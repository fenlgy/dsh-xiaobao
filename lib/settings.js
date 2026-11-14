/**
 * Plugin settings: the non-secret half of configuration.
 *
 * Lives in `$DSH_HOME/kjb/config.json` so the panel can change it without the
 * user editing a Loader patch. The API key is deliberately absent from this
 * file — it is written through the credentials seam (`ctx.credentials.set`),
 * which keeps secrets out of plugin configuration and out of the repository.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/** Resolve the harness home the same way the shipped credentials store does. */
export function dshHome() {
  return process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
}

/** Absolute path of the settings document. */
export function settingsFile() {
  return path.join(dshHome(), 'kjb', 'config.json')
}

const DEFAULTS = { baseUrl: '', apiKeyEnv: 'KJB_API_KEY', timeoutMs: 15000 }
const MIN_TIMEOUT_MS = 1000
const MAX_TIMEOUT_MS = 120000

/** Read the stored settings; a missing or unreadable file reads as `{}`. */
export function readSettings() {
  try {
    const raw = JSON.parse(fs.readFileSync(settingsFile(), 'utf8'))
    return raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  } catch {
    return {}
  }
}

/** Merge a patch into the settings document with owner-only permissions. */
export function writeSettings(patch) {
  const file = settingsFile()
  const dir = path.dirname(file)
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  const next = { ...readSettings(), ...patch }
  const text = `${JSON.stringify(next, null, 2)}\n`
  const temp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(temp, text, { encoding: 'utf8', mode: 0o600 })
  fs.renameSync(temp, file)
  try {
    fs.chmodSync(file, 0o600)
  } catch {
    /* Windows has no POSIX mode; the file stays user-scoped by ACL. */
  }
  return next
}

/** Normalize a base URL: empty, or an absolute http(s) URL without a trailing slash. */
export function normalizeBaseUrl(value) {
  const text = String(value ?? '').trim()
  if (text === '') return ''
  let url
  try {
    url = new URL(text)
  } catch {
    return undefined
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`
}

/**
 * Compose the effective settings from four layers, most specific first:
 * the settings file, the plugin row's config, the launch environment, defaults.
 * @param {Record<string, unknown>} config - the plugin row config.
 */
export function effectiveSettings(config = {}) {
  const stored = readSettings()
  const baseUrl = normalizeBaseUrl(
    pick(stored.baseUrl) ?? pick(config.baseUrl) ?? pick(process.env.KJB_BASE_URL) ?? DEFAULTS.baseUrl,
  )
  const apiKeyEnvRaw = pick(stored.apiKeyEnv) ?? pick(config.apiKeyEnv) ?? DEFAULTS.apiKeyEnv
  const apiKeyEnv = /^[A-Za-z_][A-Za-z0-9_]*$/.test(String(apiKeyEnvRaw)) ? String(apiKeyEnvRaw) : DEFAULTS.apiKeyEnv
  const timeoutRaw = Number(pick(stored.timeoutMs) ?? pick(config.timeoutMs) ?? DEFAULTS.timeoutMs)
  const timeoutMs = Number.isFinite(timeoutRaw)
    ? Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, Math.floor(timeoutRaw)))
    : DEFAULTS.timeoutMs
  return { baseUrl: baseUrl ?? '', apiKeyEnv, timeoutMs }
}

function pick(value) {
  return value === undefined || value === null || value === '' ? undefined : value
}

/**
 * Validate a settings patch coming from the panel.
 * @param {unknown} body
 * @returns {{values: Record<string, unknown>} | {error: string}}
 */
export function sanitizeSettingsPatch(body) {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    return { error: '设置必须是 JSON 对象' }
  }
  const values = {}
  if (body.baseUrl !== undefined) {
    if (typeof body.baseUrl !== 'string') return { error: 'baseUrl 必须是字符串' }
    const normalized = normalizeBaseUrl(body.baseUrl)
    if (normalized === undefined) return { error: 'baseUrl 必须是 http(s) 地址' }
    values.baseUrl = normalized
  }
  if (body.apiKeyEnv !== undefined) {
    if (typeof body.apiKeyEnv !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(body.apiKeyEnv.trim())) {
      return { error: 'apiKeyEnv 必须是环境变量名（字母、数字、下划线）' }
    }
    values.apiKeyEnv = body.apiKeyEnv.trim()
  }
  if (body.timeoutMs !== undefined) {
    const value = Number(body.timeoutMs)
    if (!Number.isFinite(value) || value < MIN_TIMEOUT_MS || value > MAX_TIMEOUT_MS) {
      return { error: `timeoutMs 必须在 ${MIN_TIMEOUT_MS}–${MAX_TIMEOUT_MS} 之间` }
    }
    values.timeoutMs = Math.floor(value)
  }
  return { values }
}
