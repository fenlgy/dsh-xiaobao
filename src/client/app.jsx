import * as React from 'react'
import {
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  CornerDownRight,
  FileText,
  Loader2,
  List,
  User,
  Copy,
  MoreVertical,
  Pencil,
  Plus,
  AtSign,
  RefreshCw,
  Search,
  Settings2,
  Trash2,
  XCircle,
} from 'lucide-react'
import { api, describeFailure, mentionFor, relativeTime } from './core.js'
import { cn } from './utils.js'
import { Markdown } from './markdown.jsx'
import { MarkdownEditor } from './components/markdown-editor.jsx'
import { TypeIcon } from './components/type-icon.jsx'
import { RecordDialog } from './components/record-dialog.jsx'
import { ColumnResizer } from './components/column-resizer.jsx'
import { Button } from './components/ui/button.jsx'
import { Input } from './components/ui/input.jsx'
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

/** Radix Select cannot carry an empty string as an item value. */
const ALL = '__all__'
const PAGE_SIZE = 20
const PUSH_DISTANCE = 300
const COLUMN_WIDTHS_KEY = 'kjb:column-widths:v1'
const TITLE_COLUMN_MIN = 240

/**
 * Column model for the two lists. The first three columns (actions, code and
 * title) are frozen and never get a resize handle. The title is also the only
 * flexible column: it absorbs the leftover width, so the table always fills the
 * card, while every column after it is resizable.
 */
const COLUMNS = {
  'work-item': [
    { key: 'menu', width: 40, fixed: true, sticky: true, headClassName: 'pl-3 pr-0', cellClassName: 'pl-3 pr-0' },
    { key: 'code', width: 96, fixed: true, sticky: true, label: 'colCode', cellClassName: 'kjb-id' },
    { key: 'title', label: 'colTitle', width: null, min: TITLE_COLUMN_MIN, max: 900, sticky: true, resizable: true },
    { key: 'priority', label: 'colPriority', width: 84, min: 64, max: 220, resizable: true },
    { key: 'status', label: 'colStatus', width: 96, min: 72, max: 220, resizable: true },
    { key: 'owner', label: 'colOwner', width: 120, min: 96, max: 280, resizable: true },
    { key: 'creator', label: 'colCreator', width: 120, min: 96, max: 280, resizable: true },
    { key: 'iteration', label: 'colIteration', width: 130, min: 90, max: 300, resizable: true, cellClassName: 'text-[13px] text-[var(--color-muted-foreground)]' },
    { key: 'due', label: 'colDue', width: 176, min: 150, max: 280, resizable: true },
    { key: 'created', label: 'colCreated', width: 140, min: 130, max: 260, resizable: true, cellClassName: 'kjb-time' },
    { key: 'updated', label: 'colUpdated', width: 140, min: 130, max: 260, resizable: true, cellClassName: 'kjb-time' },
  ],
  document: [
    { key: 'menu', width: 40, fixed: true, sticky: true, headClassName: 'pl-3 pr-0', cellClassName: 'pl-3 pr-0' },
    { key: 'code', width: 96, fixed: true, sticky: true, label: 'colDocId', cellClassName: 'kjb-id' },
    { key: 'title', label: 'colTitle', width: null, min: TITLE_COLUMN_MIN, max: 900, sticky: true, resizable: true },
    { key: 'category', label: 'colCategory', width: 120, min: 90, max: 280, resizable: true, cellClassName: 'text-[13px] text-[var(--color-muted-foreground)]' },
    { key: 'status', label: 'colStatus', width: 96, min: 72, max: 220, resizable: true },
    { key: 'creator', label: 'colCreator', width: 120, min: 96, max: 280, resizable: true },
    { key: 'updated', label: 'colUpdated', width: 140, min: 130, max: 260, resizable: true, cellClassName: 'kjb-time' },
  ],
}

/** Widths saved by an earlier session, if the browser allows local storage. */
function readColumnWidths() {
  if (typeof window === 'undefined') return {}
  try {
    const raw = window.localStorage.getItem(COLUMN_WIDTHS_KEY)
    const parsed = raw === null ? {} : JSON.parse(raw)
    return parsed !== null && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

/** Keep a saved value inside its column's allowed range. */
function columnWidth(column, widths) {
  const saved = widths?.[column.key]
  if (typeof saved !== 'number' || !Number.isFinite(saved)) return column.width ?? undefined
  return Math.max(column.min ?? 48, Math.min(column.max ?? 600, Math.round(saved)))
}

// ---- Coding-like presentation ---------------------------------------------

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

/** Title cell shared by both lists: tree affordance, type icon, title, badges. */
function TitleCell({ row, tab, expanded, onToggle, onOpen, t }) {
  const open = expanded.has(String(row.id))
  return (
    <div className="flex min-w-0 items-center gap-2" style={{ paddingLeft: (row.depth ?? 0) * 20 }}>
      {row.depth > 0 ? (
        <CornerDownRight className="size-3.5 shrink-0 text-[var(--color-muted-foreground)]" aria-hidden="true" />
      ) : null}
      {tab === 'work-item' && row.hasChildren ? (
        <button
          type="button"
          className="kjb-tree-toggle"
          aria-expanded={open ? 'true' : 'false'}
          aria-label={open ? t('collapseChildren') : t('expandChildren')}
          onClick={event => {
            event.stopPropagation()
            onToggle(String(row.id))
          }}
        >
          <ChevronRight className={cn('size-4 transition-transform', open && 'rotate-90')} />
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
            onOpen({ kind: 'work-item', id: row.parentId, title: row.parentTitle || '' })
          }}
        >
          {t('parentChip', { code: row.parentCode || `#${row.parentId}` })}
        </button>
      ) : null}
    </div>
  )
}

/** Owner/creator cell with a deterministic avatar and a truncating name. */
function PersonCell({ name }) {
  if (!name) return <span className="text-xs text-[var(--color-muted-foreground)]">—</span>
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-[13px]">
      <Avatar name={name} />
      <span className="truncate">{name}</span>
    </span>
  )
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
  const [detailStack, setDetailStack] = React.useState([])
  const detail = detailStack[detailStack.length - 1]
  const [detailOpen, setDetailOpen] = React.useState(false)
  const [detailLoading, setDetailLoading] = React.useState(false)
  const [openingChildId, setOpeningChildId] = React.useState(undefined)
  const [closingDetail, setClosingDetail] = React.useState(undefined)
  const closingTimer = React.useRef(undefined)

  React.useEffect(() => () => clearTimeout(closingTimer.current), [])
  const [dialog, setDialog] = React.useState(undefined)
  const [deleteOpen, setDeleteOpen] = React.useState(false)
  const [deleteTarget, setDeleteTarget] = React.useState(undefined)
  const [toast, setToast] = React.useState(undefined)
  const [expanded, setExpanded] = React.useState(() => new Set())
  const [columnWidths, setColumnWidths] = React.useState(readColumnWidths)

  React.useEffect(() => {
    if (typeof window === 'undefined') return undefined
    const timer = setTimeout(() => {
      try {
        window.localStorage.setItem(COLUMN_WIDTHS_KEY, JSON.stringify(columnWidths))
      } catch {
        /* private mode / storage disabled: resizing still works for this session */
      }
    }, 200)
    return () => clearTimeout(timer)
  }, [columnWidths])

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
    clearTimeout(closingTimer.current)
    setClosingDetail(undefined)
    setDetailStack([{ kind: row.kind, id: row.id, title: row.title }])
    try {
      setDetailStack([await api(`/items/${row.kind}/${encodeURIComponent(row.id)}`)])
    } catch (error) {
      notify(describeFailure(error, t), 'error')
      setDetailOpen(false)
      setDetailStack([])
    } finally {
      setDetailLoading(false)
    }
  }, [notify, t])

  /** Replace the record at the top of the detail stack. */
  const setTopDetail = React.useCallback(next => {
    setDetailStack(stack => (stack.length === 0 ? (next === undefined ? [] : [next]) : [...stack.slice(0, -1), next]))
  }, [])

  /** Clicking a child row pushes its detail on top of the parent. */
  const openChild = React.useCallback(async child => {
    const id = child?.id
    if (id === undefined || id === null) return
    setOpeningChildId(String(id))
    try {
      const data = await api(`/items/work-item/${encodeURIComponent(id)}`)
      clearTimeout(closingTimer.current)
      setClosingDetail(undefined)
      setDetailStack(stack => [...stack, data])
    } catch (error) {
      notify(describeFailure(error, t), 'error')
    } finally {
      setOpeningChildId(undefined)
    }
  }, [notify, t])

  /** Close/back from a stacked child: return to the parent and refresh it. */
  const popDetail = React.useCallback(async () => {
    const stack = detailStack
    if (stack.length <= 1) {
      setDetailOpen(false)
      return
    }
    const parent = stack[stack.length - 2]
    const top = stack[stack.length - 1]
    setClosingDetail(top)
    clearTimeout(closingTimer.current)
    closingTimer.current = setTimeout(() => setClosingDetail(undefined), 320)
    setDetailStack(stack.slice(0, -1))
    if (parent?.kind === undefined || parent?.item?.id === undefined) return
    try {
      const data = await api(`/items/${parent.kind}/${encodeURIComponent(parent.item.id)}`)
      setDetailStack(current => (
        current.length > 0
        && String(current[current.length - 1].item?.id) === String(parent.item.id)
          ? [...current.slice(0, -1), data]
          : current
      ))
    } catch {
      /* keep the parent already in the stack if the refresh fails */
    }
  }, [detailStack])

  const handleDetailOpenChange = React.useCallback(next => {
    if (next) {
      setDetailOpen(true)
      return
    }
    if (detailStack.length > 1) {
      void popDetail()
      return
    }
    setDetailOpen(false)
  }, [detailStack.length, popDetail])

  /** `+` in a child group: create a work item under the current record. */
  const createChild = React.useCallback(itemType => {
    const parent = detail?.item
    if (parent?.id === undefined) return
    setDialog({ mode: 'create', parentId: parent.id, itemType })
  }, [detail])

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

  const submitRecord = React.useCallback(async (values, options = {}) => {
    if (dialog?.mode === 'create') {
      const parentId = dialog.parentId
      const kind = parentId === undefined ? tab : 'work-item'
      const body = parentId === undefined ? values : { ...values, parentId }
      await api(`/items/${kind}`, { method: 'POST', body })
      setReload(value => value + 1)

      // A child created from a detail keeps the sheet open and refreshes the
      // parent so the new child (and group progress) appears immediately.
      if (parentId !== undefined) {
        const parent = detail
        if (parent?.kind !== undefined && parent?.item?.id !== undefined) {
          try {
            const data = await api(`/items/${parent.kind}/${encodeURIComponent(parent.item.id)}`)
            setTopDetail(data)
          } catch {
            /* the child exists; a failed parent refresh should not hide it */
          }
        }
        if (options.continueCreate === true) {
          notify(t('createdContinue'))
          return
        }
        setDialog(undefined)
        notify(t('childCreated'))
        return
      }

      if (options.continueCreate === true) {
        // Keep the dialog open, as the create modal's second button promises.
        notify(t('createdContinue'))
        return
      }
      setDialog(undefined)
      notify(t('created'))
    } else {
      const kind = detail?.kind ?? tab
      const id = detail?.item?.id
      const data = await api(`/items/${kind}/${encodeURIComponent(id)}`, { method: 'PUT', body: values })
      setDialog(undefined)
      notify(t('updated'))
      setTopDetail(data)
      setReload(value => value + 1)
    }
  }, [dialog, tab, detail, notify, setTopDetail, t])

  const patchRecord = React.useCallback(async fields => {
    const record = detail
    if (record === undefined) throw new Error('没有打开任何记录')
    const data = await api(`/items/${record.kind}/${encodeURIComponent(record.item.id)}`, { method: 'PUT', body: fields })
    setTopDetail(data)
    setReload(value => value + 1)
  }, [detail, setTopDetail])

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
        if (detailStack.length > 1) {
          await popDetail()
        } else {
          // Keep the record mounted while the sheet slides out; the next open
          // replaces the stack anyway.
          setDetailOpen(false)
        }
      } else {
        // A child deleted from the parent list: drop it locally so the group
        // progress and row disappear without waiting for a full re-open.
        setDetailStack(stack => stack.map((entry, index) => {
          if (index !== stack.length - 1) return entry
          const kids = entry.item?.children
          if (!Array.isArray(kids) || !kids.some(child => String(child.id) === String(record.id))) return entry
          return {
            ...entry,
            item: { ...entry.item, children: kids.filter(child => String(child.id) !== String(record.id)) },
          }
        }))
      }
      notify(t('deleted'))
      setReload(value => value + 1)
    } catch (error) {
      notify(describeFailure(error, t), 'error')
    }
  }, [deleteTarget, detail, detailStack.length, notify, popDetail, t])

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

  // ---- Column widths -------------------------------------------------------
  const columns = COLUMNS[tab]
  const currentWidths = columnWidths[tab] ?? {}
  const widthOf = column => columnWidth(column, currentWidths)
  const titleColumn = columns.find(column => column.key === 'title')
  const titleWidth = widthOf(titleColumn)
  const titleManual = titleWidth !== undefined

  const stickyOffsets = {}
  let stickyLeft = 0
  for (const column of columns) {
    if (!column.sticky) continue
    stickyOffsets[column.key] = stickyLeft
    stickyLeft += column.width ?? 0
  }
  const lastStickyKey = columns.filter(column => column.sticky).at(-1)?.key

  const fixedWidth = columns.filter(column => column.fixed).reduce((sum, column) => sum + column.width, 0)
  const otherWidth = columns
    .filter(column => !column.fixed && column.key !== 'title')
    .reduce((sum, column) => sum + (widthOf(column) ?? 0), 0)
  const tableMinWidth = fixedWidth + (titleWidth ?? titleColumn.min) + otherWidth

  const setColumnWidth = (key, width) => {
    setColumnWidths(previous => ({
      ...previous,
      [tab]: { ...(previous[tab] ?? {}), [key]: width },
    }))
  }

  const resetColumnWidth = key => {
    setColumnWidths(previous => {
      const nextTab = { ...(previous[tab] ?? {}) }
      delete nextTab[key]
      return { ...previous, [tab]: nextTab }
    })
  }

  const headerStyle = column => {
    const style = {}
    const width = column.fixed ? column.width : widthOf(column)
    if (width !== undefined) style.width = `${width}px`
    if (column.sticky) style.left = `${stickyOffsets[column.key]}px`
    return style
  }

  const cellStyle = column => (column.sticky
    ? { left: `${stickyOffsets[column.key]}px`, width: column.width === null ? undefined : `${column.width}px` }
    : undefined)

  const renderCell = (key, row) => {
    switch (key) {
      case 'menu':
        return (
          <div className="kjb-row-menu" onClick={event => event.stopPropagation()}>
            <RowMenu
              row={row}
              t={t}
              onCopyCode={() => void copy(row.code || `#${row.id}`)}
              onCopyTitle={() => void copy(row.title)}
              onQuote={() => quote(row)}
              onDelete={() => requestDelete({ kind: row.kind, id: row.id, title: row.title })}
            />
          </div>
        )
      case 'code':
        return row.code || `#${row.id}`
      case 'title':
        return (
          <TitleCell
            row={row}
            tab={tab}
            expanded={expanded}
            onToggle={toggleExpanded}
            onOpen={openRecord}
            t={t}
          />
        )
      case 'priority':
        return <PriorityTag value={row.priority} label={row.priorityLabel} />
      case 'status':
        return <StatusTag label={row.statusLabel} value={row.status} category={row.statusCategory} />
      case 'owner':
        return <PersonCell name={row.owner} />
      case 'creator':
        return <PersonCell name={row.creator} />
      case 'iteration':
        return <span className="block truncate" title={row.iteration || undefined}>{row.iteration || '—'}</span>
      case 'due':
        return row.dueDate ? <DueBadge value={row.dueDate} /> : null
      case 'created':
        return formatDateTime(row.createdAt)
      case 'updated':
        return formatDateTime(row.updatedAt) || relativeTime(row.updatedAt)
      case 'category':
        return row.categoryName || '—'
      default:
        return null
    }
  }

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
            <Table
              className="kjb-list-table"
              style={{ tableLayout: 'fixed', width: '100%', minWidth: `${tableMinWidth}px` }}
            >
              <TableHeader className="sticky top-0 z-10 bg-card">
                <TableRow className="hover:bg-transparent">
                  {columns.map(column => (
                    <TableHead
                      key={column.key}
                      className={cn(
                        'kjb-table-head h-9',
                        column.sticky ? 'kjb-sticky-col' : 'relative',
                        column.sticky && column.key === lastStickyKey && 'kjb-sticky-edge',
                        column.headClassName,
                      )}
                      style={headerStyle(column)}
                      aria-label={column.key === 'menu' ? t('rowActions') : undefined}
                    >
                      {column.label === undefined ? null : t(column.label)}
                      {column.resizable ? (
                        <ColumnResizer
                          column={column}
                          width={widthOf(column)}
                          label={t('resizeColumn')}
                          onResize={setColumnWidth}
                          onReset={resetColumnWidth}
                        />
                      ) : null}
                    </TableHead>
                  ))}
                  {titleManual ? <TableHead className="kjb-table-head h-9 p-0" aria-hidden="true" /> : null}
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
                    {columns.map(column => (
                      <TableCell
                        key={column.key}
                        className={cn(
                          column.sticky && 'kjb-sticky-col',
                          column.sticky && column.key === lastStickyKey && 'kjb-sticky-edge',
                          column.cellClassName,
                        )}
                        style={cellStyle(column)}
                        title={column.key === 'code' ? `#${row.id}` : undefined}
                      >
                        {renderCell(column.key, row)}
                      </TableCell>
                    ))}
                    {titleManual ? <TableCell className="p-0" aria-hidden="true" /> : null}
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

      <Sheet open={detailOpen} onOpenChange={handleDetailOpenChange}>
        <SheetContent
          className="w-[min(1080px,94vw)] p-0"
          closeLabel={detailStack.length > 1 ? t('backToParent') : t('close')}
          resizeLabel={t('resizeSheet')}
        >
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
            <div className="kjb-sheet-stack">
              {detailStack.map((entry, index) => {
                const isTop = index === detailStack.length - 1
                const depth = detailStack.length - 1 - index
                const parentEntry = index > 0 ? detailStack[index - 1] : undefined
                return (
                  <SheetLayer
                    key={`${entry.kind}:${entry.item.id}`}
                    enter={isTop && detailStack.length > 1}
                    top={isTop}
                    stacked={isTop && detailStack.length > 1}
                    style={{ left: `${-PUSH_DISTANCE * depth}px`, zIndex: index + 1 }}
                    onClick={isTop ? undefined : event => {
                      event.stopPropagation()
                      void popDetail()
                    }}
                    title={isTop ? undefined : t('backToParent')}
                  >
                    <div className={isTop ? 'flex h-full min-h-0 flex-col' : 'kjb-sheet-preview flex h-full min-h-0 flex-col'}>
                      <IssueDetail
                        record={entry}
                        parent={parentEntry}
                        preview={!isTop}
                        meta={meta}
                        t={t}
                        openingChildId={isTop ? openingChildId : undefined}
                        onBack={() => void popDetail()}
                        onOpenChild={child => void openChild(child)}
                        onCreateChild={createChild}
                        onDeleteChild={child => requestDelete({ kind: 'work-item', id: child.id, title: child.title })}
                        onCopy={copy}
                        onQuote={() => quote({ kind: entry.kind, id: entry.item.id, title: entry.item.title })}
                        onPatch={patchRecord}
                        onDelete={() => requestDelete({ kind: entry.kind, id: entry.item.id, title: entry.item.title })}
                        onError={message => notify(message, 'error')}
                      />
                    </div>
                  </SheetLayer>
                )
              })}
              {closingDetail === undefined ? null : (
                <div
                  className="kjb-sheet-layer kjb-sheet-layer-closing"
                  style={{ left: 0, zIndex: detailStack.length + 1 }}
                  aria-hidden="true"
                >
                  <div className="kjb-sheet-preview flex h-full min-h-0 flex-col">
                    <IssueDetail
                      record={closingDetail}
                      parent={detail}
                      preview
                      meta={meta}
                      t={t}
                      onBack={() => {}}
                      onOpenChild={() => {}}
                      onCreateChild={() => {}}
                      onDeleteChild={() => {}}
                      onCopy={() => {}}
                      onQuote={() => {}}
                      onPatch={patchRecord}
                      onDelete={() => {}}
                      onError={() => {}}
                    />
                  </div>
                </div>
              )}
            </div>
          )}
        </SheetContent>
      </Sheet>

      {dialog?.mode === 'create' || dialog?.mode === 'edit' ? (
        <RecordDialog
          key={`${dialog.mode}:${dialog.parentId ?? detail?.item?.id ?? 'new'}`}
          mode={dialog.mode}
          kind={dialog.mode === 'edit' ? (detail?.kind ?? tab) : (dialog.parentId !== undefined ? 'work-item' : tab)}
          record={dialog.mode === 'edit' ? detail?.item : undefined}
          meta={meta}
          categories={categories}
          defaultItemType={dialog.itemType ?? (type === '' ? undefined : type)}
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

/**
 * One layer of the stacked detail sheet. `enter` is read once at mount: only a
 * layer that is opened on top animates in; when a lower layer later becomes the
 * top again (pop), it must not replay the slide-in animation.
 */
function SheetLayer({ enter, top, stacked, onClick, title, style, children }) {
  const [animate] = React.useState(enter)
  return (
    <div
      className="kjb-sheet-layer"
      data-top={top ? 'true' : 'false'}
      data-enter={animate ? 'true' : 'false'}
      data-stacked={stacked ? 'true' : 'false'}
      style={style}
      onClick={onClick}
      title={title}
      aria-hidden={top ? undefined : 'true'}
    >
      {children}
    </div>
  )
}

/** One clickable row in a child group; the right-side menu mirrors the row actions. */
function ChildRow({ child, t, opening, onOpen, onCopyCode, onCopyTitle, onDelete }) {
  const activate = () => {
    if (!opening) onOpen(child)
  }
  return (
    <div
      className="kjb-child-row"
      role="button"
      tabIndex={0}
      aria-busy={opening ? 'true' : undefined}
      onClick={activate}
      onKeyDown={event => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          activate()
        }
      }}
    >
      <TypeIcon itemType={child.itemType} className="size-3" />
      <span className="kjb-child-no">{child.code || `#${child.id}`}</span>
      <span className="kjb-child-title" title={child.title}>{child.title}</span>
      <PriorityTag value={child.priority} label={child.priorityLabel} />
      <StatusTag label={child.statusLabel} value={child.status} category={child.statusCategory} />
      <span className="kjb-child-avatar" title={child.owner || t('unassigned')}>
        {child.owner ? String(child.owner).slice(0, 1) : <User className="size-3.5" />}
      </span>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            className="kjb-child-more"
            aria-label={t('rowActions')}
            title={t('rowActions')}
            onClick={event => event.stopPropagation()}
          >
            <MoreVertical className="size-3.5" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => onOpen(child)}>{t('openDetail')}</DropdownMenuItem>
          <DropdownMenuItem onSelect={onCopyCode}><Copy />{t('copyCode')}</DropdownMenuItem>
          <DropdownMenuItem onSelect={onCopyTitle}><Copy />{t('copyTitle')}</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem destructive onSelect={onDelete}><Trash2 />{t('delete')}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {opening ? <Loader2 className="size-3.5 animate-spin text-[var(--color-muted-foreground)]" /> : null}
    </div>
  )
}

/** Issue panel: inline description editing plus auto-saving fields on the right. */
function IssueDetail({
  record,
  parent,
  preview = false,
  meta,
  t,
  openingChildId,
  onBack,
  onOpenChild,
  onCreateChild,
  onDeleteChild,
  onCopy,
  onQuote,
  onPatch,
  onDelete,
  onError,
}) {
  const item = record.item
  const isDocument = record.kind === 'document'
  const body = isDocument ? item.content : item.description
  const children = item.children ?? []
  const [collapsedGroups, setCollapsedGroups] = React.useState(() => new Set())

  const childGroups = React.useMemo(() => {
    if (children.length === 0) return []
    const order = ['10', '20', '30', '40', '50']
    const byType = new Map()
    for (const child of children) {
      const key = String(child.itemType ?? '')
      if (!byType.has(key)) byType.set(key, [])
      byType.get(key).push(child)
    }
    const keys = [
      ...order.filter(key => byType.has(key)),
      ...[...byType.keys()].filter(key => !order.includes(key)),
    ]
    return keys.map(key => {
      const items = byType.get(key)
      const done = items.filter(child => String(child.statusCategory) === '30'
        || /已完成|已修复|已通过/.test(child.statusLabel ?? '')).length
      const typeRow = meta?.itemTypes?.find(row => String(row.value) === key)
      const label = key === '10' && String(item.itemType) === '10'
        ? t('childGroupRequirement')
        : (typeRow?.label || items[0]?.itemTypeLabel || t('childItems'))
      return {
        key,
        label,
        items,
        done,
        percent: items.length === 0 ? 0 : Math.round((done / items.length) * 100),
      }
    })
  }, [children, item.itemType, meta, t])

  const toggleChildGroup = key => {
    setCollapsedGroups(current => {
      const next = new Set(current)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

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

  const saveDraft = async () => {
    const ok = await save(isDocument ? { content: draft } : { description: draft })
    if (ok) setEditing(false)
  }

  const cancelDraft = () => {
    setDraft(body ?? '')
    setEditing(false)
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
      <SheetHeader className="border-b border-border px-6 py-4 pr-6">
        <div className="flex items-center gap-2 text-xs text-[var(--color-muted-foreground)]">
          {parent ? (
            <>
              <button
                type="button"
                className="kjb-crumb-back"
                title={t('backToParent')}
                onClick={onBack}
              >
                <ChevronLeft className="size-3" />
                {parent.item.code || `#${parent.item.id}`}
              </button>
              <span aria-hidden="true">/</span>
            </>
          ) : null}
          <TypeIcon itemType={item.itemType} />
          <span className="kjb-id" title={`#${item.id}`}>{item.code || `#${item.id}`}</span>
          <span>·</span>
          <span>{item.itemTypeLabel || (isDocument ? t('tabDocuments') : '')}</span>
          {saving ? <Loader2 className="ml-2 size-3.5 animate-spin" /> : saved ? <span className="ml-2 text-[var(--kjb-green)]">{t('savedHint')}</span> : null}
        </div>
        {preview ? (
          <div className="text-lg leading-7">{item.title}</div>
        ) : (
          <>
            <SheetTitle className="text-lg leading-7">{item.title}</SheetTitle>
            <SheetDescription className="sr-only">{item.title}</SheetDescription>
          </>
        )}
        {preview ? null : (
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" disabled={editing} onClick={() => setEditing(true)}>
              <Pencil />{t('editDescription')}
            </Button>
            <Button size="sm" variant="outline" onClick={onQuote}><AtSign />{t('quote')}</Button>
            <Button size="sm" variant="ghost" className="text-[var(--kjb-red)]" onClick={onDelete}><Trash2 />{t('delete')}</Button>
          </div>
        )}
      </SheetHeader>

      <div className="flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col overflow-auto px-6 py-5">
          {editing ? (
            <div className="flex min-h-0 flex-1 flex-col gap-2">
              <div className="min-h-[360px] flex-1">
                <MarkdownEditor
                  value={draft}
                  onChange={setDraft}
                  placeholder={isDocument ? t('editorDocPlaceholder') : t('editorDescPlaceholder')}
                  fill
                  outline
                  autoFocus
                  t={t}
                  onSubmit={() => void saveDraft()}
                  onCancel={cancelDraft}
                />
              </div>
              <div className="flex items-center gap-2">
                <Button size="sm" disabled={saving} onClick={() => void saveDraft()}>{t('save')}</Button>
                <Button size="sm" variant="outline" disabled={saving} onClick={cancelDraft}>{t('cancel')}</Button>
                <span className="ml-auto text-[11px] text-[var(--color-muted-foreground)]">{t('mdShortcutSave')}</span>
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

          {childGroups.length > 0 ? (
            <section className="kjb-child-sections">
              {childGroups.map(group => {
                const collapsed = collapsedGroups.has(group.key)
                return (
                  <div className="kjb-child-group" key={group.key}>
                    <div className="kjb-child-group-head">
                      <button
                        type="button"
                        className="kjb-child-caret"
                        aria-expanded={collapsed ? 'false' : 'true'}
                        aria-label={group.label}
                        onClick={() => toggleChildGroup(group.key)}
                      >
                        <ChevronDown className={cn('size-3.5 transition-transform', collapsed && '-rotate-90')} />
                      </button>
                      <span className="kjb-child-group-title">{group.label}</span>
                      {onCreateChild ? (
                        <button
                          type="button"
                          className="kjb-child-add"
                          title={t('addChildType', { type: group.label })}
                          aria-label={t('addChildType', { type: group.label })}
                          onClick={() => onCreateChild(Number(group.key))}
                        >
                          <Plus className="size-3" />
                        </button>
                      ) : null}
                      <div className="ml-auto flex items-center gap-2">
                        <List className="size-3.5 text-[var(--color-muted-foreground)]" aria-hidden="true" />
                        <div className="kjb-child-progress">
                          <div className="kjb-child-progress-bar" style={{ width: `${group.percent}%` }} />
                        </div>
                        <span className="kjb-child-progress-text">
                          {t('childProgress', { done: group.done, total: group.items.length })}
                        </span>
                      </div>
                    </div>
                    {collapsed ? null : (
                      <div className="kjb-child-list">
                        {group.items.map(child => (
                          <ChildRow
                            key={child.id}
                            child={child}
                            t={t}
                            opening={openingChildId === String(child.id)}
                            onOpen={onOpenChild}
                            onCopyCode={() => onCopy(child.code || `#${child.id}`)}
                            onCopyTitle={() => onCopy(child.title)}
                            onDelete={() => onDeleteChild(child)}
                          />
                        ))}
                      </div>
                    )}
                  </div>
                )
              })}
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
