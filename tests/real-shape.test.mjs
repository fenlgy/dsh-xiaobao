/** Normalization against payloads captured from the real KJB deployment. */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { describe, it } from 'node:test'

import {
  documentSummary,
  enrichWorkItem,
  normalizeMeta,
  normalizeWorkItem,
  workItemSummary,
} from '../lib/normalize.js'

const item = JSON.parse(fs.readFileSync(new URL('./fixtures/real-work-item.json', import.meta.url), 'utf8'))
const metaRaw = JSON.parse(fs.readFileSync(new URL('./fixtures/real-meta.json', import.meta.url), 'utf8'))

describe('real work-item payload', () => {
  it('reads itemNo, assigneeName, labels and parent fields', () => {
    const normalized = normalizeWorkItem(item)
    assert.equal(normalized.id, '322')
    assert.equal(normalized.code, 'REQ-166')
    assert.equal(normalized.owner, 'li')
    assert.equal(normalized.creator, '管理员')
    assert.deepEqual(normalized.labels, ['金额精度', '集团'])
    assert.equal(normalized.parentCode, 'REQ-23')
    assert.equal(normalized.iteration, '202606B')
    assert.equal(normalized.updatedAt, '2026-11-11T06:18:09.000+00:00')
  })

  it('resolves type, status and priority labels from the nested dictionaries', () => {
    const meta = normalizeMeta(metaRaw)
    const normalized = enrichWorkItem(normalizeWorkItem(item), meta)
    assert.equal(normalized.itemTypeLabel, '需求')
    assert.equal(normalized.statusLabel, '待规划')
    assert.equal(normalized.priorityLabel, '高')
  })

  it('picks the status table of the item type, not another type with the same label', () => {
    const meta = normalizeMeta(metaRaw)
    const task = enrichWorkItem(normalizeWorkItem({ id: 2, itemType: 20, status: 21 }), meta)
    assert.equal(task.statusLabel, '待办')
    const requirement = enrichWorkItem(normalizeWorkItem({ id: 3, itemType: 10, status: 21 }), meta)
    assert.equal(requirement.statusLabel, '')
  })

  it('keeps the list summary rich enough for a row', () => {
    const summary = workItemSummary(enrichWorkItem(normalizeWorkItem(item), normalizeMeta(metaRaw)))
    assert.equal(summary.ref, 'kjb:work-item/322')
    assert.equal(summary.itemTypeLabel, '需求')
    assert.equal(summary.statusLabel, '待规划')
    assert.equal(summary.owner, 'li')
  })

  it('exposes nested statuses per type and a union for simple menus', () => {
    const meta = normalizeMeta(metaRaw)
    assert.equal(meta.itemTypes[0].statuses.length, 3)
    assert.equal(meta.itemTypes[1].statuses[0].label, '待办')
    assert.ok(meta.statuses.some(row => row.value === 15))
    assert.equal(meta.categories.length, 0)
  })
})
