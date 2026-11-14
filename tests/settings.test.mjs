/** Settings layering, validation and on-disk permissions. */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, before, describe, it } from 'node:test'

const {
  dshHome,
  effectiveSettings,
  normalizeBaseUrl,
  readSettings,
  sanitizeSettingsPatch,
  settingsFile,
  writeSettings,
} = await import('../lib/settings.js')

const originalHome = process.env.DSH_HOME
let temp

before(() => {
  temp = fs.mkdtempSync(path.join(os.tmpdir(), 'kjb-settings-'))
  process.env.DSH_HOME = temp
})

after(() => {
  if (originalHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = originalHome
  fs.rmSync(temp, { recursive: true, force: true })
})

describe('base URL normalization', () => {
  it('keeps a path prefix and drops trailing slashes', () => {
    assert.equal(normalizeBaseUrl('https://example.com/kjb/'), 'https://example.com/kjb')
    assert.equal(normalizeBaseUrl('http://127.0.0.1:8787/'), 'http://127.0.0.1:8787')
    assert.equal(normalizeBaseUrl(''), '')
  })

  it('refuses non-http(s) input', () => {
    assert.equal(normalizeBaseUrl('ftp://example.com'), undefined)
    assert.equal(normalizeBaseUrl('not a url'), undefined)
  })
})

describe('settings document', () => {
  it('reads as empty before the first write', () => {
    assert.deepEqual(readSettings(), {})
  })

  it('writes owner-only JSON and merges patches', () => {
    writeSettings({ baseUrl: 'https://kjb.example.com' })
    writeSettings({ timeoutMs: 9000 })
    const stored = readSettings()
    assert.equal(stored.baseUrl, 'https://kjb.example.com')
    assert.equal(stored.timeoutMs, 9000)
    const mode = fs.statSync(settingsFile()).mode & 0o777
    if (process.platform !== 'win32') assert.equal(mode, 0o600)
  })

  it('never writes a secret into the file', () => {
    const text = fs.readFileSync(settingsFile(), 'utf8')
    assert.ok(!/apiKey\s*:/.test(text))
    assert.ok(!text.includes('KJB_API_KEY='))
  })
})

describe('effective settings layering', () => {
  it('prefers the stored settings over the plugin row', () => {
    const effective = effectiveSettings({ baseUrl: 'https://row.example', apiKeyEnv: 'ROW_KEY', timeoutMs: 5000 })
    assert.equal(effective.baseUrl, 'https://kjb.example.com')
    assert.equal(effective.apiKeyEnv, 'ROW_KEY')
    assert.equal(effective.timeoutMs, 9000)
  })

  it('falls back to the row, then the environment, then defaults', () => {
    fs.rmSync(settingsFile())
    const fromRow = effectiveSettings({ baseUrl: 'https://row.example/' })
    assert.equal(fromRow.baseUrl, 'https://row.example')

    process.env.KJB_BASE_URL = 'https://env.example'
    try {
      assert.equal(effectiveSettings({}).baseUrl, 'https://env.example')
    } finally {
      delete process.env.KJB_BASE_URL
    }

    const defaults = effectiveSettings({})
    assert.equal(defaults.baseUrl, '')
    assert.equal(defaults.apiKeyEnv, 'KJB_API_KEY')
    assert.equal(defaults.timeoutMs, 15000)
  })

  it('clamps an out-of-range timeout', () => {
    assert.equal(effectiveSettings({ timeoutMs: 1 }).timeoutMs, 1000)
    assert.equal(effectiveSettings({ timeoutMs: 10 ** 9 }).timeoutMs, 120000)
  })

  it('resolves the harness home from DSH_HOME', () => {
    assert.equal(dshHome(), temp)
    assert.equal(settingsFile(), path.join(temp, 'kjb', 'config.json'))
  })
})

describe('settings patch validation', () => {
  it('accepts a valid patch', () => {
    assert.deepEqual(
      sanitizeSettingsPatch({ baseUrl: 'https://kjb.example.com/', apiKeyEnv: 'KJB_KEY', timeoutMs: 8000 }),
      { values: { baseUrl: 'https://kjb.example.com', apiKeyEnv: 'KJB_KEY', timeoutMs: 8000 } },
    )
  })

  it('rejects bad shapes with a readable reason', () => {
    assert.match(sanitizeSettingsPatch(null).error, /JSON 对象/)
    assert.match(sanitizeSettingsPatch({ baseUrl: 'ftp://x' }).error, /http/)
    assert.match(sanitizeSettingsPatch({ apiKeyEnv: 'bad name' }).error, /apiKeyEnv/)
    assert.match(sanitizeSettingsPatch({ timeoutMs: 10 }).error, /timeoutMs/)
  })
})
