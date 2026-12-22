/**
 * The operations layer: one implementation of every KJB action, shared by the
 * browser bridge, the agent tools and the page. Neither caller owns business
 * logic of its own, so the UI and the model cannot drift apart.
 */
import { KjbApiError } from './api.js'
import {
  documentRef,
  documentSummary,
  enrichWorkItem,
  normalizeCategories,
  normalizeDocument,
  normalizeMeta,
  normalizeWorkItem,
  pageArray,
  pageNumber,
  pageTotal,
  parseKjbRef,
  workItemRef,
  workItemSummary,
} from './normalize.js'

/**
 * List order requested from the API: newest created first. The endpoint takes
 * `sortBy=<field>&desc=1`; `sortOrder=desc` and `order=desc` are ignored.
 */
const LIST_SORT = { sortBy: 'createTime', desc: 1 }

/** Newest creation first, with the id as a stable tie-break. */
function byCreatedDesc(a, b) {
  const at = Date.parse(a.createdAt ?? '') || 0
  const bt = Date.parse(b.createdAt ?? '') || 0
  if (at !== bt) return bt - at
  return (Number(b.id) || 0) - (Number(a.id) || 0)
}

/** Largest document body returned to the model in one tool result. */
export const MAX_CONTENT_CHARS = 24000

/**
 * @param {object} options
 * @param {() => import('./api.js').KjbClient} options.getClient - Reads the
 *   current client so a settings change applies to the next call.
 * @param {() => Promise<{configured: boolean, baseUrl: string, apiKeyConfigured: boolean, apiKeySource?: string, masked?: string}>} options.status
 */
export function createOperations({ getClient, status }) {
  let metaCache
  let metaAt = 0
  const META_TTL_MS = 5 * 60 * 1000

  async function meta() {
    if (metaCache !== undefined && Date.now() - metaAt < META_TTL_MS) return metaCache
    const client = getClient()
    const [raw, categories] = await Promise.all([
      client.meta(),
      // `/meta` no longer carries document categories. A key without document
      // read still gets the work-item dictionaries, so a category failure must
      // not take the whole meta call down.
      client.listDocCategories().catch(() => undefined),
    ])
    const dict = normalizeMeta(raw)
    if (categories !== undefined) dict.categories = normalizeCategories(categories)
    metaCache = dict
    metaAt = Date.now()
    return metaCache
  }

  /** Dictionaries are optional enrichment: a failure must not hide records. */
  async function optionalMeta() {
    try {
      return await meta()
    } catch {
      return undefined
    }
  }

  async function list(kind, params = {}) {
    const client = getClient()
    if (kind === 'document') {
      const data = await client.listDocuments({
        pageNum: params.pageNum ?? 1,
        pageSize: params.pageSize ?? 20,
        keyword: params.keyword,
        categoryId: params.categoryId,
        ...LIST_SORT,
      })
      const rows = pageArray(data).map(row => normalizeDocument(row)).sort(byCreatedDesc)
      return {
        kind: 'document',
        items: rows.map(row => documentSummary(row)),
        total: pageTotal(data, rows.length),
        pageNum: pageNumber(data, Number(params.pageNum ?? 1)),
        pageSize: Number(params.pageSize ?? 20),
      }
    }
    const data = await client.listWorkItems({
      pageNum: params.pageNum ?? 1,
      pageSize: params.pageSize ?? 20,
      keyword: params.keyword,
      itemType: params.itemType,
      status: params.status,
      priority: params.priority,
      owner: params.owner,
      ...LIST_SORT,
    })
    const dict = await optionalMeta()
    const rows = pageArray(data).map(row => enrichWorkItem(normalizeWorkItem(row), dict)).sort(byCreatedDesc)
    return {
      kind: 'work-item',
      items: rows.map(row => workItemSummary(row)),
      total: pageTotal(data, rows.length),
      pageNum: pageNumber(data, Number(params.pageNum ?? 1)),
      pageSize: Number(params.pageSize ?? 20),
    }
  }

  async function get(kind, id) {
    const client = getClient()
    if (kind === 'document') {
      const doc = normalizeDocument(await client.getDocument(id), { withRaw: true })
      return { kind: 'document', ref: documentRef(doc), item: doc }
    }
    const dict = await optionalMeta()
    const item = enrichWorkItem(normalizeWorkItem(await client.getWorkItem(id), { withRaw: true }), dict)
    item.children = (item.children ?? []).map(child => enrichWorkItem(child, dict))
    return { kind: 'work-item', ref: workItemRef(item), item }
  }

  /**
   * Resolve any accepted reference spelling.
   * @param {string} ref - `kjb:work-item/166`, `kjb:doc/45`, or `REQ-166`.
   */
  async function resolve(ref) {
    const parsed = parseKjbRef(ref)
    if (parsed === undefined) {
      throw new KjbApiError(
        `无法识别的引用「${ref}」：请使用 kjb:work-item/<id>、kjb:doc/<id> 或需求编号（如 REQ-166）。`,
        { code: 'bad_request', status: 400 },
      )
    }
    // This API resolves records by numeric id only; a human code such as
    // REQ-166 has to be looked up first. Passing it through returns HTTP 500.
    if (parsed.kind === 'work-item' && !/^\d+$/.test(parsed.id)) {
      const page = await list('work-item', { keyword: parsed.id, pageNum: 1, pageSize: 30 })
      const wanted = parsed.id.toLowerCase()
      const hit = page.items.find(row => String(row.code).toLowerCase() === wanted)
      if (hit === undefined) {
        throw new KjbApiError(`KJB 里找不到编号为 ${parsed.id} 的需求，请用 kjb_search 搜索标题确认编号。`, {
          code: 'not_found',
          status: 404,
        })
      }
      return get('work-item', hit.id)
    }
    return get(parsed.kind, parsed.id)
  }

  /**
   * Probe the deployment for the settings dialog: dictionaries, one work-item
   * page and one document page, each reported separately so a permission gap
   * (for example a key without document read) is visible instead of generic.
   */
  async function test() {
    const started = Date.now()
    const probe = async (call) => {
      const at = Date.now()
      try {
        await call()
        return { ok: true, latencyMs: Date.now() - at }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        const status = error instanceof KjbApiError ? error.status : undefined
        return { ok: false, latencyMs: Date.now() - at, message, status }
      }
    }
    const [dict, items, docs] = await Promise.all([
      probe(() => getClient().meta()),
      probe(() => getClient().listWorkItems({ pageNum: 1, pageSize: 1 })),
      probe(() => getClient().listDocuments({ pageNum: 1, pageSize: 1 })),
    ])
    return {
      ok: dict.ok && items.ok,
      latencyMs: Date.now() - started,
      meta: dict,
      workItems: items,
      documents: docs,
    }
  }

  /**
   * Search both collections. One failed endpoint yields no rows for that kind
   * rather than emptying the menu.
   */
  async function search(query, limit = 8) {
    const trimmed = String(query ?? '').trim()
    const size = Math.min(20, Math.max(1, Number(limit) || 8))
    const [items, docs] = await Promise.allSettled([
      list('work-item', { keyword: trimmed, pageNum: 1, pageSize: size }),
      list('document', { keyword: trimmed, pageNum: 1, pageSize: size }),
    ])
    return {
      query: trimmed,
      workItems: items.status === 'fulfilled' ? items.value.items : [],
      documents: docs.status === 'fulfilled' ? docs.value.items : [],
      errors: [
        ...(items.status === 'rejected' ? [{ kind: 'work-item', message: messageOf(items.reason) }] : []),
        ...(docs.status === 'rejected' ? [{ kind: 'document', message: messageOf(docs.reason) }] : []),
      ],
    }
  }

  async function create(kind, payload) {
    const client = getClient()
    if (kind === 'document') {
      const doc = normalizeDocument(await client.createDocument(payload))
      return { kind: 'document', ref: documentRef(doc), item: doc }
    }
    const item = normalizeWorkItem(await client.createWorkItem(payload))
    return { kind: 'work-item', ref: workItemRef(item), item }
  }

  async function update(kind, id, payload) {
    const client = getClient()
    if (kind === 'document') {
      const doc = normalizeDocument(await client.updateDocument(id, payload))
      return { kind: 'document', ref: documentRef(doc), item: doc }
    }
    const item = normalizeWorkItem(await client.updateWorkItem(id, payload))
    return { kind: 'work-item', ref: workItemRef(item), item }
  }

  async function remove(kind, id) {
    const client = getClient()
    const result = kind === 'document' ? await client.deleteDocument(id) : await client.deleteWorkItem(id)
    return { kind, id, result }
  }

  /** Drop the cached dictionaries after a settings or server change. */
  function invalidate() {
    metaCache = undefined
    metaAt = 0
  }

  return { meta, list, get, resolve, search, create, update, remove, test, status, invalidate }
}

function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Coerce a browser or tool payload into the API's field names, dropping
 * unknown keys so a hand-written request cannot inject fields the server does
 * not expect.
 * @param {unknown} body
 */
export function workItemPayload(body) {
  const source = body && typeof body === 'object' ? body : {}
  const out = {}
  for (const key of ['title', 'description', 'itemType', 'status', 'priority', 'owner', 'dueDate', 'beginDate', 'expectStartDate', 'expectationStart', 'iterationName', 'parentId']) {
    if (source[key] !== undefined) out[key] = source[key]
  }
  // The API's own examples send labels as a comma-separated string.
  if (source.labels !== undefined) {
    out.labels = Array.isArray(source.labels) ? source.labels.join(',') : source.labels
  }
  if (typeof out.itemType === 'string' && /^\d+$/.test(out.itemType)) out.itemType = Number(out.itemType)
  for (const key of ['status', 'priority']) {
    if (typeof out[key] === 'string' && /^-?\d+$/.test(out[key])) out[key] = Number(out[key])
  }
  return out
}

/** Same coercion for documents. */
export function documentPayload(body) {
  const source = body && typeof body === 'object' ? body : {}
  const out = {}
  for (const key of ['title', 'categoryId', 'content', 'changeNote', 'tags', 'status']) {
    if (source[key] !== undefined) out[key] = source[key]
  }
  if (typeof out.categoryId === 'string' && /^\d+$/.test(out.categoryId)) out.categoryId = Number(out.categoryId)
  return out
}
