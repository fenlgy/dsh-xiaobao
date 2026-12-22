/**
 * Normalization for KJB payloads.
 *
 * The open API's *envelopes* are fixed (`{ code, data }`, real HTTP status), but
 * the collection and record shapes inside `data` are not documented field by
 * field yet. This module is the single tolerant seam: it accepts the plausible
 * spellings (`list` / `items` / `records`, `pageNum` / `page` / `current`,
 * `owner` / `ownerName`, snake_case or camelCase) and returns one stable shape
 * for tools, the bridge and the UI. When the real responses are confirmed,
 * only this file needs to change.
 */

const collator = new Intl.Collator('zh-Hans-CN', { numeric: true, sensitivity: 'base' })

/** First own property present (not `undefined` / `null` / `''`) among `keys`. */
export function pick(source, keys, fallback) {
  if (source === null || typeof source !== 'object') return fallback
  for (const key of keys) {
    const value = source[key]
    if (value !== undefined && value !== null && value !== '') return value
  }
  return fallback
}

function asText(value) {
  if (value === undefined || value === null) return ''
  return typeof value === 'string' ? value : String(value)
}

function asNumber(value) {
  if (value === undefined || value === null || value === '') return undefined
  const n = Number(value)
  return Number.isFinite(n) ? n : undefined
}

function asArray(value) {
  if (Array.isArray(value)) return value
  if (typeof value === 'string' && value.trim() !== '') {
    // Labels are comma-separated in the create example, and sometimes a JSON
    // array that was not parsed by the server.
    const text = value.trim()
    if (text.startsWith('[')) {
      try {
        const parsed = JSON.parse(text)
        if (Array.isArray(parsed)) return parsed
      } catch {
        /* fall through to the comma split */
      }
    }
    return text.split(/[,，]/).map(part => part.trim()).filter(Boolean)
  }
  return []
}

/** Find the array of records inside a list payload. */
export function pageArray(data) {
  if (Array.isArray(data)) return data
  if (data === null || typeof data !== 'object') return []
  for (const key of ['list', 'items', 'records', 'rows', 'results', 'content']) {
    if (Array.isArray(data[key])) return data[key]
  }
  for (const key of ['data', 'page']) {
    if (Array.isArray(data[key])) return data[key]
    if (data[key] && typeof data[key] === 'object') {
      const nested = pageArray(data[key])
      if (nested.length > 0) return nested
    }
  }
  return []
}

/** Total record count of a list payload, when the server reports one. */
export function pageTotal(data, fallback) {
  if (data === null || typeof data !== 'object') return fallback
  const value = pick(data, ['total', 'totalCount', 'count', 'totalNum', 'totalElements'])
  if (value !== undefined) return asNumber(value) ?? fallback
  for (const key of ['page', 'pagination', 'pageInfo', 'data']) {
    if (data[key] && typeof data[key] === 'object') {
      const nested = pageTotal(data[key], undefined)
      if (nested !== undefined) return nested
    }
  }
  return fallback
}

/** Current page number of a list payload. */
export function pageNumber(data, fallback = 1) {
  if (data === null || typeof data !== 'object') return fallback
  const direct = pick(data, ['pageNum', 'pageNo', 'page', 'current', 'pageIndex'])
  if (direct !== undefined) return asNumber(direct) ?? fallback
  for (const key of ['pagination', 'pageInfo', 'data']) {
    if (data[key] && typeof data[key] === 'object') {
      const nested = pageNumber(data[key], undefined)
      if (nested !== undefined) return nested
    }
  }
  return fallback
}

/**
 * One work item (requirement, task or bug) in the shape the plugin uses.
 * Unknown fields are preserved on `raw` only when asked for, so tool output
 * stays small by default.
 */
export function normalizeWorkItem(raw, { withRaw = false } = {}) {
  const source = raw ?? {}
  const item = {
    id: asText(pick(source, ['id', 'itemId', 'workItemId', 'storyId'])),
    code: asText(pick(source, ['itemNo', 'code', 'itemCode', 'number', 'serialNo', 'key', 'reqCode'])),
    title: asText(pick(source, ['title', 'name', 'subject'])),
    description: asText(pick(source, ['description', 'content', 'detail', 'body'])),
    itemType: pick(source, ['itemType', 'type', 'workItemType'], null),
    itemTypeLabel: asText(pick(source, ['itemTypeLabel', 'itemTypeName', 'typeName'])),
    status: pick(source, ['status', 'statusId', 'state'], null),
    statusLabel: asText(pick(source, ['statusLabel', 'statusName', 'stateName'])),
    priority: pick(source, ['priority', 'priorityId'], null),
    priorityLabel: asText(pick(source, ['priorityLabel', 'priorityName'])),
    owner: asText(pick(source, ['assigneeName', 'owner', 'ownerName', 'assignee', 'handler', 'currentOwner'])),
    creator: asText(pick(source, ['reporterName', 'creator', 'creatorName', 'createdBy'])),
    labels: asArray(pick(source, ['labels', 'label', 'tags'], [])).map(asText).filter(Boolean),
    iteration: asText(pick(source, ['iterationName', 'iteration', 'iterationId'])),
    dueDate: asText(pick(source, ['dueDate', 'due', 'deadline', 'endDate'])),
    beginDate: asText(pick(source, ['beginDate', 'begin', 'startDate'])),
    parentId: asText(pick(source, ['parentId', 'parent_id'])),
    parentCode: asText(pick(source, ['parentNo', 'parentCode'])),
    parentTitle: asText(pick(source, ['parentTitle'])),
    statusCategory: pick(source, ['statusCategory'], null),
    module: asText(pick(source, ['moduleName', 'module'])),
    productLine: asText(pick(source, ['productLine'])),
    expectationStart: asText(pick(source, ['expectStartDate', 'expectStart'])),
    createdAt: asText(pick(source, ['createdAt', 'created', 'createTime', 'created_time', 'created_at'])),
    updatedAt: asText(pick(source, ['updatedAt', 'updated', 'modified', 'updateTime', 'modifiedTime', 'updated_at', 'modified_time'])),
    childCount: asNumber(pick(source, ['childCount'])),
    doneChildCount: asNumber(pick(source, ['doneChildCount'])),
  }
  if (Array.isArray(source.children) && source.children.length > 0) {
    item.children = source.children
      .filter(child => child !== null && typeof child === 'object')
      .map(child => normalizeWorkItem(child))
    // List payloads carry the counts without the rows; detail payloads carry
    // both, so derive the counts only when the server did not send them.
    item.childCount ??= item.children.length
    item.doneChildCount ??= item.children.filter(child => String(child.statusCategory) === '30').length
  }
  if (withRaw) item.raw = source
  return item
}

/** One PRD document. `content` is only present on the detail endpoint. */
export function normalizeDocument(raw, { withRaw = false } = {}) {
  const source = raw ?? {}
  const content = asText(pick(source, ['content', 'markdown', 'body', 'description', 'htmlContent', 'text']))
  const doc = {
    id: asText(pick(source, ['id', 'docId', 'documentId'])),
    title: asText(pick(source, ['title', 'name', 'subject'])),
    categoryId: pick(source, ['categoryId', 'category_id', 'category'], null),
    categoryName: asText(pick(source, ['categoryName', 'categoryTitle', 'categoryPath', 'folderName'])),
    // List rows omit `content` but include a plain-text summary.
    summary: asText(pick(source, ['summary', 'snippet', 'excerpt'], '')),
    status: pick(source, ['status', 'state', 'docStatus'], null),
    statusLabel: asText(pick(source, ['statusLabel', 'statusName', 'stateName'])),
    tags: asArray(pick(source, ['tags', 'label', 'labels'], [])).map(asText).filter(Boolean),
    creator: asText(pick(source, ['creator', 'creatorName', 'createdBy', 'author'])),
    createdAt: asText(pick(source, ['createdAt', 'created', 'createTime', 'created_time', 'created_at'])),
    updatedAt: asText(pick(source, ['updatedAt', 'updated', 'modified', 'updateTime', 'modifiedTime', 'updated_at', 'modified_time'])),
    changeNote: asText(pick(source, ['changeNote', 'versionNote', 'note'])),
    content,
  }
  if (withRaw) doc.raw = source
  return doc
}

/**
 * Normalize the separate `/doc-categories` list (`[{ id, name, parentId, … }]`).
 * The result uses the same `{ value, label }` shape as the dictionary rows.
 */
export function normalizeCategories(raw) {
  return normalizeDict(Array.isArray(raw) ? raw : pageArray(raw))
}

/**
 * Normalize a dictionary (`meta`) into four labeled arrays.
 * Accepts arrays of objects, `{ value, label }` pairs, or plain `{ 11: '待规划' }` maps.
 */
export function normalizeMeta(raw) {
  const source = raw ?? {}
  const itemTypes = normalizeDict(pick(source, ['itemTypes', 'types', 'workItemTypes', 'itemType'], []))
  // This deployment nests each type's statuses inside the type entry. Keep the
  // nesting (filters are per type) and also expose the union for simple views.
  for (const type of itemTypes) {
    const entry = Array.isArray(source.itemTypes)
      ? source.itemTypes.find(row => row !== null && typeof row === 'object'
        && String(pick(row, ['value', 'code', 'id', 'key']) ?? '') === String(type.value))
      : undefined
    const nested = entry === undefined
      ? undefined
      : pick(entry, ['statuses', 'statusList', 'states'], undefined)
    if (nested !== undefined) type.statuses = normalizeDict(nested)
  }
  const declared = normalizeDict(pick(source, ['statuses', 'status', 'workItemStatuses'], []))
  const union = new Map()
  for (const type of itemTypes) {
    for (const status of type.statuses ?? []) union.set(String(status.value), status)
  }
  for (const status of declared) union.set(String(status.value), status)
  return {
    itemTypes,
    statuses: [...union.values()],
    priorities: normalizeDict(pick(source, ['priorities', 'priority', 'workItemPriorities'], [])),
    categories: normalizeDict(pick(source, ['categories', 'docCategories', 'prdCategories', 'category'], [])),
  }
}

/**
 * Fill labels the API omits by joining the record with the dictionaries.
 * Statuses are per work-item type, so the item's own `itemType` selects the table.
 * @param {ReturnType<typeof normalizeWorkItem>} item
 * @param {ReturnType<typeof normalizeMeta>} meta
 */
export function enrichWorkItem(item, meta) {
  if (!meta) return item
  const type = (meta.itemTypes ?? []).find(row => String(row.value) === String(item.itemType))
  if (item.itemTypeLabel === '' && type !== undefined) item.itemTypeLabel = type.label
  if (item.statusLabel === '' && type?.statuses !== undefined) {
    const status = type.statuses.find(row => String(row.value) === String(item.status))
    if (status !== undefined) item.statusLabel = status.label
  }
  // Only a record whose type the dictionary does not know may use the union:
  // status ids overlap across types, so a union lookup would cross-label them.
  if (item.statusLabel === '' && type === undefined) {
    const status = (meta.statuses ?? []).find(row => String(row.value) === String(item.status))
    if (status !== undefined) item.statusLabel = status.label
  }
  if (item.priorityLabel === '' && item.priority !== null && item.priority !== undefined) {
    const priority = (meta.priorities ?? []).find(row => String(row.value) === String(item.priority))
    if (priority !== undefined) item.priorityLabel = priority.label
  }
  return item
}

function normalizeDict(value) {
  const rows = []
  if (Array.isArray(value)) {
    for (const entry of value) {
      if (entry === null || entry === undefined) continue
      if (typeof entry === 'string' || typeof entry === 'number') {
        rows.push({ value: entry, label: asText(entry) })
        continue
      }
      const rawValue = pick(entry, ['value', 'code', 'id', 'key', 'status', 'type'])
      const label = pick(entry, ['label', 'name', 'title', 'text', 'desc', 'description'])
      if (rawValue === undefined && label === undefined) continue
      rows.push({
        value: rawValue ?? label,
        label: asText(label ?? rawValue),
        color: asText(pick(entry, ['color', 'colour'])),
      })
    }
  } else if (value && typeof value === 'object') {
    for (const [key, label] of Object.entries(value)) {
      if (label && typeof label === 'object') {
        rows.push({
          value: pick(label, ['value', 'code', 'id'], key),
          label: asText(pick(label, ['label', 'name', 'title'], key)),
          color: asText(pick(label, ['color', 'colour'])),
        })
      } else {
        rows.push({ value: key, label: asText(label) })
      }
    }
  }
  return rows
}

/** Resolve a dictionary value to its label; falls back to the raw value text. */
export function dictLabel(rows, value) {
  if (value === undefined || value === null || value === '') return ''
  const hit = (rows ?? []).find(row => String(row.value) === String(value))
  return hit?.label ?? asText(value)
}

/** Resolve a label back to its dictionary value (used by UI filters). */
export function dictValue(rows, label) {
  const hit = (rows ?? []).find(row => row.label === label)
  return hit?.value
}

/**
 * A compact, bounded projection for search results and mention candidates.
 * @param {ReturnType<typeof normalizeWorkItem>} item
 * @param {number} [snippetLength]
 */
export function workItemSummary(item, snippetLength = 80) {
  return {
    ref: workItemRef(item),
    kind: 'work-item',
    id: item.id,
    code: item.code,
    title: item.title,
    status: item.status,
    statusLabel: item.statusLabel,
    priority: item.priority,
    priorityLabel: item.priorityLabel,
    itemType: item.itemType,
    itemTypeLabel: item.itemTypeLabel,
    statusCategory: item.statusCategory,
    owner: item.owner,
    creator: item.creator,
    iteration: item.iteration,
    dueDate: item.dueDate,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    parentId: item.parentId,
    parentCode: item.parentCode,
    parentTitle: item.parentTitle,
    childCount: item.childCount ?? 0,
    doneChildCount: item.doneChildCount ?? 0,
    snippet: truncate(item.description, snippetLength),
  }
}

/**
 * A compact, bounded projection for a document list row and mention candidate.
 * @param {ReturnType<typeof normalizeDocument>} doc
 */
export function documentSummary(doc, snippetLength = 80) {
  return {
    ref: documentRef(doc),
    kind: 'document',
    id: doc.id,
    title: doc.title,
    categoryId: doc.categoryId,
    categoryName: doc.categoryName,
    status: doc.status,
    statusLabel: doc.statusLabel,
    updatedAt: doc.updatedAt,
    snippet: truncate(doc.summary ? stripHtml(doc.summary) : stripMarkdown(doc.content), snippetLength),
  }
}

/** `kjb:work-item/<id>` — the stable half of a mention link. */
export function workItemRef(item) {
  return `kjb:work-item/${item.id || item.code}`
}

/** `kjb:doc/<id>` — the stable half of a mention link. */
export function documentRef(doc) {
  return `kjb:doc/${doc.id}`
}

/**
 * Parse a KJB reference from a mention link, a bare `kjb:` string, or a
 * `REQ-` / numeric code.
 * @param {string} text
 * @returns {{ kind: 'work-item' | 'document', id: string, ref: string } | undefined}
 */
export function parseKjbRef(text) {
  const value = String(text ?? '').trim()
  const direct = /^kjb:(work-item|doc|document|prd)\/([^\s)]+)$/i.exec(value)
  if (direct) {
    const kind = /doc|document|prd/i.test(direct[1]) ? 'document' : 'work-item'
    return { kind, id: direct[2], ref: `kjb:${kind === 'document' ? 'doc' : 'work-item'}/${direct[2]}` }
  }
  const code = /^([A-Za-z]{2,6}-\d+)$/.exec(value)
  if (code) return { kind: 'work-item', id: code[1], ref: `kjb:work-item/${code[1]}` }
  if (/^\d+$/.test(value)) return undefined
  return undefined
}

/** Build a canonical mention for a record. */
export function formatMention(ref, label) {
  const safeLabel = asText(label).replaceAll('[', '［').replaceAll(']', '］')
  return `@[${safeLabel}](${ref})`
}

/** Turn the API's HTML summary into a plain one-line snippet. */
function stripHtml(text) {
  return asText(text).replace(/<[^>]*>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/\s+/g, ' ').trim()
}

/** Drop leading Markdown syntax so a list row can show readable text. */
export function stripMarkdown(text) {
  return asText(text)
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/[*_`>#-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Cut at a word/character boundary and mark the truncation. */
export function truncate(text, max) {
  const value = asText(text)
  if (value.length <= max) return value
  return `${value.slice(0, Math.max(0, max - 1)).trimEnd()}…`
}

/** Sort records by most recently updated when the server does not. */
export function byUpdatedDesc(a, b) {
  const at = Date.parse(a.updatedAt || a.createdAt || '') || 0
  const bt = Date.parse(b.updatedAt || b.createdAt || '') || 0
  if (at !== bt) return bt - at
  return collator.compare(a.title, b.title)
}

/** Chinese-aware, case-insensitive substring match used for local filtering. */
export function matchesQuery(row, query) {
  const q = String(query ?? '').trim().toLowerCase()
  if (q === '') return true
  return [row.code, row.title, row.description, row.owner, row.statusLabel, row.priorityLabel, ...(row.labels ?? [])]
    .map(value => asText(value).toLowerCase())
    .some(value => value.includes(q))
}
