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
| GET | `/api/open/v1/prd-documents` | Paged document list (no body) | document read |
| GET | `/api/open/v1/prd-documents/{id}` | Document detail including body | document read |
| POST | `/api/open/v1/prd-documents` | Create; `title` + `categoryId` required | document write |
| PUT | `/api/open/v1/prd-documents/{id}` | Partial update; `changeNote` goes to history | document write |
| DELETE | `/api/open/v1/prd-documents/{id}` | Delete | document write |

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

## Field shapes — confirmed vs. assumed

Only the envelopes above are confirmed. The shapes *inside* `data` are handled
tolerantly in `lib/normalize.js`, which accepts these spellings today:

| Concept | Accepted keys |
| --- | --- |
| Collection | `list`, `items`, `records`, `rows`, `results`, `content` |
| Total / page | `total`, `totalCount`, `count`; `pageNum`, `pageNo`, `page`, `current` |
| Work item | `id`/`itemId`, `code`/`number`, `title`/`name`, `description`/`content`, `itemType`, `status`, `priority`, `owner`/`assignee`, `labels`/`tags`, `iterationName`, `dueDate`, `updatedAt`/`modified` |
| Document | `id`/`docId`, `title`/`name`, `categoryId`, `categoryName`, `status`, `tags`, `content`/`markdown`/`body`, `changeNote`, `updatedAt` |
| Dictionaries | arrays of `{value,label}` / `{code,name}` / `{id,title}`, or a plain map `{ "11": "待规划" }` |

**Open questions for the real server** (each changes only `lib/normalize.js`):

1. Exact list response wrapper (`{list,total,pageNum,pageSize}` vs `{records,...}`).
2. Whether list rows already include status/priority *labels* or only numeric codes.
3. Whether document detail returns Markdown (`content`) or HTML (`htmlContent`).
4. Whether work items carry a human code (`REQ-166`) on every endpoint.
5. Whether `POST` responses return the full record or only `{id, code}`.

Until these are confirmed, the plugin does not assume them: it shows the raw
value when a label is missing, and it never invents an id.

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
