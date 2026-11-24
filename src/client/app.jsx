import * as React from 'react'
import {
  Bug,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  CornerDownRight,
  FileText,
  Layers,
  Lightbulb,
  Loader2,
  Copy,
  MoreVertical,
  Pencil,
  Plus,
  AtSign,
  RefreshCw,
  Search,
  Settings2,
  SquareCheck,
  Trash2,
  XCircle,
} from 'lucide-react'
import { marked } from 'marked'
import DOMPurify from 'dompurify'
import { api, describeFailure, mentionFor, relativeTime } from './core.js'
import { cn } from './utils.js'
import { Button } from './components/ui/button.jsx'
import { Input } from './components/ui/input.jsx'
import { Textarea } from './components/ui/textarea.jsx'
import { Label } from './components/ui/label.jsx'
import { Checkbox } from './components/ui/checkbox.jsx'
import { Skeleton } from './components/ui/skeleton.jsx'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from './components/ui/select.jsx'
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from './components/ui/dialog.jsx'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from './components/ui/sheet.jsx'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from './components/ui/alert-dialog.jsx'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './components/ui/table.jsx'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './components/ui/dropdown-menu.jsx'

marked.use({ gfm: true, breaks: true })
// DOMPurify degrades to a no-op outside a DOM (Node tests), so guard the hook.
if (typeof DOMPurify.addHook === 'function') {
  DOMPurify.addHook('afterSanitizeAttributes', node => {
    if (node.tagName === 'A') {
      node.setAttribute('target', '_blank')
      node.setAttribute('rel', 'noopener noreferrer')
    }
  })
}

/**
 * Order one page of work items so every child follows its parent, with a
 * `depth` the row uses for indentation. Children stay hidden until their
 * parent is expanded; a child whose parent is filtered out or on another page
 * stays a root row, and the row itself links to the parent.
 */
function arrangeWorkItems(items, expanded) {
  const byId = new Map(items.map(item => [String(item.id), item]))
  const childrenOf = new Map()
  const roots = []
  for (const item of items) {
    const parentId = String(item.parentId ?? '')
    const hasParent = parentId !== '' && parentId !== '0' && byId.has(parentId)
    if (!hasParent) {
      roots.push(item)
      continue
    }
    if (!childrenOf.has(parentId)) childrenOf.set(parentId, [])
    childrenOf.get(parentId).push(item)
  }
  const ordered = []
  const seen = new Set()
  const walk = (item, depth, visible) => {
    const id = String(item.id)
    if (seen.has(id)) return
    seen.add(id)
    const children = childrenOf.get(id) ?? []
    if (visible) ordered.push({ ...item, depth, hasChildren: children.length > 0 })
    const open = expanded.has(id)
    for (const child of children) walk(child, depth + 1, visible && open)
  }
  for (const root of roots) walk(root, 0, true)
  // Defensive: never drop a row because a parent relationship looked cyclic.
  for (const item of items) walk(item, 0, true)
  return ordered
}

/** Rendered Markdown from KJB bodies, sanitized before it reaches the DOM. */
function Markdown({ text }) {
  const html = React.useMemo(
    () => DOMPurify.sanitize(marked.parse(String(text ?? '')), { USE_PROFILES: { html: true } }),
    [text],
  )
  return <div className="kjb-md" dangerouslySetInnerHTML={{ __html: html }} />
}

/** Radix Select cannot carry an empty string as an item value. */
const ALL = '__all__'
const PAGE_SIZE = 20

// ---- Coding-like presentation ---------------------------------------------

/** Colored type glyph shown before the title. */
function TypeIcon({ itemType }) {
  const spec = {
    10: { Icon: Lightbulb, color: 'var(--kjb-blue)' },
    20: { Icon: SquareCheck, color: 'var(--kjb-green)' },
    30: { Icon: Bug, color: 'var(--kjb-red)' },
    40: { Icon: Layers, color: 'var(--kjb-orange)' },
    50: { Icon: CornerDownRight, color: 'var(--color-muted-foreground)' },
  }[String(itemType)] ?? { Icon: ClipboardList, color: 'var(--color-muted-foreground)' }
  return <spec.Icon className="size-4 shrink-0" style={{ color: spec.color }} strokeWidth={1.8} />
}

/** Priority chip: urgent red, high orange, medium/low gray. */
function PriorityTag({ value, label }) {
  if (!label) return null
  const tone = String(value) === '1' ? 'red' : String(value) === '2' ? 'orange' : 'gray'
  return <span className={cn('kjb-tag', `kjb-tag-${tone}`)}>{label}</span>
}

/** Status chip: not-started blue, in-progress purple, done green, closed gray. */
function StatusTag({ label, value, category }) {
  if (!label) return null
  const closed = ['16', '24', '36', '44', '53'].includes(String(value))
  const tone = closed
    ? 'gray'
    : String(category) === '30'
      ? 'green'
      : String(category) === '20'
        ? 'purple'
        : String(category) === '10'
          ? 'blue'
          : /已完成|已通过|已修复/.test(label)
            ? 'green'
            : /进行中|开发中|测试中|评审中|修复中/.test(label)
              ? 'purple'
              : /已关闭|已拒绝|已取消/.test(label)
                ? 'gray'
                : 'blue'
  return <span className={cn('kjb-tag', `kjb-tag-${tone}`)}>{label}</span>
}

/** Deterministic avatar tint, like the Coding assignee bubbles. */
const AVATAR_COLORS = ['#f59e0b', '#2f6feb', '#7a5af8', '#12b76a', '#e05a00', '#0ea5e9', '#ec4899']
function Avatar({ name }) {
  if (!name) return null
  let hash = 0
  for (const char of String(name)) hash = (hash * 31 + char.codePointAt(0)) % 997
  return (
    <span className="kjb-avatar" style={{ background: AVATAR_COLORS[hash % AVATAR_COLORS.length] }}>
      {String(name).slice(0, 1)}
    </span>
  )
}

/** `2026/12/15` — date-only fields in the issue rail. */
function formatDate(value) {
  if (typeof value !== 'string' || value === '') return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  const pad = input => String(input).padStart(2, '0')
  return `${date.getFullYear()}/${pad(date.getMonth() + 1)}/${pad(date.getDate())}`
}

/** `2026/11/14 17:30` — the list timestamp format. */
function formatDateTime(value) {
  if (typeof value !== 'string' || value === '') return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  const pad = input => String(input).padStart(2, '0')
  return `${date.getFullYear()}/${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** Due date as a red badge, matching the issue list. */
function DueBadge({ value }) {
  if (!value) return null
  const date = new Date(value)
  const text = Number.isNaN(date.getTime())
    ? value
    : `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日截止`
  return <span className="kjb-due" data-overdue={date.getTime() < Date.now() ? 'true' : 'false'}>{text}</span>
}

/** Debounce a value; used by the search box. */
function useDebounced(value, delay = 250) {
  const [debounced, setDebounced] = React.useState(value)
  React.useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay)
    return () => clearTimeout(timer)
  }, [value, delay])
  return debounced
}

/** Filter chip: label + current value, styled like the Coding filter row. */
/** Row action menu: copy identity, quote, delete. */
function RowMenu({ row, t, onCopyCode, onCopyTitle, onQuote, onDelete }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={t('rowActions')} title={t('rowActions')}>
          <MoreVertical className="size-3.5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuItem onSelect={onCopyCode}>
          <Copy />
          {t('copyCode')}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={onCopyTitle}>
          <Copy />
          {t('copyTitle')}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={onQuote}>
          <AtSign />
          {t('quote')}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem destructive onSelect={onDelete}>
          <Trash2 />
          {t('delete')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function FilterChip({ label, value, allValue, onChange, disabled = false, children }) {
  return (
    <Select value={value === '' ? ALL : value} onValueChange={next => onChange(next === ALL ? '' : next)} disabled={disabled}>
      <SelectTrigger
        className="h-7 w-auto gap-1 rounded border-0 bg-[var(--kjb-chip)] px-2 text-[13px] shadow-none focus-visible:ring-1"
        aria-label={label}
      >
        <span className="text-[var(--color-muted-foreground)]">{label}</span>
        <SelectValue placeholder={allValue} />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>{allValue}</SelectItem>
        {children}
      </SelectContent>
    </Select>
  )
}

/** The management page, styled after the Coding.net issue list. */
export function KjbApp({ env }) {
  const { t, ctx } = env
  const [tab, setTab] = React.useState('work-item')
  const [query, setQuery] = React.useState('')
  const [type, setType] = React.useState('')
  const [status, setStatus] = React.useState('')
  const [category, setCategory] = React.useState('')
  const [page, setPage] = React.useState(1)
  const [reload, setReload] = React.useState(0)
  const [list, setList] = React.useState({ items: [], total: 0, pageNum: 1, loading: true, error: undefined })
  const [meta, setMeta] = React.useState({ itemTypes: [], statuses: [], priorities: [], categories: [] })
  const [seenCategories, setSeenCategories] = React.useState([])
  const [statusInfo, setStatusInfo] = React.useState(undefined)
  const [detail, setDetail] = React.useState(undefined)
  const [detailOpen, setDetailOpen] = React.useState(false)
  const [detailLoading, setDetailLoading] = React.useState(false)
  const [dialog, setDialog] = React.useState(undefined)
  const [deleteOpen, setDeleteOpen] = React.useState(false)
  const [deleteTarget, setDeleteTarget] = React.useState(undefined)
  const [toast, setToast] = React.useState(undefined)
  const [expanded, setExpanded] = React.useState(() => new Set())

  const keyword = useDebounced(query)
  const notify = React.useCallback((text, kind = 'ok') => setToast({ text, kind }), [])

  React.useEffect(() => {
    if (toast === undefined) return undefined
    const timer = setTimeout(() => setToast(undefined), 3200)
    return () => clearTimeout(timer)
  }, [toast])

  React.useEffect(() => {
    setPage(1)
  }, [tab, keyword, status, type, category])

  const refreshStatus = React.useCallback(async () => {
    try {
      const data = await api('/settings')
      setStatusInfo(data.status)
      return data.status
    } catch (error) {
      setStatusInfo({ configured: false, error: describeFailure(error, t) })
      return undefined
    }
  }, [t])

  React.useEffect(() => {
    let cancelled = false
    void refreshStatus().then(async info => {
      if (cancelled || info === undefined || info.configured !== true) return
      try {
        const dict = await api('/meta')
        if (!cancelled) setMeta(dict)
      } catch {
        /* dictionaries are optional: the table still lists records */
      }
    })
    return () => {
      cancelled = true
    }
  }, [refreshStatus, reload])

  const configured = statusInfo?.configured === true

  React.useEffect(() => {
    if (!configured) return undefined
    let cancelled = false
    setList(current => ({ ...current, loading: true, error: undefined }))
    const params = {
      pageNum: page,
      pageSize: PAGE_SIZE,
      keyword: keyword.trim() === '' ? undefined : keyword.trim(),
      itemType: tab === 'work-item' && type !== '' ? type : undefined,
      status: tab === 'work-item' && status !== '' ? status : undefined,
      categoryId: tab === 'document' && category !== '' ? category : undefined,
    }
    api(`/items/${tab}`, { query: params })
      .then(data => {
        if (cancelled) return
        setList({ items: data.items, total: data.total, pageNum: data.pageNum ?? page, loading: false, error: undefined })
      })
      .catch(error => {
        if (cancelled) return
        setList(current => ({ ...current, items: [], loading: false, error: describeFailure(error, t) }))
      })
    return () => {
      cancelled = true
    }
  }, [configured, tab, keyword, status, type, category, page, reload, t])

  React.useEffect(() => {
    if (tab !== 'document') return
    const known = new Map(seenCategories.map(row => [String(row.value), row]))
    for (const row of list.items) {
      if (row.categoryId === undefined || row.categoryId === null) continue
      if (!known.has(String(row.categoryId))) {
        known.set(String(row.categoryId), { value: row.categoryId, label: row.categoryName || String(row.categoryId) })
      }
    }
    const next = [...known.values()]
    if (next.length !== seenCategories.length) setSeenCategories(next)
  }, [tab, list.items, seenCategories])

  const typeRow = meta.itemTypes.find(row => String(row.value) === type)
  const statusOptions = type === '' ? meta.statuses : (typeRow?.statuses ?? meta.statuses)
  const categories = meta.categories.length > 0 ? meta.categories : seenCategories
  const totalPages = Math.max(1, Math.ceil(list.total / PAGE_SIZE))
  const activeFilters = [status, type, category].filter(value => value !== '').length

  const openRecord = React.useCallback(async row => {
    setDetailOpen(true)
    setDetailLoading(true)
    setDetail({ kind: row.kind, id: row.id, title: row.title })
    try {
      setDetail(await api(`/items/${row.kind}/${encodeURIComponent(row.id)}`))
    } catch (error) {
      notify(describeFailure(error, t), 'error')
      setDetailOpen(false)
    } finally {
      setDetailLoading(false)
    }
  }, [notify, t])

  const quote = React.useCallback(row => {
    const text = mentionFor(row.kind, row.id, row.title)
    try {
      // Injected at the plugin level; `get` keeps the failure readable if a
      // deployment ever mounts this page without the workspace service.
      const workspace = ctx.uiWorkspace ?? ctx.get?.('uiWorkspace')
      if (workspace === undefined) throw new Error(t('quoteUnavailable'))
      workspace.startSession(undefined, { prompt: `${text} `, whenDraftExists: 'append' })
      notify(t('quoted'))
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error), 'error')
    }
  }, [ctx, notify, t])

  const submitRecord = React.useCallback(async values => {
    if (dialog?.mode === 'create') {
      const data = await api(`/items/${tab}`, { method: 'POST', body: values })
      setDialog(undefined)
      notify(t('created'))
      setReload(value => value + 1)
      setDetailOpen(true)
      setDetail(data)
    } else {
      const kind = detail?.kind ?? tab
      const id = detail?.item?.id
      const data = await api(`/items/${kind}/${encodeURIComponent(id)}`, { method: 'PUT', body: values })
      setDialog(undefined)
      notify(t('updated'))
      setDetail(data)
      setReload(value => value + 1)
    }
  }, [dialog, tab, detail, notify, t])

  const patchRecord = React.useCallback(async fields => {
    const record = detail
    if (record === undefined) throw new Error('没有打开任何记录')
    const data = await api(`/items/${record.kind}/${encodeURIComponent(record.item.id)}`, { method: 'PUT', body: fields })
    setDetail(data)
    setReload(value => value + 1)
  }, [detail])

  const requestDelete = React.useCallback(record => {
    setDeleteTarget(record)
    setDeleteOpen(true)
  }, [])

  const removeRecord = React.useCallback(async () => {
    const record = deleteTarget
    if (record === undefined) return
    try {
      await api(`/items/${record.kind}/${encodeURIComponent(record.id)}`, { method: 'DELETE' })
      setDeleteOpen(false)
      setDeleteTarget(undefined)
      if (detail !== undefined && String(detail.item.id) === String(record.id)) {
        setDetailOpen(false)
        setDetail(undefined)
      }
      notify(t('deleted'))
      setReload(value => value + 1)
    } catch (error) {
      notify(describeFailure(error, t), 'error')
    }
  }, [deleteTarget, detail, notify, t])

  const copy = React.useCallback(async text => {
    try {
      await navigator.clipboard.writeText(String(text ?? ''))
      notify(t('copied'))
    } catch {
      notify(t('copyFailed'), 'error')
    }
  }, [notify, t])

  const saveSettings = React.useCallback(async values => {
    await api('/settings', { method: 'PUT', body: values })
    setDialog(undefined)
    notify(t('settingsSaved'))
    await refreshStatus()
    setReload(value => value + 1)
  }, [notify, refreshStatus, t])

  const toggleExpanded = React.useCallback(id => {
    setExpanded(current => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])

  const rows = React.useMemo(
    () => (tab === 'work-item' ? arrangeWorkItems(list.items, expanded) : list.items),
    [tab, list.items, expanded],
  )

  return (
    <div className="kjb-root">
      {/* Top navigation: white bar, underline tabs, dark primary action. */}
      <div className="flex items-center gap-6 border-b border-border bg-card px-6">
        <nav className="flex items-center gap-5">
          {[['work-item', t('tabWorkItems')], ['document', t('tabDocuments')]].map(([key, label]) => (
            <button
              key={key}
              type="button"
              className="kjb-nav-tab"
              data-active={tab === key ? 'true' : 'false'}
              onClick={() => setTab(key)}
            >
              {label}
            </button>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-2">
          <span className="mr-1 hidden text-xs text-[var(--color-muted-foreground)] sm:inline">
            {configured ? (statusInfo.baseUrl || '') : t('notConfigured')}
          </span>
          <Button variant="ghost" size="icon" title={t('refresh')} aria-label={t('refresh')} onClick={() => setReload(value => value + 1)}>
            <RefreshCw />
          </Button>
          <Button variant="ghost" size="icon" title={t('settingsTitle')} aria-label={t('settingsTitle')} onClick={() => setDialog({ mode: 'settings' })}>
            <Settings2 />
          </Button>
          <Button className="h-8 gap-1 px-3" disabled={!configured} onClick={() => setDialog({ mode: 'create' })}>
            <Plus />
            {t('create')}
          </Button>
        </div>
      </div>

      {/* Sub header: view title on the left, search on the right. */}
      <div className="flex items-center gap-3 bg-card px-6 pt-4">
        <h1 className="text-base font-semibold leading-6">
          {tab === 'work-item' ? t('scopeAllOpen') : t('scopeAllDocuments')}
        </h1>
        <span className="text-xs text-[var(--color-muted-foreground)]">{t('sortByCreated')}</span>
        <div className="ml-auto w-[240px]">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-[var(--color-muted-foreground)]" />
            <Input
              value={query}
              onChange={event => setQuery(event.target.value)}
              placeholder={t('searchPlaceholder')}
              aria-label={t('searchPlaceholder')}
              className="h-8 rounded pl-8"
            />
          </div>
        </div>
      </div>

      {/* Filter chips. */}
      <div className="flex flex-wrap items-center gap-2 bg-card px-6 py-3">
        <span className="kjb-chip-btn" data-accent="true">
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.2" aria-hidden="true">
            <path d="M1.5 2.5h9M3 6h6M4.5 9.5h3" strokeLinecap="round" />
          </svg>
          {t('filterCount', { count: activeFilters })}
        </span>
        {tab === 'work-item' ? (
          <>
            <FilterChip label={t('filterType')} value={type} allValue={t('filterTypeAll')} onChange={setType}>
              {meta.itemTypes.map(row => (
                <SelectItem key={String(row.value)} value={String(row.value)}>{row.label}</SelectItem>
              ))}
            </FilterChip>
            <FilterChip label={t('filterStatus')} value={status} allValue={t('filterStatusAll')} onChange={setStatus} disabled={statusOptions.length === 0}>
              {statusOptions.map(row => (
                <SelectItem key={String(row.value)} value={String(row.value)}>{row.label}</SelectItem>
              ))}
            </FilterChip>
          </>
        ) : (
          <FilterChip label={t('filterCategory')} value={category} allValue={t('filterCategoryAll')} onChange={setCategory} disabled={categories.length === 0}>
            {categories.map(row => (
              <SelectItem key={String(row.value)} value={String(row.value)}>{row.label}</SelectItem>
            ))}
          </FilterChip>
        )}
      </div>

      {/* Table surface. */}
      <div className="mx-6 mb-0 flex min-h-0 flex-1 flex-col overflow-hidden rounded-t-lg border border-b-0 border-border bg-card">
        <div className="min-h-0 flex-1 overflow-auto">
          {configured === false && statusInfo !== undefined ? (
            <SetupCard t={t} statusInfo={statusInfo} onOpenSettings={() => setDialog({ mode: 'settings' })} />
          ) : list.error !== undefined ? (
            <div className="m-4 rounded border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">{list.error}</div>
          ) : list.loading && rows.length === 0 ? (
            <div className="flex flex-col gap-2 p-4">
              {Array.from({ length: 8 }, (_, index) => <Skeleton key={index} className="h-12 w-full" />)}
            </div>
          ) : rows.length === 0 ? (
            <div className="flex h-56 flex-col items-center justify-center gap-2 text-xs text-[var(--color-muted-foreground)]">
              {tab === 'document' ? <FileText className="size-7" /> : <ClipboardList className="size-7" />}
              <span>{keyword.trim() === '' ? t('emptyList') : t('emptySearch')}</span>
            </div>
          ) : (
            <Table className="kjb-list-table">
              <TableHeader className="sticky top-0 z-10 bg-card">
                <TableRow className="hover:bg-transparent">
                  <TableHead className="kjb-table-head h-9 w-[40px] pl-3" />
                  <TableHead className="kjb-table-head h-9 w-[96px]">{tab === 'work-item' ? t('colCode') : t('colDocId')}</TableHead>
                  <TableHead className="kjb-table-head h-9">{t('colTitle')}</TableHead>
                  {tab === 'work-item' ? (
                    <>
                      <TableHead className="kjb-table-head h-9 w-[84px]">{t('colPriority')}</TableHead>
                      <TableHead className="kjb-table-head h-9 w-[96px]">{t('colStatus')}</TableHead>
                      <TableHead className="kjb-table-head h-9 w-[120px]">{t('colOwner')}</TableHead>
                      <TableHead className="kjb-table-head hidden h-9 w-[120px] xl:table-cell">{t('colCreator')}</TableHead>
                      <TableHead className="kjb-table-head hidden h-9 w-[130px] lg:table-cell">{t('colIteration')}</TableHead>
                      <TableHead className="kjb-table-head hidden h-9 w-[176px] md:table-cell">{t('colDue')}</TableHead>
                      <TableHead className="kjb-table-head hidden h-9 w-[140px] 2xl:table-cell">{t('colCreated')}</TableHead>
                      <TableHead className="kjb-table-head h-9 w-[140px]">{t('colUpdated')}</TableHead>
                    </>
                  ) : (
                    <>
                      <TableHead className="kjb-table-head h-9 w-[120px]">{t('colCategory')}</TableHead>
                      <TableHead className="kjb-table-head h-9 w-[96px]">{t('colStatus')}</TableHead>
                      <TableHead className="kjb-table-head hidden h-9 w-[110px] md:table-cell">{t('colCreator')}</TableHead>
                      <TableHead className="kjb-table-head h-9 w-[140px]">{t('colUpdated')}</TableHead>
                    </>
                  )}
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map(row => (
                  <TableRow
                    key={`${row.kind}:${row.id}`}
                    className="kjb-table-row cursor-pointer"
                    data-selected={detail?.kind === row.kind && String(detail?.id) === String(row.id) ? 'true' : 'false'}
                    onClick={() => void openRecord(row)}
                  >
                    <TableCell className="kjb-row-menu w-[40px] pl-3 pr-0" onClick={event => event.stopPropagation()}>
                      <RowMenu
                        row={row}
                        t={t}
                        onCopyCode={() => void copy(row.code || `#${row.id}`)}
                        onCopyTitle={() => void copy(row.title)}
                        onQuote={() => quote(row)}
                        onDelete={() => requestDelete({ kind: row.kind, id: row.id, title: row.title })}
                      />
                    </TableCell>
                    <TableCell className="kjb-id" title={`#${row.id}`}>
                      {row.code || `#${row.id}`}
                    </TableCell>
                    <TableCell>
                      <div className="flex min-w-0 items-center gap-2" style={{ paddingLeft: (row.depth ?? 0) * 20 }}>
                        {row.depth > 0 ? (
                          <CornerDownRight className="size-3.5 shrink-0 text-[var(--color-muted-foreground)]" aria-hidden="true" />
                        ) : null}
                        {tab === 'work-item' && row.hasChildren ? (
                          <button
                            type="button"
                            className="kjb-tree-toggle"
                            aria-expanded={expanded.has(String(row.id)) ? 'true' : 'false'}
                            aria-label={expanded.has(String(row.id)) ? t('collapseChildren') : t('expandChildren')}
                            onClick={event => {
                              event.stopPropagation()
                              toggleExpanded(String(row.id))
                            }}
                          >
                            <ChevronRight
                              className={cn('size-4 transition-transform', expanded.has(String(row.id)) && 'rotate-90')}
                            />
                          </button>
                        ) : tab === 'work-item' ? (
                          <span className="kjb-tree-spacer" aria-hidden="true" />
                        ) : null}
                        <TypeIcon itemType={row.itemType} />
                        <span className="truncate text-[13px] font-medium">{row.title}</span>
                        {Number(row.childCount) > 0 ? (
                          <span className="kjb-tag kjb-tag-gray shrink-0" title={t('childItems')}>
                            {t('childCount', { done: row.doneChildCount ?? 0, total: row.childCount })}
                          </span>
                        ) : null}
                        {Number(row.parentId) > 0 && !row.depth ? (
                          <button
                            type="button"
                            className="kjb-parent-link shrink-0"
                            title={row.parentTitle || undefined}
                            onClick={event => {
                              event.stopPropagation()
                              void openRecord({ kind: 'work-item', id: row.parentId, title: row.parentTitle || '' })
                            }}
                          >
                            {t('parentChip', { code: row.parentCode || `#${row.parentId}` })}
                          </button>
                        ) : null}
                      </div>
                    </TableCell>
                    {tab === 'work-item' ? (
                      <>
                        <TableCell><PriorityTag value={row.priority} label={row.priorityLabel} /></TableCell>
                        <TableCell><StatusTag label={row.statusLabel} value={row.status} category={row.statusCategory} /></TableCell>
                        <TableCell>
                          {row.owner
                            ? <span className="flex items-center gap-1.5 whitespace-nowrap text-[13px]"><Avatar name={row.owner} />{row.owner}</span>
                            : <span className="text-xs text-[var(--color-muted-foreground)]">—</span>}
                        </TableCell>
                        <TableCell className="hidden xl:table-cell">
                          {row.creator
                            ? <span className="flex items-center gap-1.5 whitespace-nowrap text-[13px]"><Avatar name={row.creator} />{row.creator}</span>
                            : <span className="text-xs text-[var(--color-muted-foreground)]">—</span>}
                        </TableCell>
                        <TableCell className="hidden lg:table-cell text-[13px] text-[var(--color-muted-foreground)]">
                          <span className="block truncate" title={row.iteration || undefined}>{row.iteration || '—'}</span>
                        </TableCell>
                        <TableCell className="hidden md:table-cell">
                          {row.dueDate ? <DueBadge value={row.dueDate} /> : null}
                        </TableCell>
                        <TableCell className="kjb-time hidden 2xl:table-cell">{formatDateTime(row.createdAt)}</TableCell>
                        <TableCell className="kjb-time">{formatDateTime(row.updatedAt) || relativeTime(row.updatedAt)}</TableCell>
                      </>
                    ) : (
                      <>
                        <TableCell className="text-[13px] text-[var(--color-muted-foreground)]">{row.categoryName || '—'}</TableCell>
                        <TableCell><StatusTag label={row.statusLabel} value={row.status} category={row.statusCategory} /></TableCell>
                        <TableCell className="hidden md:table-cell">
                          {row.creator
                            ? <span className="flex items-center gap-1.5 whitespace-nowrap text-[13px]"><Avatar name={row.creator} />{row.creator}</span>
                            : <span className="text-xs text-[var(--color-muted-foreground)]">—</span>}
                        </TableCell>
                        <TableCell className="kjb-time">{formatDateTime(row.updatedAt) || relativeTime(row.updatedAt)}</TableCell>
                      </>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </div>

        <footer className="flex shrink-0 items-center gap-2 border-t border-border px-6 py-2 text-xs text-[var(--color-muted-foreground)]">
          <span>{t('totalCount', { count: list.total })}</span>
          <div className="ml-auto flex items-center gap-1">
            <Button variant="ghost" size="icon-sm" disabled={page <= 1 || list.loading} aria-label={t('prev')} onClick={() => setPage(value => Math.max(1, value - 1))}>
              <ChevronLeft className="size-3.5" />
            </Button>
            <span>{t('pageOf', { page: list.pageNum ?? page, total: totalPages })}</span>
            <Button variant="ghost" size="icon-sm" disabled={page >= totalPages || list.loading} aria-label={t('next')} onClick={() => setPage(value => Math.min(totalPages, value + 1))}>
              <ChevronRight className="size-3.5" />
            </Button>
          </div>
        </footer>
      </div>

      <Sheet open={detailOpen} onOpenChange={setDetailOpen}>
        <SheetContent className="w-[min(1080px,94vw)] p-0">
          {detailLoading ? (
            <div className="flex flex-col gap-3 p-6">
              <SheetTitle className="sr-only">{t('loading')}</SheetTitle>
              <SheetDescription className="sr-only">{t('loading')}</SheetDescription>
              <Skeleton className="h-7 w-2/3" />
              <Skeleton className="h-4 w-1/3" />
              <Skeleton className="h-40 w-full" />
            </div>
          ) : detail === undefined ? (
            <>
              <SheetTitle className="sr-only">{t('loading')}</SheetTitle>
              <SheetDescription className="sr-only">{t('loading')}</SheetDescription>
            </>
          ) : (
            <IssueDetail
              record={detail}
              meta={meta}
              t={t}
              onQuote={() => quote({ kind: detail.kind, id: detail.item.id, title: detail.item.title })}
              onPatch={patchRecord}
              onDelete={() => requestDelete({ kind: detail.kind, id: detail.item.id, title: detail.item.title })}
              onError={message => notify(message, 'error')}
            />
          )}
        </SheetContent>
      </Sheet>

      {dialog?.mode === 'create' || dialog?.mode === 'edit' ? (
        <RecordDialog
          key={`${dialog.mode}:${detail?.item?.id ?? 'new'}`}
          mode={dialog.mode}
          kind={dialog.mode === 'edit' ? (detail?.kind ?? tab) : tab}
          record={dialog.mode === 'edit' ? detail?.item : undefined}
          meta={meta}
          categories={categories}
          defaultItemType={type === '' ? undefined : type}
          t={t}
          onClose={() => setDialog(undefined)}
          onSubmit={submitRecord}
        />
      ) : null}

      {dialog?.mode === 'settings' ? (
        <SettingsDialog status={statusInfo ?? {}} t={t} onClose={() => setDialog(undefined)} onSave={saveSettings} />
      ) : null}

      <AlertDialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <AlertDialogContent>
          <AlertDialogTitle>{t('delete')}</AlertDialogTitle>
          <AlertDialogDescription>{t('confirmDelete', { title: deleteTarget?.title ?? detail?.item?.title ?? '' })}</AlertDialogDescription>
          <div className="mt-2 flex justify-end gap-2">
            <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
            <AlertDialogAction className="bg-destructive text-white hover:bg-destructive/90" onClick={() => void removeRecord()}>
              {t('delete')}
            </AlertDialogAction>
          </div>
        </AlertDialogContent>
      </AlertDialog>

      {toast === undefined ? null : (
        <div
          className={cn(
            'kjb-portal fixed bottom-8 left-1/2 z-[90] flex -translate-x-1/2 items-center gap-2 rounded-full border border-border px-4 py-2 text-xs shadow-lg',
            'bg-popover text-foreground',
            toast.kind === 'error' && 'text-destructive',
          )}
          role="status"
        >
          {toast.kind === 'error' ? <XCircle className="size-3.5" /> : <CheckCircle2 className="size-3.5" />}
          {toast.text}
        </div>
      )}
    </div>
  )
}

/** Issue panel: inline description editing plus auto-saving fields on the right. */
function IssueDetail({ record, meta, t, onQuote, onPatch, onDelete, onError }) {
  const item = record.item
  const isDocument = record.kind === 'document'
  const body = isDocument ? item.content : item.description
  const children = item.children ?? []
  const done = children.filter(child => String(child.statusCategory) === '30'
    || /已完成|已修复|已通过/.test(child.statusLabel ?? '')).length
  const percent = children.length === 0 ? 0 : Math.round((done / children.length) * 100)

  const [editing, setEditing] = React.useState(false)
  const [draft, setDraft] = React.useState(body ?? '')
  const tagValues = isDocument ? (item.tags ?? []) : (item.labels ?? [])
  const [owner, setOwner] = React.useState(item.owner ?? '')
  const [labels, setLabels] = React.useState(tagValues.join(','))
  const [saving, setSaving] = React.useState(false)
  const [saved, setSaved] = React.useState(false)

  React.useEffect(() => {
    if (!editing) setDraft(body ?? '')
  }, [body, editing])
  React.useEffect(() => {
    setOwner(item.owner ?? '')
    setLabels((isDocument ? (item.tags ?? []) : (item.labels ?? [])).join(','))
  }, [item.id, item.owner, item.labels, item.tags, isDocument])

  const save = async fields => {
    setSaving(true)
    try {
      await onPatch(fields)
      setSaved(true)
      setTimeout(() => setSaved(false), 1600)
      return true
    } catch (error) {
      onError(error instanceof Error ? error.message : String(error))
      return false
    } finally {
      setSaving(false)
    }
  }

  const typeRow = meta?.itemTypes?.find(row => String(row.value) === String(item.itemType))
  const statusOptions = typeRow?.statuses ?? meta?.statuses ?? []
  const priorityOptions = meta?.priorities ?? []

  const railRow = (label, value) => (
    <div className="flex flex-col gap-1 border-b border-border py-3 last:border-b-0">
      <span className="text-xs text-[var(--color-muted-foreground)]">{label}</span>
      <div className="min-w-0 text-[13px]">{value}</div>
    </div>
  )

  const labelList = labels.split(/[,，]/).map(part => part.trim()).filter(Boolean)

  return (
    <div className="flex h-full min-h-0 flex-col">
      <SheetHeader className="border-b border-border px-6 py-4 pr-14">
        <div className="flex items-center gap-2 text-xs text-[var(--color-muted-foreground)]">
          <TypeIcon itemType={item.itemType} />
          <span className="kjb-id" title={`#${item.id}`}>{item.code || `#${item.id}`}</span>
          <span>·</span>
          <span>{item.itemTypeLabel || (isDocument ? t('tabDocuments') : '')}</span>
          {saving ? <Loader2 className="ml-2 size-3.5 animate-spin" /> : saved ? <span className="ml-2 text-[var(--kjb-green)]">{t('savedHint')}</span> : null}
        </div>
        <SheetTitle className="text-lg leading-7">{item.title}</SheetTitle>
        <SheetDescription className="sr-only">{item.title}</SheetDescription>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => setEditing(value => !value)}>
            <Pencil />{t('editDescription')}
          </Button>
          <Button size="sm" variant="outline" onClick={onQuote}><AtSign />{t('quote')}</Button>
          <Button size="sm" variant="ghost" className="text-[var(--kjb-red)]" onClick={onDelete}><Trash2 />{t('delete')}</Button>
        </div>
      </SheetHeader>

      <div className="flex min-h-0 flex-1">
        <div className="min-w-0 flex-1 overflow-auto px-6 py-5">
          {editing ? (
            <div className="flex flex-col gap-2">
              <Textarea value={draft} onChange={event => setDraft(event.target.value)} className="min-h-44 text-[13px] leading-7" autoFocus />
              <div className="flex items-center gap-2">
                <Button size="sm" onClick={async () => {
                  const ok = await save(isDocument ? { content: draft } : { description: draft })
                  if (ok) setEditing(false)
                }}>
                  {t('save')}
                </Button>
                <Button size="sm" variant="outline" onClick={() => { setDraft(body ?? ''); setEditing(false) }}>{t('cancel')}</Button>
              </div>
            </div>
          ) : body ? (
            <Markdown text={body} />
          ) : (
            <button
              type="button"
              className="kjb-empty-desc"
              onClick={() => setEditing(true)}
            >
              <Pencil className="size-4" />
              {t('noContentClickEdit')}
            </button>
          )}

          {children.length > 0 ? (
            <section className="mt-8 border-t border-border pt-5">
              <div className="flex items-center gap-3">
                <h3 className="text-[13px] font-semibold">{t('childItems')}</h3>
                <div className="ml-auto flex w-[260px] items-center gap-2">
                  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--kjb-chip)]">
                    <div className="h-full rounded-full bg-[var(--kjb-blue)]" style={{ width: `${percent}%` }} />
                  </div>
                  <span className="shrink-0 text-xs text-[var(--color-muted-foreground)]">
                    {t('childProgress', { done, total: children.length })}
                  </span>
                </div>
              </div>
              <ul className="mt-2 divide-y divide-border">
                {children.map(child => (
                  <li key={child.id} className="flex items-center gap-2 py-2">
                    <TypeIcon itemType={child.itemType} />
                    <span className="kjb-id w-[76px] shrink-0">{child.code || `#${child.id}`}</span>
                    <span className="min-w-0 flex-1 truncate text-[13px]">{child.title}</span>
                    <PriorityTag value={child.priority} label={child.priorityLabel} />
                    <StatusTag label={child.statusLabel} value={child.status} category={child.statusCategory} />
                    {child.owner ? <Avatar name={child.owner} /> : null}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>

        <aside className="w-[268px] shrink-0 overflow-auto border-l border-border px-5 py-2">
          {railRow(t('fieldStatus'),
            <Select value={String(item.status ?? '')} onValueChange={value => void save({ status: Number(value) })}>
              <SelectTrigger className="h-7 w-auto gap-1 rounded border-0 bg-transparent p-0 text-[13px] shadow-none hover:bg-transparent focus-visible:ring-0">
                <StatusTag label={item.statusLabel} value={item.status} category={item.statusCategory} />
              </SelectTrigger>
              <SelectContent>
                {statusOptions.map(row => (
                  <SelectItem key={String(row.value)} value={String(row.value)}>{row.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>)}

          {railRow(t('fieldOwner'),
            <div className="flex items-center gap-1.5">
              <Avatar name={owner || item.owner} />
              <input
                className="kjb-rail-input"
                value={owner}
                placeholder={t('unassigned')}
                onChange={event => setOwner(event.target.value)}
                onBlur={() => { if (owner !== (item.owner ?? '')) void save({ owner }) }}
                onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur() }}
              />
            </div>)}

          {railRow(t('fieldPriority'),
            <Select value={item.priority === null || item.priority === undefined ? undefined : String(item.priority)} onValueChange={value => void save({ priority: Number(value) })}>
              <SelectTrigger className="h-7 w-auto gap-1 rounded border-0 bg-transparent p-0 text-[13px] shadow-none hover:bg-transparent focus-visible:ring-0">
                <PriorityTag value={item.priority} label={item.priorityLabel} />
              </SelectTrigger>
              <SelectContent>
                {priorityOptions.map(row => (
                  <SelectItem key={String(row.value)} value={String(row.value)}>{row.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>)}

          {railRow(t('fieldDue'),
            <input
              type="date"
              className="kjb-rail-input"
              value={item.dueDate ? String(item.dueDate).slice(0, 10) : ''}
              onChange={event => void save({ dueDate: event.target.value === '' ? null : event.target.value })}
            />)}

          {railRow(t('fieldStart'),
            <input
              type="date"
              className="kjb-rail-input"
              value={item.expectationStart ? String(item.expectationStart).slice(0, 10) : ''}
              onChange={event => void save({ expectStartDate: event.target.value === '' ? null : event.target.value })}
            />)}

          {railRow(t('fieldIteration'), item.iteration || '—')}
          {railRow(t('colCategory'), item.categoryName || '—')}

          {railRow(t('fieldLabels'),
            <input
              className="kjb-rail-input"
              value={labels}
              placeholder={t('labelsPlaceholder')}
              onChange={event => setLabels(event.target.value)}
              onBlur={() => {
                const before = tagValues.join(',')
                if (labels !== before) void save(isDocument ? { tags: labelList } : { labels: labelList })
              }}
              onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur() }}
            />)}

          <div className="mt-4 flex items-center gap-2 text-xs text-[var(--color-muted-foreground)]">
            {item.creator ? <Avatar name={item.creator} /> : null}
            <span className="truncate">
              {item.creator || '—'} {t('createdAtSuffix')} {item.createdAt ? relativeTime(item.createdAt) : '—'}
            </span>
          </div>
        </aside>
      </div>
    </div>
  )
}

/** Create/edit form. */
function RecordDialog({ mode, kind, record, meta, categories, defaultItemType, t, onClose, onSubmit }) {
  const isDocument = kind === 'document'
  const initial = record ?? {}
  const [title, setTitle] = React.useState(initial.title ?? '')
  const [description, setDescription] = React.useState(initial.description ?? '')
  const [content, setContent] = React.useState(initial.content ?? '')
  const [itemType, setItemType] = React.useState(String(initial.itemType ?? defaultItemType ?? (meta.itemTypes[0]?.value ?? 10)))
  const [status, setStatus] = React.useState(initial.status === undefined || initial.status === null ? '' : String(initial.status))
  const [priority, setPriority] = React.useState(initial.priority === undefined || initial.priority === null ? '' : String(initial.priority))
  const [owner, setOwner] = React.useState(initial.owner ?? '')
  const [dueDate, setDueDate] = React.useState(initial.dueDate ?? '')
  const [labels, setLabels] = React.useState((initial.labels ?? []).join(','))
  const [categoryId, setCategoryId] = React.useState(String(initial.categoryId ?? categories[0]?.value ?? ''))
  const [changeNote, setChangeNote] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState(undefined)

  const typeRow = meta.itemTypes.find(row => String(row.value) === itemType)
  const statusOptions = typeRow?.statuses ?? meta.statuses ?? []

  const submit = async () => {
    if (title.trim() === '') return setError(t('fieldRequired'))
    if (isDocument && categoryId.trim() === '') return setError(t('fieldCategoryRequired'))
    setBusy(true)
    setError(undefined)
    const values = { title: title.trim() }
    if (isDocument) {
      values.categoryId = Number(categoryId)
      values.content = content
      if (mode === 'edit' && changeNote.trim() !== '') values.changeNote = changeNote.trim()
    } else {
      values.itemType = Number(itemType)
      values.description = description
      values.owner = owner
      values.dueDate = dueDate
      values.labels = labels.split(/[,，]/).map(part => part.trim()).filter(Boolean)
      if (status !== '') values.status = Number(status)
      if (priority !== '') values.priority = Number(priority)
    }
    try {
      await onSubmit(values)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
      setBusy(false)
    }
  }

  return (
    <Dialog open onOpenChange={next => { if (!next && !busy) onClose() }}>
      <DialogContent
        aria-describedby={undefined}
        className={isDocument ? 'w-[min(820px,calc(100vw-48px))]' : undefined}
      >
        <DialogHeader>
          <DialogTitle>
            {mode === 'create' ? t('create') : t('edit')}
            {isDocument ? t('tabDocuments') : t('tabWorkItems')}
          </DialogTitle>
        </DialogHeader>
        <DialogBody>
          {error === undefined ? null : (
            <div className="rounded border border-destructive/30 bg-destructive/5 px-2.5 py-2 text-xs text-destructive">{error}</div>
          )}
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="kjb-title">{t('fieldTitle')}</Label>
            <Input id="kjb-title" value={title} placeholder={t('fieldTitlePlaceholder')} onChange={event => setTitle(event.target.value)} />
          </div>

          {isDocument ? (
            <>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="kjb-category">{t('fieldCategory')}</Label>
                {categories.length === 0 ? (
                  <Input id="kjb-category" value={categoryId} inputMode="numeric" placeholder={t('fieldCategoryManual')} onChange={event => setCategoryId(event.target.value)} />
                ) : (
                  <Select value={categoryId} onValueChange={setCategoryId}>
                    <SelectTrigger id="kjb-category"><SelectValue placeholder={t('fieldCategory')} /></SelectTrigger>
                    <SelectContent>
                      {categories.map(row => (
                        <SelectItem key={String(row.value)} value={String(row.value)}>{row.label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
                {categories.length === 0 ? <p className="text-[11px] text-[var(--color-muted-foreground)]">{t('fieldCategoryEmpty')}</p> : null}
              </div>
              <div className="flex min-h-48 flex-1 flex-col gap-1.5">
                <Label htmlFor="kjb-content">{t('fieldContent')}</Label>
                <Textarea
                  id="kjb-content"
                  value={content}
                  onChange={event => setContent(event.target.value)}
                  className="min-h-56 flex-1 font-mono text-xs leading-5"
                  placeholder={'# 背景\n\n## 目标\n\n## 方案\n\n## 验收'}
                />
                <p className="text-[11px] text-[var(--color-muted-foreground)]">{t('fieldContentHint')}</p>
              </div>
              {mode === 'edit' ? (
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="kjb-note">{t('fieldChangeNote')}</Label>
                  <Input id="kjb-note" value={changeNote} onChange={event => setChangeNote(event.target.value)} />
                  <p className="text-[11px] text-[var(--color-muted-foreground)]">{t('fieldChangeNoteHint')}</p>
                </div>
              ) : null}
            </>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3">
                <div className="flex flex-col gap-1.5">
                  <Label>{t('fieldType')}</Label>
                  <Select value={itemType} onValueChange={value => { setItemType(value); setStatus('') }}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {(meta.itemTypes.length > 0 ? meta.itemTypes : [{ value: 10, label: '需求' }]).map(row => (
                        <SelectItem key={String(row.value)} value={String(row.value)}>{row.label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label>{t('fieldStatus')}</Label>
                  <Select value={status === '' ? ALL : status} onValueChange={value => setStatus(value === ALL ? '' : value)}>
                    <SelectTrigger><SelectValue placeholder={t('keepDefault')} /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value={ALL}>{t('keepDefault')}</SelectItem>
                      {statusOptions.map(row => (
                        <SelectItem key={String(row.value)} value={String(row.value)}>{row.label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label>{t('fieldPriority')}</Label>
                  <Select value={priority === '' ? ALL : priority} onValueChange={value => setPriority(value === ALL ? '' : value)}>
                    <SelectTrigger><SelectValue placeholder={t('keepDefault')} /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value={ALL}>{t('keepDefault')}</SelectItem>
                      {meta.priorities.map(row => (
                        <SelectItem key={String(row.value)} value={String(row.value)}>{row.label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="kjb-owner">{t('fieldOwner')}</Label>
                  <Input id="kjb-owner" value={owner} onChange={event => setOwner(event.target.value)} />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="kjb-due">{t('fieldDue')}</Label>
                  <Input id="kjb-due" value={dueDate} placeholder="YYYY-MM-DD" onChange={event => setDueDate(event.target.value)} />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="kjb-labels">{t('fieldLabels')}</Label>
                  <Input id="kjb-labels" value={labels} placeholder="CRM,联调" onChange={event => setLabels(event.target.value)} />
                </div>
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="kjb-desc">{t('fieldDescription')}</Label>
                <Textarea id="kjb-desc" value={description} onChange={event => setDescription(event.target.value)} className="min-h-28" />
              </div>
            </>
          )}
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>{t('cancel')}</Button>
          <Button onClick={() => void submit()} disabled={busy}>
            {busy ? <Loader2 className="animate-spin" /> : null}
            {busy ? t('saving') : t('save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Connection settings with a per-endpoint probe. */
function SettingsDialog({ status, t, onClose, onSave }) {
  const [baseUrl, setBaseUrl] = React.useState(status.baseUrl ?? '')
  const [apiKeyEnv, setApiKeyEnv] = React.useState(status.apiKeyEnv ?? 'KJB_API_KEY')
  const [timeoutMs, setTimeoutMs] = React.useState(String(status.timeoutMs ?? 15000))
  const [apiKey, setApiKey] = React.useState('')
  const [clearKey, setClearKey] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  const [testing, setTesting] = React.useState(false)
  const [test, setTest] = React.useState(undefined)
  const [error, setError] = React.useState(undefined)

  const runTest = async () => {
    setTesting(true)
    setTest(undefined)
    try {
      setTest(await api('/test'))
    } catch (failure) {
      setTest({ ok: false, error: describeFailure(failure, t) })
    } finally {
      setTesting(false)
    }
  }

  const submit = async () => {
    setBusy(true)
    setError(undefined)
    try {
      await onSave({
        baseUrl: baseUrl.trim(),
        apiKeyEnv: apiKeyEnv.trim(),
        timeoutMs: Number(timeoutMs),
        ...(apiKey.trim() === '' ? {} : { apiKey: apiKey.trim() }),
        ...(clearKey ? { clearApiKey: true } : {}),
      })
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
      setBusy(false)
    }
  }

  return (
    <Dialog open onOpenChange={next => { if (!next && !busy) onClose() }}>
      <DialogContent className="w-[min(560px,calc(100vw-48px))]">
        <DialogHeader>
          <DialogTitle>{t('settingsTitle')}</DialogTitle>
          <DialogDescription>{t('settingsIntro')}</DialogDescription>
        </DialogHeader>
        <DialogBody>
          {error === undefined ? null : (
            <div className="rounded border border-destructive/30 bg-destructive/5 px-2.5 py-2 text-xs text-destructive">{error}</div>
          )}
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="kjb-base">{t('fieldBaseUrl')}</Label>
            <Input id="kjb-base" value={baseUrl} placeholder="https://kjb.example.com" onChange={event => setBaseUrl(event.target.value)} />
            <p className="text-[11px] text-[var(--color-muted-foreground)]">{t('fieldBaseUrlHint')}</p>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="kjb-keyenv">{t('fieldKeyEnv')}</Label>
              <Input id="kjb-keyenv" value={apiKeyEnv} onChange={event => setApiKeyEnv(event.target.value)} />
              <p className="text-[11px] text-[var(--color-muted-foreground)]">{t('fieldKeyEnvHint')}</p>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="kjb-timeout">{t('fieldTimeout')}</Label>
              <Input id="kjb-timeout" value={timeoutMs} inputMode="numeric" onChange={event => setTimeoutMs(event.target.value)} />
            </div>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="kjb-key">{t('fieldApiKey')}</Label>
            <Input
              id="kjb-key"
              type="password"
              autoComplete="off"
              value={apiKey}
              placeholder={status.apiKeyConfigured ? '••••••••（留空表示不修改）' : 'kjb_...'}
              onChange={event => setApiKey(event.target.value)}
            />
            <p className="text-[11px] text-[var(--color-muted-foreground)]">
              {status.apiKeyConfigured
                ? `${t('keyConfigured')}${status.apiKeyMasked ? ` · ${status.apiKeyMasked}` : ''}`
                : t('keyMissing')}
            </p>
          </div>
          {status.apiKeyConfigured ? (
            <label className="flex items-center gap-2 text-xs text-[var(--color-muted-foreground)]">
              <Checkbox checked={clearKey} onCheckedChange={value => setClearKey(value === true)} />
              {t('clearKey')}
            </label>
          ) : null}
          <p className="text-[11px] text-[var(--color-muted-foreground)]">{t('settingsSecretHint')}</p>

          {test === undefined ? null : (
            <div className="flex flex-col gap-1.5 rounded border border-border bg-background px-3 py-2.5 text-xs">
              {test.error === undefined ? null : <span className="text-destructive">{test.error}</span>}
              {[['meta', t('testMeta')], ['workItems', t('testWorkItems')], ['documents', t('testDocuments')]].map(([key, label]) => {
                const entry = test[key]
                if (entry === undefined) return null
                return (
                  <div key={key} className="flex items-center gap-2">
                    {entry.ok ? <CheckCircle2 className="size-3.5 text-success" /> : <XCircle className="size-3.5 text-destructive" />}
                    <span className="text-[var(--color-muted-foreground)]">{label}</span>
                    <span className="truncate text-[var(--color-muted-foreground)]/80">
                      {entry.ok ? `${entry.latencyMs} ms` : `${entry.status ?? ''} ${entry.message ?? ''}`.trim()}
                    </span>
                  </div>
                )
              })}
              <span className="text-[11px] text-[var(--color-muted-foreground)]">{t('testHint')}</span>
            </div>
          )}
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={() => void runTest()} disabled={busy || testing}>
            {testing ? <Loader2 className="animate-spin" /> : null}
            {testing ? t('testing') : t('testConnection')}
          </Button>
          <div className="ml-auto flex items-center gap-2">
            <Button variant="ghost" onClick={onClose} disabled={busy}>{t('cancel')}</Button>
            <Button onClick={() => void submit()} disabled={busy}>
              {busy ? <Loader2 className="animate-spin" /> : null}
              {busy ? t('saving') : t('save')}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** First-run guidance shown before a server is configured. */
function SetupCard({ t, statusInfo, onOpenSettings }) {
  return (
    <div className="mx-auto mt-10 flex max-w-[520px] flex-col items-start gap-3 rounded-lg border border-border bg-card p-6">
      <div className="flex items-center gap-2">
        <Settings2 className="size-4 text-[var(--color-muted-foreground)]" />
        <h2 className="text-sm font-semibold">{t('setupTitle')}</h2>
      </div>
      <p className="text-xs leading-5 text-[var(--color-muted-foreground)]">{t('setupBody')}</p>
      <p className="text-xs leading-5 text-[var(--color-muted-foreground)]">{t('setupKeyHint')}</p>
      {statusInfo?.error ? <p className="text-xs text-destructive">{statusInfo.error}</p> : null}
      <Button onClick={onOpenSettings}>{t('settingsTitle')}</Button>
    </div>
  )
}
