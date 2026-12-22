# KJB open API v1 — the contract this plugin builds on

The plugin talks to one HTTP API. This page records the contract as it was
handed to the plugin, and marks exactly which parts are still assumptions so a
future change stays local.

## Endpoints

| Method | Path | Purpose | Permission |
| --- | --- | --- | --- |
| GET | `/api/open/v1/meta` | Type / status / priority dictionaries | read |
| GET | `/api/open/v1/work-items` | Paged list, same params as the list page | read |
| GET | `/api/open/v1/work-items/{id}` | One record | read |
| POST | `/api/open/v1/work-items` | Create, returns id and code | read-write |
| PUT | `/api/open/v1/work-items/{id}` | Partial update | read-write |
| DELETE | `/api/open/v1/work-items/{id}` | Delete | read-write |
| GET | `/api/open/v1/doc-categories` | Document category list (get the id before creating) | document read |
| GET | `/api/open/v1/doc-documents` | Paged document list (no body, includes `categoryName`) | document read |
| GET | `/api/open/v1/doc-documents/{id}` | Document detail including body and `categoryName` | document read |
| POST | `/api/open/v1/doc-documents` | Create; `title` + `categoryId` required | document write |
| PUT | `/api/open/v1/doc-documents/{id}` | Partial update; `changeNote` goes to history | document write |
| DELETE | `/api/open/v1/doc-documents/{id}` | Delete | document write |

## Authentication

Every request carries `X-API-Key: <key>`. The key is created in KJB and has a
permission scope (read-only keys cannot write). The plugin never stores the key
in configuration: it reads the credential reference named by `apiKeyEnv`
(default `KJB_API_KEY`) on every request, so a rotated or revoked key applies
immediately.

## Envelope and error codes

Success is HTTP 200 with `{"code":200,"data":...}`. Failure uses the real HTTP
status and a body whose `code` equals that status:

| Status | Meaning |
| --- | --- |
| 400 | Bad request — missing field, wrong format, unknown type |
| 401 | Missing / invalid / disabled / expired key |
| 403 | This key lacks the required permission |
| 404 | Work item or document not found |
| 500 | Server-side failure |

`lib/api.js` maps these to stable codes (`bad_request`, `unauthorized`,
`forbidden`, `not_found`, `server_error`) and never echoes the key in a message.

## Field shapes — confirmed against a live deployment

The shapes below were confirmed by calling a real deployment (the Vite dev
server on `:5174` proxies `/api` to the backend). `lib/normalize.js` still
accepts several spellings, but these are the authoritative ones:

| Concept | Accepted keys |
| --- | --- |
| Collection | `list`, `items`, `records`, `rows`, `results`, `content` |
| Total / page | `total`, `totalCount`, `count`; `pageNum`, `pageNo`, `page`, `current` |
| Work item | `id`/`itemId`, `code`/`number`, `title`/`name`, `description`/`content`, `itemType`, `status`, `priority`, `owner`/`assignee`, `labels`/`tags`, `iterationName`, `dueDate`, `updatedAt`/`modified` |
| Document | `id`/`docId`, `title`/`name`, `categoryId`, `categoryName`, `status`, `tags`, `content`/`markdown`/`body`, `changeNote`, `updatedAt` |
| Dictionaries | arrays of `{value,label}` / `{code,name}` / `{id,title}`, or a plain map `{ "11": "待规划" }` |

### Confirmed details

- **List envelope**: `data = { list, total, pageNum, pageSize, totalPages }`.
  `itemType`, `status`, `priority`, `keyword`, `pageNum`, `pageSize` all filter.
- **Sorting**: `sortBy=createTime&desc=1` is the combination that works. The
  endpoint ignores `sortOrder=desc` and `order=desc`, and `sortBy=createTime`
  alone sorts **ascending**; the plugin therefore sends `sortBy` + `desc=1` and
  re-sorts the page as a stable tie-break.
- **Work-item record**: `id` (numeric, the only key the detail endpoint
  accepts), `itemNo` (`REQ-166`, `EPIC-3`…), `itemType`, `status`,
  `statusCategory`, `priority`, `title`, `description` (nullable),
  `assigneeName`, `reporterName`, `labels` (**comma-separated string**),
  `iterationName`, `dueDate`, `parentNo`, `parentTitle`, `createTime`,
  `updateTime`.
- **Dictionaries**: `data.itemTypes = [{ code, label, statuses: [{ code, label,
  category, categoryLabel }] }, …]` — **statuses are nested per work-item type**
  and the ids overlap across types (11 = 需求待规划, 21 = 任务待办). Always resolve
  a label through the record's own type. `data.priorities = [{code,label}]`.
- **Document categories**: `/meta` does not include categories. The separate
  `GET /doc-categories` returns an array `[{ id, name, parentId, docCount, … }]`;
  the plugin merges those into `meta.categories` (mapping `id`→`value`,
  `name`→`label`). A key without document read may receive 403 there; work-item
  dictionaries still load and the plugin falls back to categories seen on
  document rows / a manual category id.
- **Detail by human code is not supported**: `GET /work-items/REQ-166` answers
  HTTP 500. The plugin resolves a code by searching first and then fetching the
  numeric id.
- **Documents**: the list returns `content: null`, `summary`, and `categoryName`;
  the detail endpoint returns `content`. The plugin uses `summary` for list
  snippets and still accepts `markdown`/`body` as tolerances. A key without
  document read gets 403 (the server wording may be `该 API Key 没有 prd:read
  权限` or a document-scope message).

### Key permissions

Create the key with the scopes the plugin is meant to use:

| Scope | Enabled capability |
| --- | --- |
| work-item read | lists, search, `@` menu, `kjb_search` / `kjb_get` |
| work-item write | `kjb_create` / `kjb_update` for requirements |
| 文档读 | the 文档 tab, `/doc-categories`, and `kjb_search` document results |
| 文档写 | creating, updating and deleting documents |

A key without 文档读 still works for work items; the 文档 tab and the
connection test report KJB's own 403 message.

## Local mock

`scripts/mock-api/server.mjs` implements this contract in memory with sample
records, including 401/403/404/400 paths. It exists so the plugin, its tests and
its UI can be exercised without a real deployment:

```bash
KJB_API_KEY=dev-key node scripts/mock-api/server.mjs
# plugin config: baseUrl = http://127.0.0.1:8787
```

A key starting with `ro_` triggers the read-only 403 path; `KJB_REQUIRE_KEY=1`
makes a missing key a 401.
