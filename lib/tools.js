/**
 * Agent-facing tools.
 *
 * Definitions are plain objects with raw JSON Schema, the same shape the
 * installed `dsh-weknora` plugin registers, so this bundle needs no
 * `@deepseek-ai/*` import and keeps working across DSH patch releases.
 */
import { MAX_CONTENT_CHARS } from './operations.js'
import { formatMention, truncate } from './normalize.js'

const KIND_VALUES = ['all', 'work-item', 'document']

const text = value => [{ type: 'text', text: value }]

/** Render one summary row as a single menu-friendly line. */
function rowLine(row) {
  const parts = [row.kind === 'document' ? '文档' : '需求']
  if (row.code) parts.unshift(row.code)
  const meta = [row.statusLabel, row.priorityLabel, row.owner].filter(Boolean)
  return `- [${parts.join(' ')}] ${row.title}${meta.length > 0 ? `（${meta.join(' / ')}）` : ''} — ${row.ref}`
}

/** Render one child item as a single menu-friendly line. */
function childLine(child) {
  const head = [child.code, child.title].filter(Boolean).join(' ')
  const status = child.status ? ` · ${child.status}` : ''
  return `- ${head}${status} — ${child.ref}`
}

/**
 * Format one record's non-body fields for the model.
 * @param {{kind: string, item: object}} record
 */
function metaLine({ kind, item }) {
  const bits = []
  if (kind === 'work-item') {
    if (item.code) bits.push(`编号 ${item.code}`)
    if (item.itemTypeLabel) bits.push(item.itemTypeLabel)
  }
  if (item.statusLabel || item.status) bits.push(`状态 ${item.statusLabel || item.status}`)
  if (item.priorityLabel || item.priority) bits.push(`优先级 ${item.priorityLabel || item.priority}`)
  if (item.owner) bits.push(`处理人 ${item.owner}`)
  if (item.categoryName) bits.push(`分类 ${item.categoryName}`)
  if (kind === 'work-item' && Number(item.parentId) > 0) {
    bits.push(`父需求 ${item.parentCode || `#${item.parentId}`}`)
  }
  if (kind === 'work-item' && item.iteration) bits.push(`迭代 ${item.iteration}`)
  if (item.dueDate) bits.push(`截止 ${item.dueDate}`)
  if (item.updatedAt) bits.push(`更新于 ${item.updatedAt}`)
  return bits.join(' · ')
}

/**
 * @param {object} deps
 * @param {() => ReturnType<import('./operations.js').createOperations>} deps.ops
 * @param {() => Promise<{configured: boolean, baseUrl: string, apiKeyConfigured: boolean}>} deps.status
 */
export function createTools({ ops, status }) {
  const definitions = []

  definitions.push({
    name: 'kjb_search',
    description:
      'Search KJB requirements (work items) and PRD documents by keyword. '
      + 'Use it before creating or updating anything, and whenever the user names a requirement or document without a reference. '
      + 'Each row carries a stable ref that kjb_get accepts.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Keyword matched against code, title, description, owner and labels.' },
        kind: { type: 'string', enum: KIND_VALUES, description: 'Restrict to one collection. Defaults to all.' },
        limit: { type: 'integer', description: 'Maximum rows per collection, 1–20. Defaults to 8.' },
      },
      required: ['query'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['count', 'rows'],
        properties: {
          count: { type: 'integer' },
          rows: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['kind', 'ref', 'title', 'code', 'status', 'snippet'],
              properties: {
                kind: { type: 'string' },
                ref: { type: 'string' },
                title: { type: 'string' },
                code: { type: 'string' },
                status: { type: 'string' },
                snippet: { type: 'string' },
              },
            },
          },
        },
      },
      render: (_args, value) => {
        if (value.count === 0) return text('KJB 里没有匹配的需求或文档。换一个关键词，或先用 kjb_meta 看看可用的分类。')
        return text(`${value.count} 条结果：\n${value.rows.map(rowLine).join('\n')}`)
      },
    },
    timeoutMs: 30_000,
    async execute(args, exec) {
      const result = await ops().search(args.query, args.limit ?? 8)
      const wanted = args.kind ?? 'all'
      const rows = [
        ...(wanted === 'document' ? [] : result.workItems),
        ...(wanted === 'work-item' ? [] : result.documents),
      ].map(row => ({
        kind: row.kind,
        ref: row.ref,
        title: row.title,
        code: row.code ?? '',
        status: row.statusLabel || (row.status === null || row.status === undefined ? '' : String(row.status)),
        snippet: row.snippet ?? '',
      }))
      exec?.signal?.throwIfAborted()
      return { count: rows.length, rows }
    },
  })

  definitions.push({
    name: 'kjb_get',
    description:
      'Read one KJB requirement or PRD document, including the document body. '
      + 'Accepts the refs that kjb_search returns, the mention form `kjb:work-item/166` / `kjb:doc/45`, '
      + 'or a requirement code such as REQ-166. '
      + 'When the record has a parent requirement or child items, the parent ref and the child list '
      + '(code, title, status, progress) are returned with it. Read a record before quoting, summarizing or editing it.',
    parameters: {
      type: 'object',
      properties: {
        ref: {
          type: 'string',
          description: 'Record reference: kjb:work-item/<id>, kjb:doc/<id>, or a requirement code like REQ-166.',
        },
      },
      required: ['ref'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['kind', 'ref', 'title', 'status', 'meta', 'body', 'truncated', 'children', 'childDone'],
        properties: {
          kind: { type: 'string' },
          ref: { type: 'string' },
          title: { type: 'string' },
          status: { type: 'string' },
          meta: { type: 'string' },
          body: { type: 'string' },
          truncated: { type: 'boolean' },
          parent: {
            type: 'object',
            additionalProperties: false,
            required: ['ref', 'code', 'title'],
            properties: {
              ref: { type: 'string' },
              code: { type: 'string' },
              title: { type: 'string' },
            },
          },
          children: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['ref', 'code', 'title', 'status'],
              properties: {
                ref: { type: 'string' },
                code: { type: 'string' },
                title: { type: 'string' },
                status: { type: 'string' },
              },
            },
          },
          childDone: { type: 'integer' },
        },
      },
      render: (_args, value) => {
        const head = `# ${value.title}\n${value.ref}${value.meta ? `\n${value.meta}` : ''}`
        const body = value.body === '' ? '（这条记录没有正文）' : value.body
        const childBlock = value.children.length === 0
          ? ''
          : `\n\n子需求（${value.childDone}/${value.children.length} 已完成）\n${value.children.map(childLine).join('\n')}`
        return text(`${head}\n\n${body}${childBlock}${value.truncated ? '\n\n[正文已截断：原始内容超过单次返回上限]' : ''}`)
      },
    },
    timeoutMs: 30_000,
    async execute(args, exec) {
      const record = await ops().resolve(args.ref)
      exec?.signal?.throwIfAborted()
      const { item, kind, ref } = record
      const rawBody = kind === 'document' ? item.content : item.description
      const body = truncate(rawBody ?? '', MAX_CONTENT_CHARS)
      const parentId = Number(item.parentId)
      const rawChildren = item.children ?? []
      const children = rawChildren.map(child => ({
        ref: child.id ? `kjb:work-item/${child.id}` : '',
        code: child.code ?? '',
        title: child.title ?? '',
        status: child.statusLabel
          || (child.status === null || child.status === undefined ? '' : String(child.status)),
      }))
      // `statusCategory` 30 is the dictionary's "done" bucket; the label is the
      // fallback for a deployment whose categories are not mapped yet.
      const childDone = rawChildren.filter(child => String(child.statusCategory) === '30'
        || child.statusLabel === '已完成').length
      const value = {
        kind,
        ref,
        title: item.title ?? '',
        status: item.statusLabel || (item.status === null || item.status === undefined ? '' : String(item.status)),
        meta: metaLine(record),
        body,
        truncated: (rawBody ?? '').length > MAX_CONTENT_CHARS,
        children,
        childDone,
      }
      if (parentId > 0) {
        value.parent = {
          ref: `kjb:work-item/${parentId}`,
          code: item.parentCode ?? '',
          title: item.parentTitle ?? '',
        }
      }
      return value
    },
  })

  definitions.push({
    name: 'kjb_meta',
    description:
      'Read the KJB dictionaries: work-item types, statuses, priorities and document categories. '
      + 'Call it before creating or updating a record so numeric values are right, or to report which categories exist.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['configured', 'itemTypes', 'statuses', 'priorities', 'categories'],
        properties: {
          configured: { type: 'boolean' },
          itemTypes: { type: 'array', items: { type: 'string' } },
          statuses: { type: 'array', items: { type: 'string' } },
          priorities: { type: 'array', items: { type: 'string' } },
          categories: { type: 'array', items: { type: 'string' } },
        },
      },
      render: (_args, value) => {
        if (!value.configured) return text('KJB 尚未配置：请让用户在插件页填写服务地址与 API Key。')
        const block = (label, rows) => `${label}：${rows.length === 0 ? '（未提供）' : rows.join('、')}`
        return text([
          block('需求类型', value.itemTypes),
          block('状态', value.statuses),
          block('优先级', value.priorities),
          block('文档分类', value.categories),
        ].join('\n'))
      },
    },
    timeoutMs: 20_000,
    async execute(_args, exec) {
      const info = await status()
      if (!info.configured) {
        return { configured: false, itemTypes: [], statuses: [], priorities: [], categories: [] }
      }
      const dict = await ops().meta()
      exec?.signal?.throwIfAborted()
      const list = rows => (rows ?? []).map(row => `${row.label}=${row.value}`)
      return {
        configured: true,
        itemTypes: list(dict.itemTypes),
        statuses: list(dict.statuses),
        priorities: list(dict.priorities),
        categories: list(dict.categories),
      }
    },
  })

  definitions.push({
    name: 'kjb_create',
    description:
      'Create a KJB requirement (work item) or PRD document. '
      + 'A document requires title and categoryId; a work item requires title and itemType (10 = requirement). '
      + 'Use kjb_meta for the numeric dictionaries. Returns the new record and its ref.',
    parameters: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['work-item', 'document'], description: 'What to create.' },
        title: { type: 'string', description: 'Record title.' },
        description: { type: 'string', description: 'Work-item description (Markdown/plain text).' },
        content: { type: 'string', description: 'Document body (Markdown).' },
        categoryId: { type: 'integer', description: 'Document category id, required for documents.' },
        itemType: { type: 'integer', description: 'Work-item type id, e.g. 10 for a requirement.' },
        priority: { type: 'integer', description: 'Priority id from kjb_meta.' },
        status: { type: 'integer', description: 'Status id from kjb_meta.' },
        dueDate: { type: 'string', description: 'Due date, YYYY-MM-DD.' },
        labels: { type: 'array', items: { type: 'string' }, description: 'Work-item labels.' },
      },
      required: ['kind', 'title'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['kind', 'ref', 'title', 'code'],
        properties: {
          kind: { type: 'string' },
          ref: { type: 'string' },
          title: { type: 'string' },
          code: { type: 'string' },
        },
      },
      render: (_args, value) => text(
        `已在 KJB 创建${value.kind === 'document' ? '文档' : '需求'}：${value.title}`
        + `${value.code ? `（${value.code}）` : ''}\n引用：${formatMention(value.ref, value.title)}`,
      ),
    },
    timeoutMs: 45_000,
    async execute(args, exec) {
      const payload = { title: args.title }
      if (args.kind === 'document') {
        if (args.categoryId === undefined) {
          throw new Error('创建文档需要 categoryId；先用 kjb_meta 查分类 id。')
        }
        payload.categoryId = args.categoryId
        if (args.content !== undefined) payload.content = args.content
      } else {
        payload.itemType = args.itemType ?? 10
        if (args.description !== undefined) payload.description = args.description
        for (const key of ['priority', 'status', 'dueDate', 'labels']) {
          if (args[key] !== undefined) payload[key] = args[key]
        }
      }
      const record = await ops().create(args.kind, payload)
      exec?.signal?.throwIfAborted()
      return {
        kind: record.kind,
        ref: record.ref,
        title: record.item.title ?? args.title,
        code: record.item.code ?? '',
      }
    },
  })

  definitions.push({
    name: 'kjb_update',
    description:
      'Partially update one KJB requirement or document: only the fields you pass are sent. '
      + 'Documents accept changeNote, which KJB records in the document history. '
      + 'Read the record with kjb_get first; never update an id you have not resolved.',
    parameters: {
      type: 'object',
      properties: {
        ref: { type: 'string', description: 'Record reference: kjb:work-item/<id>, kjb:doc/<id>, or REQ-166.' },
        title: { type: 'string', description: 'New title.' },
        description: { type: 'string', description: 'New work-item description.' },
        content: { type: 'string', description: 'New document body; replaces the whole body.' },
        categoryId: { type: 'integer', description: 'New document category id.' },
        status: { type: 'integer', description: 'New status id from kjb_meta.' },
        priority: { type: 'integer', description: 'New priority id from kjb_meta.' },
        itemType: { type: 'integer', description: 'New work-item type id.' },
        owner: { type: 'string', description: 'New owner name.' },
        dueDate: { type: 'string', description: 'New due date, YYYY-MM-DD.' },
        changeNote: { type: 'string', description: 'Document change note recorded in KJB history.' },
      },
      required: ['ref'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['kind', 'ref', 'title'],
        properties: {
          kind: { type: 'string' },
          ref: { type: 'string' },
          title: { type: 'string' },
        },
      },
      render: (_args, value) => text(
        `已更新${value.kind === 'document' ? '文档' : '需求'}：${value.title}\n引用：${formatMention(value.ref, value.title)}`,
      ),
    },
    timeoutMs: 45_000,
    async execute(args, exec) {
      const { ref, ...fields } = args
      const changes = {}
      for (const [key, value] of Object.entries(fields)) {
        if (value !== undefined) changes[key] = value
      }
      if (Object.keys(changes).length === 0) throw new Error('没有需要更新的字段。')
      const record = await ops().resolve(ref)
      const updated = await ops().update(record.kind, record.item.id || ref, changes)
      exec?.signal?.throwIfAborted()
      return { kind: updated.kind, ref: updated.ref, title: updated.item.title ?? record.item.title ?? '' }
    },
  })

  return definitions
}
