/** Unit tests for the tolerant payload normalization. */
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  byUpdatedDesc,
  dictLabel,
  documentRef,
  documentSummary,
  formatMention,
  matchesQuery,
  normalizeCategories,
  normalizeDocument,
  normalizeMeta,
  normalizeWorkItem,
  pageArray,
  pageNumber,
  pageTotal,
  parseKjbRef,
  stripMarkdown,
  workItemRef,
  workItemSummary,
} from '../lib/normalize.js'

describe('list payload shapes', () => {
  it('finds records under the plausible collection keys', () => {
    assert.deepEqual(pageArray([{ id: 1 }]), [{ id: 1 }])
    assert.deepEqual(pageArray({ list: [{ id: 1 }] }), [{ id: 1 }])
    assert.deepEqual(pageArray({ data: { records: [{ id: 2 }] } }), [{ id: 2 }])
    assert.deepEqual(pageArray({ rows: [] }), [])
    assert.deepEqual(pageArray(undefined), [])
  })

  it('reads totals and page numbers through nesting', () => {
    assert.equal(pageTotal({ total: 147, list: [] }), 147)
    assert.equal(pageTotal({ data: { pagination: { totalCount: 9 } } }), 9)
    assert.equal(pageNumber({ pageNum: 3 }), 3)
    assert.equal(pageNumber({ data: { current: 2 } }), 2)
    assert.equal(pageNumber({}, 1), 1)
  })
})

describe('work items', () => {
  it('normalizes camelCase and snake_case records', () => {
    const item = normalizeWorkItem({
      id: 149,
      code: 'REQ-149',
      title: '客户端支持保单导出',
      description: '导出 Excel',
      status: 11,
      statusLabel: '待规划',
      priority: 4,
      ownerName: '张三',
      labels: '导出,客户端',
      updated_at: '2026-11-07T14:10:00+08:00',
    })
    assert.equal(item.id, '149')
    assert.equal(item.code, 'REQ-149')
    assert.equal(item.owner, '张三')
    assert.deepEqual(item.labels, ['导出', '客户端'])
    assert.equal(item.updatedAt, '2026-11-07T14:10:00+08:00')
  })

  it('keeps a raw escape hatch only when asked', () => {
    assert.equal(normalizeWorkItem({ id: 1 }).raw, undefined)
    assert.deepEqual(normalizeWorkItem({ id: 1 }, { withRaw: true }).raw, { id: 1 })
  })

  it('builds stable refs and bounded summaries', () => {
    const item = normalizeWorkItem({ id: 166, code: 'REQ-166', title: '集团架构', description: 'x'.repeat(300) })
    assert.equal(workItemRef(item), 'kjb:work-item/166')
    const summary = workItemSummary(item, 20)
    assert.equal(summary.ref, 'kjb:work-item/166')
    assert.ok(summary.snippet.length <= 20)
  })
})

describe('documents', () => {
  it('normalizes a detail payload with content', () => {
    const doc = normalizeDocument({
      docId: 7,
      title: '融资周期',
      categoryId: 1,
      categoryName: '资金管理',
      status: '草稿',
      content: '# 融资周期',
      modifiedTime: '2026-11-14T17:30:00+08:00',
    })
    assert.equal(doc.id, '7')
    assert.equal(documentRef(doc), 'kjb:doc/7')
    assert.equal(doc.categoryName, '资金管理')
    assert.equal(doc.content, '# 融资周期')
  })

  it('summarizes without Markdown noise', () => {
    const doc = normalizeDocument({ id: 1, title: 'T', content: '# 标题\n\n**加粗** 与 [链接](https://x)' })
    assert.equal(stripMarkdown(doc.content), '标题 加粗 与 链接')
    assert.equal(documentSummary(doc).snippet, '标题 加粗 与 链接')
  })

  it('uses the list summary without fetching the body', () => {
    const doc = normalizeDocument({ id: 2, title: '物流险对接', categoryName: '平安', summary: '<p>出口&nbsp;保险</p>', content: null })
    assert.equal(doc.summary, '<p>出口&nbsp;保险</p>')
    assert.equal(documentSummary(doc).snippet, '出口 保险')
    assert.equal(doc.content, '')
  })
})

describe('dictionaries', () => {
  it('accepts arrays, pairs and maps', () => {
    const dict = normalizeMeta({
      statuses: [{ value: 11, label: '待规划' }, { code: 13, name: '已完成' }],
      priorities: { 1: '紧急', 2: '高' },
      categories: [{ id: 4, title: '跨境堡' }],
    })
    assert.equal(dictLabel(dict.statuses, 13), '已完成')
    assert.equal(dictLabel(dict.priorities, '1'), '紧急')
    assert.equal(dict.categories[0].label, '跨境堡')
    assert.equal(dict.itemTypes.length, 0)
  })
})

describe('document categories', () => {
  it('normalizes the separate doc-categories list', () => {
    const rows = normalizeCategories([
      { id: 1, name: '跨境堡', parentId: null },
      { id: 2, name: '平安', parentId: 1 },
    ])
    assert.deepEqual(rows.map(row => [row.value, row.label]), [[1, '跨境堡'], [2, '平安']])
  })
})

describe('refs and mentions', () => {
  it('parses the three accepted ref spellings', () => {
    assert.deepEqual(parseKjbRef('kjb:work-item/166'), { kind: 'work-item', id: '166', ref: 'kjb:work-item/166' })
    assert.deepEqual(parseKjbRef('kjb:doc/45'), { kind: 'document', id: '45', ref: 'kjb:doc/45' })
    assert.equal(parseKjbRef('REQ-166')?.kind, 'work-item')
    assert.equal(parseKjbRef('12345'), undefined)
    assert.equal(parseKjbRef('hello'), undefined)
  })

  it('formats a mention that cannot break a link label', () => {
    assert.equal(formatMention('kjb:doc/1', 'a[b]c'), '@[a［b］c](kjb:doc/1)')
  })
})

describe('local filtering and ordering', () => {
  it('matches title, code, label and owner case-insensitively', () => {
    const row = normalizeWorkItem({ code: 'REQ-166', title: 'BOSS 端支持集团架构', owner: 'li', labels: ['金额精度'] })
    assert.equal(matchesQuery(row, '集团'), true)
    assert.equal(matchesQuery(row, 'boss'), true)
    assert.equal(matchesQuery(row, '金额'), true)
    assert.equal(matchesQuery(row, 'nope'), false)
    assert.equal(matchesQuery(row, ''), true)
  })

  it('orders by update time, newest first', () => {
    const rows = [
      normalizeWorkItem({ title: 'old', updatedAt: '2026-11-01T00:00:00Z' }),
      normalizeWorkItem({ title: 'new', updatedAt: '2026-11-10T00:00:00Z' }),
    ]
    assert.equal([...rows].sort(byUpdatedDesc)[0].title, 'new')
  })
})
