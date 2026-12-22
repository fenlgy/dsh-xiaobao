#!/usr/bin/env node
/**
 * Local mock of the KJB open API v1 — for development and for the plugin's
 * integration tests only. It is not the real system and ships no production
 * data; the sample records are written for this repository.
 *
 *   KJB_API_KEY=dev-key node scripts/mock-api/server.mjs
 *   # then point the plugin config baseUrl at http://127.0.0.1:8787
 *
 * Keys: any key is accepted by default (dev mode). Prefix a key with `ro_` to
 * exercise the 403 read-only permission path, and start with `KJB_REQUIRE_KEY=1`
 * to reject requests that carry no key at all.
 */
import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'

const PORT = Number(process.env.KJB_MOCK_PORT ?? 8787)
const HOST = process.env.KJB_MOCK_HOST ?? '127.0.0.1'
const REQUIRE_KEY = process.env.KJB_REQUIRE_KEY === '1'

const meta = {
  itemTypes: [
    { value: 10, label: '需求' },
    { value: 20, label: '任务' },
    { value: 30, label: '缺陷' },
  ],
  statuses: [
    { value: 11, label: '待规划' },
    { value: 12, label: '进行中' },
    { value: 13, label: '已完成' },
    { value: 14, label: '已关闭' },
  ],
  priorities: [
    { value: 1, label: '紧急' },
    { value: 2, label: '高' },
    { value: 3, label: '中' },
    { value: 4, label: '低' },
  ],
}

// `/meta` no longer carries document categories; they come from this list.
const categories = [
  { id: 1, name: '资金管理', parentId: null, docCount: 0 },
  { id: 2, name: '信用模型', parentId: null, docCount: 0 },
  { id: 3, name: '会员', parentId: null, docCount: 0 },
  { id: 4, name: '跨境堡', parentId: null, docCount: 0 },
]

const seedWorkItems = [
  {
    id: '166', code: 'REQ-166', itemType: 10, title: 'BOSS 端支持集团架构',
    description: '集团客户需要在 BOSS 端维护「集团 - 子公司 - 门店」三级架构，支持按集团维度查看保单、账单与结算数据。',
    status: 11, priority: 2, owner: 'li', labels: ['金额精度'], iterationName: 'Backlog',
    createdAt: '2026-11-13T10:20:00+08:00', updatedAt: '2026-11-13T18:05:00+08:00',
  },
  {
    id: '153', code: 'REQ-153', itemType: 10, title: '一件代发保司侧理赔详情添加保单特约信息',
    description: '一件代发场景下，保司侧理赔详情页需要展示保单特约信息，便于理赔审核时核对承保条件。',
    status: 11, priority: 4, owner: '', labels: [], iterationName: 'Backlog',
    createdAt: '2026-11-10T09:00:00+08:00', updatedAt: '2026-11-12T11:30:00+08:00',
  },
  {
    id: '155', code: 'REQ-155', itemType: 10, title: '账单已逾期但手动延期付款后，在延期后的日期内付款的，账单不记逾期',
    description: '运营手动延期账单后，客户在新的到期日前完成付款的，账单逾期状态应自动纠正，不进入逾期名单。',
    status: 13, priority: 4, owner: '', labels: ['体验'], iterationName: 'Backlog',
    createdAt: '2026-11-09T14:00:00+08:00', updatedAt: '2026-11-11T16:40:00+08:00',
  },
  {
    id: '156', code: 'REQ-156', itemType: 10, title: '货运险「空运默认仓至仓」需求设计（PRD）',
    description: '空运货运险默认按仓至仓责任承保，需要在投保、批改与理赔链路统一责任起讫时间。',
    status: 13, priority: 1, owner: '', labels: ['跨境堡'], iterationName: 'Backlog',
    createdAt: '2026-11-08T10:00:00+08:00', updatedAt: '2026-11-10T09:15:00+08:00',
  },
  {
    id: '147', code: 'REQ-147', itemType: 10, title: '生成赔付协议书时添加账户时，添加成功点击确定自动生成赔付协议书',
    description: '理赔结案环节，添加收款账户成功后点击确定，应直接生成赔付协议书，减少一次人工操作。',
    status: 11, priority: 4, owner: '', labels: [], iterationName: 'Backlog',
    createdAt: '2026-11-06T15:20:00+08:00', updatedAt: '2026-11-08T10:00:00+08:00',
  },
  {
    id: '149', code: 'REQ-149', itemType: 10, title: '客户端支持保单导出',
    description: '客户端保单列表支持导出 Excel，字段与筛选条件保持一致，单次导出上限 1 万条。',
    status: 11, priority: 4, owner: '', labels: [], iterationName: 'Backlog',
    createdAt: '2026-11-05T09:40:00+08:00', updatedAt: '2026-11-07T14:10:00+08:00',
  },
  {
    id: '151', code: 'REQ-151', itemType: 10, title: '单次利润弥补配置列表添加创建人和创建日期',
    description: '单次利润弥补配置列表新增「创建人」「创建日期」两列，并支持按创建日期排序。',
    status: 13, priority: 4, owner: '', labels: [], iterationName: 'Backlog',
    createdAt: '2026-11-04T11:00:00+08:00', updatedAt: '2026-11-06T17:25:00+08:00',
  },
  {
    id: '152', code: 'REQ-152', itemType: 10, title: '客户满意度列表添加助赔客服筛选',
    description: '客户满意度列表增加「助赔客服」筛选条件，支持多选并记忆上次选择。',
    status: 13, priority: 4, owner: '', labels: [], iterationName: 'Backlog',
    createdAt: '2026-11-03T10:10:00+08:00', updatedAt: '2026-11-05T09:00:00+08:00',
  },
  {
    id: '138', code: 'REQ-138', itemType: 10, title: '支撑端-客户详情展示运费保投保情况',
    description: '客服在支撑端客户详情页可以直接看到该客户运费保的投保、批改与退保记录。',
    status: 11, priority: 4, owner: '', labels: [], iterationName: 'Backlog',
    createdAt: '2026-10-30T16:00:00+08:00', updatedAt: '2026-11-02T10:30:00+08:00',
  },
  {
    id: '141', code: 'REQ-141', itemType: 20, title: '集团架构-数据模型评审',
    description: '评审集团架构的数据模型与索引设计，输出评审结论。',
    status: 12, priority: 3, owner: 'chen', labels: ['集团'], iterationName: '2026-11 迭代',
    parentId: '166',
    createdAt: '2026-11-12T09:00:00+08:00', updatedAt: '2026-11-14T09:00:00+08:00',
  },
]

const seedDocuments = [
  {
    id: '101', title: '融资周期', categoryId: 1, status: '草稿', creator: '管理员',
    createdAt: '2026-11-10T09:00:00+08:00', updatedAt: '2026-11-14T17:30:00+08:00',
    content: '# 融资周期\n\n融资周期描述客户从授信到回款的时间窗口。\n\n## 关键节点\n\n1. 授信审批\n2. 放款\n3. 账期结算\n4. 回款核销\n\n## 待确认\n\n- 不同资金方账期是否统一\n',
    history: [],
  },
  {
    id: '102', title: '信用评分体系设计（A卡 - Application Scorecard）', categoryId: 2, status: '已通过', creator: '管理员',
    createdAt: '2026-11-07T10:00:00+08:00', updatedAt: '2026-11-08T15:00:00+08:00',
    content: '# 信用评分体系设计（A卡）\n\n## 目标\n\n在申请环节识别高风险客户，降低首贷逾期率。\n\n## 指标体系\n\n| 维度 | 指标示例 | 权重 |\n| --- | --- | --- |\n| 身份 | 年龄、学历 | 15% |\n| 经营 | 开票金额、流水 | 40% |\n| 负债 | 存量贷款 | 25% |\n| 行为 | 历史逾期 | 20% |\n',
    history: [],
  },
  {
    id: '103', title: '集团架构', categoryId: 3, status: '草稿', creator: '管理员',
    createdAt: '2026-11-08T11:00:00+08:00', updatedAt: '2026-11-08T18:00:00+08:00',
    content: '# 集团架构\n\n集团 - 子公司 - 门店三级关系与数据权限。\n\n## 范围\n\n- 客户主数据\n- 保单归属\n- 账单合并\n',
    history: [],
  },
  {
    id: '104', title: '指标判断逻辑', categoryId: 2, status: '已通过', creator: '管理员',
    createdAt: '2026-11-07T13:00:00+08:00', updatedAt: '2026-11-08T10:00:00+08:00',
    content: '# 指标判断逻辑\n\n指标命中规则采用「阈值 + 时长」组合判断，命中任一高优规则即进入人工复核。\n',
    history: [],
  },
  {
    id: '105', title: '准入条件', categoryId: 2, status: '已通过', creator: '管理员',
    createdAt: '2026-11-07T14:00:00+08:00', updatedAt: '2026-11-08T09:30:00+08:00',
    content: '# 准入条件\n\n1. 成立满 2 年\n2. 近 12 个月无重大逾期\n3. 行业不在禁入清单\n',
    history: [],
  },
  {
    id: '106', title: '金融行业名词解释表（银行信贷与风控方向）', categoryId: 2, status: '已通过', creator: '管理员',
    createdAt: '2026-11-07T09:00:00+08:00', updatedAt: '2026-11-07T19:00:00+08:00',
    content: '# 金融行业名词解释表\n\n- **A 卡**：申请评分卡，用于准入环节。\n- **B 卡**：行为评分卡，用于存量客户管理。\n- **MOB**：账龄（Month on Book）。\n',
    history: [],
  },
  {
    id: '107', title: 'CRM 需求文档', categoryId: 4, status: '已通过', creator: '管理员',
    createdAt: '2026-11-04T10:00:00+08:00', updatedAt: '2026-11-08T12:00:00+08:00',
    content: '# CRM 需求文档\n\n## 背景\n\n销售线索分散在多个表格中，跟进状态无法统一查看。\n\n## 需求\n\n1. 线索统一录入\n2. 跟进记录时间线\n3. 与客户主数据打通\n',
    history: [],
  },
  {
    id: '108', title: '2026-10 迭代 v2.5.0 · PRD', categoryId: 3, status: '已通过', creator: '管理员',
    createdAt: '2026-11-01T09:00:00+08:00', updatedAt: '2026-11-07T17:00:00+08:00',
    content: '# 2026-10 迭代 v2.5.0 · PRD\n\n## 本期范围\n\n- 保单导出\n- 客户满意度筛选\n- 单次利润弥补列表字段\n\n## 验收\n\n各需求验收标准见对应 REQ 条目。\n',
    history: [],
  },
]

let workItems = structuredClone(seedWorkItems)
let documents = structuredClone(seedDocuments)

const json = (res, status, payload) => {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  })
  res.end(body)
}

const ok = (res, data) => json(res, 200, { code: 200, data })
const fail = (res, status, message, extra = {}) => json(res, status, { code: status, message, ...extra })

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', chunk => {
      size += chunk.length
      if (size > 2 * 1024 * 1024) {
        reject(Object.assign(new Error('body too large'), { status: 400 }))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (size === 0) return resolve({})
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch {
        reject(Object.assign(new Error('body is not valid JSON'), { status: 400 }))
      }
    })
    req.on('error', reject)
  })
}

function numParam(params, name) {
  const raw = params.get(name)
  if (raw === null || raw === '') return undefined
  const n = Number(raw)
  return Number.isFinite(n) ? n : undefined
}

function listResponse(rows, { pageNum = 1, pageSize = 20 } = {}) {
  const page = Math.max(1, Number(pageNum) || 1)
  const size = Math.min(200, Math.max(1, Number(pageSize) || 20))
  const start = (page - 1) * size
  return { list: rows.slice(start, start + size), total: rows.length, pageNum: page, pageSize: size }
}

function filterByKeyword(rows, keyword, fields) {
  const q = String(keyword ?? '').trim().toLowerCase()
  if (q === '') return rows
  return rows.filter(row => fields.some(field => String(row[field] ?? '').toLowerCase().includes(q)))
}

function requireWrite(res, key) {
  if (key.startsWith('ro_')) {
    fail(res, 403, 'this key has read-only permission')
    return false
  }
  return true
}

const REQUIRED_ITEM_FIELDS = { itemType: 'number', title: 'string' }

function validateWorkItem(payload, { partial = false } = {}) {
  const errors = {}
  if (!partial || payload.title !== undefined) {
    if (typeof payload.title !== 'string' || payload.title.trim() === '') errors.title = 'title is required'
  }
  if (!partial || payload.itemType !== undefined) {
    if (!Number.isInteger(payload.itemType)) errors.itemType = 'itemType must be an integer'
  }
  if (payload.status !== undefined && !meta.statuses.some(row => row.value === payload.status)) {
    errors.status = 'unknown status'
  }
  if (payload.priority !== undefined && !meta.priorities.some(row => row.value === payload.priority)) {
    errors.priority = 'unknown priority'
  }
  return Object.keys(errors).length === 0 ? undefined : errors
}

function publicWorkItem(item, { withDescription = true, withChildren = false } = {}) {
  const status = meta.statuses.find(row => row.value === item.status)
  const priority = meta.priorities.find(row => row.value === item.priority)
  const itemType = meta.itemTypes.find(row => row.value === item.itemType)
  const parent = item.parentId ? workItems.find(row => row.id === item.parentId) : undefined
  const children = withChildren
    ? workItems
      .filter(row => row.parentId === item.id)
      .map(child => publicWorkItem(child, { withDescription: false, withChildren: false }))
    : []
  return {
    ...item,
    ...(withDescription ? {} : { description: undefined }),
    statusLabel: status?.label,
    priorityLabel: priority?.label,
    itemTypeLabel: itemType?.label,
    parentId: item.parentId ?? 0,
    parentNo: parent?.code ?? null,
    parentTitle: parent?.title ?? null,
    children: withChildren ? children : undefined,
    childCount: children.length,
    doneChildCount: children.filter(child => child.statusLabel === '已完成').length,
  }
}

function publicDocument(doc, { withContent = false } = {}) {
  const category = categories.find(row => row.id === doc.categoryId)
  return {
    ...doc,
    content: withContent ? doc.content : undefined,
    summary: withContent ? undefined : String(doc.content ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80),
    categoryName: category?.name,
    statusLabel: doc.status,
    changeNote: doc.changeNote,
    history: withContent ? doc.history : undefined,
  }
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`)
  const path = url.pathname

  if (path === '/__health') return ok(res, { ok: true, service: 'kjb-mock' })

  const key = String(req.headers['x-api-key'] ?? '')
  if (REQUIRE_KEY && key === '') return fail(res, 401, 'missing X-API-Key')
  if (key === 'disabled_key') return fail(res, 401, 'api key is disabled')
  if (!path.startsWith('/api/open/v1')) return fail(res, 404, `no route for ${path}`)

  try {
    // ---- meta -------------------------------------------------------------
    if (path === '/api/open/v1/meta' && req.method === 'GET') return ok(res, meta)
    if (path === '/api/open/v1/doc-categories' && req.method === 'GET') return ok(res, categories)

    // ---- work items -------------------------------------------------------
    if (path === '/api/open/v1/work-items') {
      if (req.method === 'GET') {
        let rows = [...workItems]
        const itemType = numParam(url.searchParams, 'itemType')
        if (itemType !== undefined) rows = rows.filter(row => row.itemType === itemType)
        const status = numParam(url.searchParams, 'status')
        if (status !== undefined) rows = rows.filter(row => row.status === status)
        const priority = numParam(url.searchParams, 'priority')
        if (priority !== undefined) rows = rows.filter(row => row.priority === priority)
        const owner = url.searchParams.get('owner')
        if (owner) rows = rows.filter(row => row.owner === owner)
        rows = filterByKeyword(rows, url.searchParams.get('keyword') ?? url.searchParams.get('q'), [
          'code', 'title', 'description', 'owner', 'labels',
        ])
        rows.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
        const page = listResponse(rows.map(row => publicWorkItem(row, { withDescription: false })), {
          pageNum: numParam(url.searchParams, 'pageNum'),
          pageSize: numParam(url.searchParams, 'pageSize'),
        })
        return ok(res, page)
      }
      if (req.method === 'POST') {
        if (!requireWrite(res, key)) return
        const payload = await readBody(req)
        const errors = validateWorkItem(payload)
        if (errors) return fail(res, 400, 'invalid work item', { errors })
        const id = String(1000 + workItems.length + 1)
        const now = new Date().toISOString()
        const item = {
          id,
          code: `REQ-${id}`,
          itemType: payload.itemType,
          title: payload.title.trim(),
          description: payload.description ?? '',
          status: payload.status ?? 11,
          priority: payload.priority ?? 4,
          owner: payload.owner ?? '',
          labels: payload.labels ?? [],
          iterationName: payload.iterationName ?? 'Backlog',
          dueDate: payload.dueDate,
          beginDate: payload.beginDate,
          parentId: payload.parentId,
          createdAt: now,
          updatedAt: now,
        }
        workItems.unshift(item)
        return ok(res, publicWorkItem(item))
      }
      return fail(res, 405, 'method not allowed')
    }

    const itemMatch = /^\/api\/open\/v1\/work-items\/([^/]+)$/.exec(path)
    if (itemMatch) {
      const id = decodeURIComponent(itemMatch[1])
      const index = workItems.findIndex(row => row.id === id || row.code === id)
      if (index < 0) return fail(res, 404, `work item ${id} not found`)
      const item = workItems[index]
      if (req.method === 'GET') return ok(res, publicWorkItem(item, { withChildren: true }))
      if (!requireWrite(res, key)) return
      if (req.method === 'PUT') {
        const payload = await readBody(req)
        const errors = validateWorkItem(payload, { partial: true })
        if (errors) return fail(res, 400, 'invalid work item', { errors })
        Object.assign(item, payload, { id: item.id, code: item.code, updatedAt: new Date().toISOString() })
        return ok(res, publicWorkItem(item))
      }
      if (req.method === 'DELETE') {
        workItems.splice(index, 1)
        return ok(res, { id, deleted: true })
      }
      return fail(res, 405, 'method not allowed')
    }

    // ---- documents --------------------------------------------------------
    if (path === '/api/open/v1/doc-documents') {
      if (req.method === 'GET') {
        let rows = [...documents]
        const categoryId = numParam(url.searchParams, 'categoryId')
        if (categoryId !== undefined) rows = rows.filter(row => row.categoryId === categoryId)
        rows = filterByKeyword(rows, url.searchParams.get('keyword') ?? url.searchParams.get('q'), [
          'title', 'content', 'creator',
        ])
        rows.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
        return ok(res, listResponse(rows.map(row => publicDocument(row)), {
          pageNum: numParam(url.searchParams, 'pageNum'),
          pageSize: numParam(url.searchParams, 'pageSize'),
        }))
      }
      if (req.method === 'POST') {
        if (!requireWrite(res, key)) return
        const payload = await readBody(req)
        const errors = {}
        if (typeof payload.title !== 'string' || payload.title.trim() === '') errors.title = 'title is required'
        if (payload.categoryId === undefined) errors.categoryId = 'categoryId is required'
        else if (!categories.some(row => row.id === payload.categoryId)) errors.categoryId = 'unknown categoryId'
        if (Object.keys(errors).length > 0) return fail(res, 400, 'invalid document', { errors })
        const id = String(200 + documents.length + 1)
        const now = new Date().toISOString()
        const doc = {
          id,
          title: payload.title.trim(),
          categoryId: payload.categoryId,
          status: '草稿',
          creator: 'mock',
          createdAt: now,
          updatedAt: now,
          content: payload.content ?? '',
          history: [],
        }
        documents.unshift(doc)
        return ok(res, publicDocument(doc, { withContent: true }))
      }
      return fail(res, 405, 'method not allowed')
    }

    const docMatch = /^\/api\/open\/v1\/doc-documents\/([^/]+)$/.exec(path)
    if (docMatch) {
      const id = decodeURIComponent(docMatch[1])
      const index = documents.findIndex(row => row.id === id)
      if (index < 0) return fail(res, 404, `document ${id} not found`)
      const doc = documents[index]
      if (req.method === 'GET') return ok(res, publicDocument(doc, { withContent: true }))
      if (!requireWrite(res, key)) return
      if (req.method === 'PUT') {
        const payload = await readBody(req)
        if (payload.categoryId !== undefined && !categories.some(row => row.id === payload.categoryId)) {
          return fail(res, 400, 'unknown categoryId', { errors: { categoryId: 'unknown categoryId' } })
        }
        const { changeNote, ...changes } = payload
        if (changeNote) {
          doc.history.unshift({ at: new Date().toISOString(), changeNote })
          doc.changeNote = changeNote
        }
        Object.assign(doc, changes, { id: doc.id, updatedAt: new Date().toISOString() })
        return ok(res, publicDocument(doc, { withContent: true }))
      }
      if (req.method === 'DELETE') {
        documents.splice(index, 1)
        return ok(res, { id, deleted: true })
      }
      return fail(res, 405, 'method not allowed')
    }

    return fail(res, 404, `no route for ${req.method} ${path}`)
  } catch (error) {
    return fail(res, error?.status ?? 500, String(error?.message ?? error))
  }
})

server.listen(PORT, HOST, () => {
  process.stdout.write(`KJB mock API listening on http://${HOST}:${PORT}\n`)
  process.stdout.write(`  key: ${process.env.KJB_API_KEY ?? '(any key)'}${REQUIRE_KEY ? ' (required)' : ' (optional in dev)'}\n`)
})

export { server }
