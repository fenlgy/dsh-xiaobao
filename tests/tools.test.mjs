/**
 * The agent-facing tools, driven exactly as the registry drives them:
 * `execute(args, exec)` returns the canonical value, `render` projects it to
 * text. Run against the local mock API.
 */
import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'

process.env.KJB_MOCK_PORT = '18998'
process.env.KJB_MOCK_HOST = '127.0.0.1'

const { server: mock } = await import('../scripts/mock-api/server.mjs')
const { KjbClient } = await import('../lib/api.js')
const { createOperations } = await import('../lib/operations.js')
const { createTools } = await import('../lib/tools.js')

const BASE = 'http://127.0.0.1:18998'
const KEY = 'tool-test-key-0123456789'
const signal = new AbortController().signal

const client = new KjbClient({ baseUrl: BASE, apiKey: () => KEY, timeoutMs: 4000 })
const status = async () => ({ configured: true, baseUrl: BASE, apiKeyConfigured: true })
const ops = createOperations({ getClient: () => client, status })
const tools = new Map(createTools({ ops: () => ops, status }).map(tool => [tool.name, tool]))

/** Run one tool and return both the canonical value and its rendered text. */
async function run(name, args) {
  const tool = tools.get(name)
  const value = await tool.execute(args, { signal })
  const blocks = tool.output.render(args, value)
  return { value, text: blocks.map(block => block.text).join('\n') }
}

before(async () => {
  if (mock.listening) return
  await new Promise(resolve => mock.once('listening', resolve))
})

after(async () => {
  await new Promise(resolve => mock.close(resolve))
})

describe('tool definitions', () => {
  it('are all kjb_-prefixed and fully declared', () => {
    assert.deepEqual([...tools.keys()].sort(), ['kjb_create', 'kjb_get', 'kjb_meta', 'kjb_search', 'kjb_update'])
    for (const tool of tools.values()) {
      assert.match(tool.name, /^kjb_[a-z]+$/)
      assert.equal(tool.parameters.type, 'object')
      assert.ok(tool.output.schema, `${tool.name} needs an output schema`)
      assert.equal(typeof tool.output.render, 'function')
      assert.ok(tool.description.length > 40)
    }
  })
})

describe('kjb_search', () => {
  it('finds requirements and documents and renders refs', async () => {
    const { value, text } = await run('kjb_search', { query: '集团' })
    assert.ok(value.count > 0)
    assert.ok(value.rows.every(row => row.ref.startsWith('kjb:')))
    assert.match(text, /kjb:work-item\/166/)
    assert.match(text, /kjb:doc\/103/)
  })

  it('respects the kind filter', async () => {
    const { value } = await run('kjb_search', { query: '集团', kind: 'document' })
    assert.ok(value.rows.length > 0)
    assert.ok(value.rows.every(row => row.kind === 'document'))
  })

  it('reports an empty result instead of failing', async () => {
    const { value, text } = await run('kjb_search', { query: '绝对不存在的关键词zzz' })
    assert.equal(value.count, 0)
    assert.match(text, /没有匹配/)
  })
})

describe('kjb_get', () => {
  it('reads a requirement by kjb ref', async () => {
    const { value, text } = await run('kjb_get', { ref: 'kjb:work-item/166' })
    assert.equal(value.kind, 'work-item')
    assert.equal(value.title, 'BOSS 端支持集团架构')
    assert.match(value.body, /集团 - 子公司/)
    assert.match(text, /编号 REQ-166/)
  })

  it('reads a requirement by its human code', async () => {
    const { value } = await run('kjb_get', { ref: 'REQ-155' })
    assert.equal(value.title, '账单已逾期但手动延期付款后，在延期后的日期内付款的，账单不记逾期')
  })

  it('renders the child items and their progress', async () => {
    const { value, text } = await run('kjb_get', { ref: 'REQ-166' })
    assert.equal(value.children.length, 1)
    assert.match(value.children[0].ref, /^kjb:work-item\/141$/)
    assert.equal(value.childDone, 0)
    assert.match(text, /子需求（0\/1 已完成）/)
    assert.match(text, /REQ-141 集团架构-数据模型评审 · 进行中/)
  })

  it('shows the parent requirement on a child record', async () => {
    const { value, text } = await run('kjb_get', { ref: 'kjb:work-item/141' })
    assert.equal(value.parent.code, 'REQ-166')
    assert.equal(value.parent.title, 'BOSS 端支持集团架构')
    assert.match(text, /父需求 REQ-166/)
  })

  it('reads a document body', async () => {
    const { value, text } = await run('kjb_get', { ref: 'kjb:doc/102' })
    assert.equal(value.kind, 'document')
    assert.match(value.body, /信用评分体系设计/)
    assert.match(text, /分类 信用模型/)
  })

  it('rejects an unrecognized reference with an actionable message', async () => {
    await assert.rejects(() => run('kjb_get', { ref: '我猜是 42' }), /无法识别的引用/)
  })

  it('surfaces a missing record as a readable error', async () => {
    await assert.rejects(() => run('kjb_get', { ref: 'kjb:doc/999999' }), /not found|不存在/)
  })
})

describe('kjb_meta', () => {
  it('renders numeric dictionaries the model can use', async () => {
    const { value, text } = await run('kjb_meta', {})
    assert.equal(value.configured, true)
    assert.ok(value.statuses.includes('已完成=13'))
    assert.ok(value.categories.includes('跨境堡=4'))
    assert.match(text, /文档分类/)
  })
})

describe('kjb_create and kjb_update', () => {
  it('creates a requirement, then updates its status', async () => {
    const created = await run('kjb_create', {
      kind: 'work-item',
      title: '工具层创建的需求',
      description: '由 kjb_create 创建',
      itemType: 10,
      priority: 2,
    })
    assert.equal(created.value.kind, 'work-item')
    assert.match(created.value.ref, /^kjb:work-item\/\d+$/)
    assert.match(created.value.code, /^REQ-/)
    assert.match(created.text, /已在 KJB 创建需求/)

    const updated = await run('kjb_update', { ref: created.value.ref, status: 13 })
    assert.equal(updated.value.ref, created.value.ref)
    assert.match(updated.text, /已更新需求/)

    const read = await run('kjb_get', { ref: created.value.ref })
    assert.equal(read.value.status, '已完成')
  })

  it('creates a document with a change note history entry', async () => {
    const created = await run('kjb_create', {
      kind: 'document',
      title: '工具层创建的 PRD',
      categoryId: 3,
      content: '# 背景\n\n初稿。',
    })
    assert.equal(created.value.kind, 'document')
    assert.match(created.value.ref, /^kjb:doc\//)

    const updated = await run('kjb_update', {
      ref: created.value.ref,
      content: '# 背景\n\n修订稿。',
      changeNote: '补充背景',
    })
    assert.equal(updated.value.kind, 'document')

    const read = await run('kjb_get', { ref: created.value.ref })
    assert.match(read.value.body, /修订稿/)
  })

  it('refuses a document without a category and says how to find one', async () => {
    await assert.rejects(() => run('kjb_create', { kind: 'document', title: '缺少分类' }), /categoryId/)
  })

  it('refuses an update with no changed field', async () => {
    await assert.rejects(() => run('kjb_update', { ref: 'kjb:doc/102' }), /没有需要更新的字段/)
  })
})
