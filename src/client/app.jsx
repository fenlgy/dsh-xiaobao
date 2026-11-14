import * as React from 'react'
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  FileText,
  Loader2,
  Pencil,
  Plus,
  Quote,
  RefreshCw,
  Search,
  Settings2,
  Trash2,
  XCircle,
} from 'lucide-react'
import { api, describeFailure, mentionFor, relativeTime, statusTone } from './core.js'
import { cn } from './utils.js'
import { Button } from './components/ui/button.jsx'
import { Input } from './components/ui/input.jsx'
import { Textarea } from './components/ui/textarea.jsx'
import { Label } from './components/ui/label.jsx'
import { Badge } from './components/ui/badge.jsx'
import { Checkbox } from './components/ui/checkbox.jsx'
import { Skeleton } from './components/ui/skeleton.jsx'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from './components/ui/select.jsx'
import { Tabs, TabsList, TabsTrigger } from './components/ui/tabs.jsx'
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
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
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

/** Radix Select cannot carry an empty string as an item value. */
const ALL = '__all__'
const PAGE_SIZE = 20

const badgeVariant = tone => {
  if (tone === 'success') return 'success'
  if (tone === 'active') return 'active'
  if (tone === 'destructive') return 'destructive'
  if (tone === 'muted') return 'outline'
  return 'secondary'
}

/** One status badge. */
function StatusBadge({ label, value }) {
  if (!label) return null
  return <Badge variant={badgeVariant(statusTone(label, value))}>{label}</Badge>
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

/** The management page. */
export function KjbApp({ env }) {
  const { t, ctx } = env
  const [tab, setTab] = React.useState('work-item')
  const [query, setQuery] = React.useState('')
  const [type, setType] = React.useState('10')
  const [status, setStatus] = React.useState('')
  const [priority, setPriority] = React.useState('')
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
  const [toast, setToast] = React.useState(undefined)

  const keyword = useDebounced(query)
  const notify = React.useCallback((text, kind = 'ok') => {
    setToast({ text, kind })
  }, [])

  React.useEffect(() => {
    if (toast === undefined) return undefined
    const timer = setTimeout(() => setToast(undefined), 3200)
    return () => clearTimeout(timer)
  }, [toast])

  React.useEffect(() => {
    setPage(1)
  }, [tab, keyword, status, priority, type, category])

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
        if (cancelled) return
        setMeta(dict)
        const types = dict.itemTypes ?? []
        if (types.length > 0 && !types.some(row => String(row.value) === '10')) setType(String(types[0].value))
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
      status: tab === 'work-item' && type !== '' && status !== '' ? status : undefined,
      priority: tab === 'work-item' && type !== '' && priority !== '' ? priority : undefined,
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
  }, [configured, tab, keyword, status, priority, type, category, page, reload, t])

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
  const statusOptions = typeRow?.statuses ?? []
  const categories = meta.categories.length > 0 ? meta.categories : seenCategories
  const totalPages = Math.max(1, Math.ceil(list.total / PAGE_SIZE))

  const openRecord = React.useCallback(async row => {
    setDetailOpen(true)
    setDetailLoading(true)
    setDetail({ kind: row.kind, id: row.id, title: row.title })
    try {
      const data = await api(`/items/${row.kind}/${encodeURIComponent(row.id)}`)
      setDetail(data)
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
      ctx.uiWorkspace.startSession(undefined, { prompt: `${text} `, whenDraftExists: 'append' })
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

  const removeRecord = React.useCallback(async () => {
    const record = detail
    if (record === undefined) return
    try {
      await api(`/items/${record.kind}/${encodeURIComponent(record.item.id)}`, { method: 'DELETE' })
      setDeleteOpen(false)
      setDetailOpen(false)
      setDetail(undefined)
      notify(t('deleted'))
      setReload(value => value + 1)
    } catch (error) {
      notify(describeFailure(error, t), 'error')
    }
  }, [detail, notify, t])

  const saveSettings = React.useCallback(async values => {
    await api('/settings', { method: 'PUT', body: values })
    setDialog(undefined)
    notify(t('settingsSaved'))
    await refreshStatus()
    setReload(value => value + 1)
  }, [notify, refreshStatus, t])

  const columns = tab === 'work-item'
    ? [
      { key: 'code', label: t('colCode'), className: 'w-[110px]' },
      { key: 'title', label: t('colTitle') },
      { key: 'type', label: t('colType'), className: 'w-[90px]' },
      { key: 'status', label: t('colStatus'), className: 'w-[100px]' },
      { key: 'priority', label: t('colPriority'), className: 'w-[80px]' },
      { key: 'owner', label: t('colOwner'), className: 'w-[100px]' },
      { key: 'updated', label: t('colUpdated'), className: 'w-[120px]' },
    ]
    : [
      { key: 'code', label: t('colCode'), className: 'w-[70px]' },
      { key: 'title', label: t('colTitle') },
      { key: 'category', label: t('colCategory'), className: 'w-[120px]' },
      { key: 'status', label: t('colStatus'), className: 'w-[100px]' },
      { key: 'updated', label: t('colUpdated'), className: 'w-[120px]' },
    ]

  return (
    <div className="kjb-root">
      <header className="flex flex-wrap items-center gap-3 px-6 pt-5 pb-3">
        <div className="flex min-w-0 flex-col">
          <h1 className="truncate text-base font-semibold leading-6">{t('panel')}</h1>
          <p className="truncate text-xs text-muted-foreground">
            {configured
              ? `${statusInfo.baseUrl || t('notConfigured')}${statusInfo.version ? ` · v${statusInfo.version}` : ''}`
              : t('notConfigured')}
          </p>
        </div>
        <div className="ml-auto flex items-center gap-1.5">
          <Button variant="ghost" size="icon" title={t('refresh')} aria-label={t('refresh')} onClick={() => setReload(value => value + 1)}>
            <RefreshCw />
          </Button>
          <Button variant="ghost" size="icon" title={t('settingsTitle')} aria-label={t('settingsTitle')} onClick={() => setDialog({ mode: 'settings' })}>
            <Settings2 />
          </Button>
          <Button disabled={!configured} onClick={() => setDialog({ mode: 'create' })}>
            <Plus />
            {t('create')}
          </Button>
        </div>
      </header>

      <div className="flex flex-wrap items-center gap-2 px-6 pb-3">
        <Tabs value={tab} onValueChange={value => setTab(value)}>
          <TabsList>
            <TabsTrigger value="work-item">{t('tabWorkItems')}</TabsTrigger>
            <TabsTrigger value="document">{t('tabDocuments')}</TabsTrigger>
          </TabsList>
        </Tabs>

        <div className="relative min-w-[180px] max-w-[320px] flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={event => setQuery(event.target.value)}
            placeholder={t('searchPlaceholder')}
            aria-label={t('searchPlaceholder')}
            className="pl-8"
          />
        </div>

        {tab === 'work-item' ? (
          <>
            <FilterSelect label={t('filterType')} value={type} onChange={setType} allLabel={t('filterTypeAll')}>
              {meta.itemTypes.map(row => (
                <SelectItem key={String(row.value)} value={String(row.value)}>{row.label}</SelectItem>
              ))}
            </FilterSelect>
            <FilterSelect
              label={t('filterStatus')}
              value={status}
              onChange={setStatus}
              allLabel={t('filterStatusAll')}
              disabled={statusOptions.length === 0 || type === ''}
            >
              {statusOptions.map(row => (
                <SelectItem key={String(row.value)} value={String(row.value)}>{row.label}</SelectItem>
              ))}
            </FilterSelect>
            <FilterSelect label={t('filterPriority')} value={priority} onChange={setPriority} allLabel={t('filterPriorityAll')}>
              {meta.priorities.map(row => (
                <SelectItem key={String(row.value)} value={String(row.value)}>{row.label}</SelectItem>
              ))}
            </FilterSelect>
          </>
        ) : (
          <FilterSelect
            label={t('filterCategory')}
            value={category}
            onChange={setCategory}
            allLabel={t('filterCategoryAll')}
            disabled={categories.length === 0}
          >
            {categories.map(row => (
              <SelectItem key={String(row.value)} value={String(row.value)}>{row.label}</SelectItem>
            ))}
          </FilterSelect>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-auto px-6 pb-2">
        {configured === false && statusInfo !== undefined ? (
          <SetupCard t={t} statusInfo={statusInfo} onOpenSettings={() => setDialog({ mode: 'settings' })} />
        ) : list.error !== undefined ? (
          <div className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">
            {list.error}
          </div>
        ) : list.loading && list.items.length === 0 ? (
          <div className="flex flex-col gap-2 pt-2">
            {Array.from({ length: 6 }, (_, index) => <Skeleton key={index} className="h-10 w-full" />)}
          </div>
        ) : list.items.length === 0 ? (
          <div className="flex h-56 flex-col items-center justify-center gap-2 text-xs text-muted-foreground">
            {tab === 'document' ? <FileText className="size-7" /> : <ClipboardList className="size-7" />}
            <span>{keyword.trim() === '' ? t('emptyList') : t('emptySearch')}</span>
          </div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                {columns.map(column => (
                  <TableHead key={column.key} className={column.className}>{column.label}</TableHead>
                ))}
                <TableHead className="w-[64px] text-right">{t('colActions')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.items.map(row => (
                <TableRow
                  key={`${row.kind}:${row.id}`}
                  className="cursor-pointer"
                  data-selected={detail?.kind === row.kind && String(detail?.id) === String(row.id) ? 'true' : 'false'}
                  onClick={() => void openRecord(row)}
                >
                  <TableCell className="font-mono text-[11px] text-muted-foreground">{row.code || row.id}</TableCell>
                  <TableCell>
                    <div className="flex flex-col">
                      <span className="line-clamp-1 font-medium">{row.title}</span>
                      {row.snippet ? (
                        <span className="line-clamp-1 text-[11px] text-muted-foreground">{row.snippet}</span>
                      ) : null}
                    </div>
                  </TableCell>
                  {tab === 'work-item' ? (
                    <>
                      <TableCell className="text-xs text-muted-foreground">{row.itemTypeLabel || ''}</TableCell>
                      <TableCell><StatusBadge label={row.statusLabel} value={row.status} /></TableCell>
                      <TableCell className="text-xs text-muted-foreground">{row.priorityLabel || ''}</TableCell>
                      <TableCell className="text-xs text-muted-foreground">{row.owner || ''}</TableCell>
                    </>
                  ) : (
                    <>
                      <TableCell className="text-xs text-muted-foreground">{row.categoryName || ''}</TableCell>
                      <TableCell><StatusBadge label={row.statusLabel} value={row.status} /></TableCell>
                    </>
                  )}
                  <TableCell className="text-xs text-muted-foreground">{relativeTime(row.updatedAt)}</TableCell>
                  <TableCell className="text-right">
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      title={t('quote')}
                      aria-label={t('quote')}
                      onClick={event => {
                        event.stopPropagation()
                        quote(row)
                      }}
                    >
                      <Quote className="size-3.5" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </div>

      <footer className="flex shrink-0 items-center gap-2 border-t border-border px-6 py-2 text-xs text-muted-foreground">
        <span>{t('totalCount', { count: list.total })}</span>
        <div className="ml-auto flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon-sm"
            disabled={page <= 1 || list.loading}
            aria-label={t('prev')}
            onClick={() => setPage(value => Math.max(1, value - 1))}
          >
            <ChevronLeft className="size-3.5" />
          </Button>
          <span>{t('pageOf', { page: list.pageNum ?? page, total: totalPages })}</span>
          <Button
            variant="ghost"
            size="icon-sm"
            disabled={page >= totalPages || list.loading}
            aria-label={t('next')}
            onClick={() => setPage(value => Math.min(totalPages, value + 1))}
          >
            <ChevronRight className="size-3.5" />
          </Button>
        </div>
      </footer>

      <Sheet open={detailOpen} onOpenChange={setDetailOpen}>
        <SheetContent>
          {detailLoading ? (
            <div className="flex flex-col gap-3 p-5">
              <Skeleton className="h-6 w-2/3" />
              <Skeleton className="h-4 w-1/3" />
              <Skeleton className="h-40 w-full" />
            </div>
          ) : detail === undefined ? null : (
            <RecordDetail
              record={detail}
              t={t}
              onQuote={() => quote({ kind: detail.kind, id: detail.item.id, title: detail.item.title })}
              onEdit={() => setDialog({ mode: 'edit' })}
              onDelete={() => setDeleteOpen(true)}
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
        <SettingsDialog
          status={statusInfo ?? {}}
          t={t}
          onClose={() => setDialog(undefined)}
          onSave={saveSettings}
        />
      ) : null}

      <AlertDialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <AlertDialogContent>
          <AlertDialogTitle>{t('delete')}</AlertDialogTitle>
          <AlertDialogDescription>
            {t('confirmDelete', { title: detail?.item?.title ?? '' })}
          </AlertDialogDescription>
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

/** A labelled filter select with an "all" row. */
function FilterSelect({ label, value, onChange, allLabel, disabled = false, children }) {
  return (
    <Select
      value={value === '' ? ALL : value}
      onValueChange={next => onChange(next === ALL ? '' : next)}
      disabled={disabled}
    >
      <SelectTrigger className="w-[130px]" aria-label={label}>
        <SelectValue placeholder={label} />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>{allLabel}</SelectItem>
        {children}
      </SelectContent>
    </Select>
  )
}

/** Read-only record view inside the drawer. */
function RecordDetail({ record, t, onQuote, onEdit, onDelete }) {
  const item = record.item
  const body = record.kind === 'document' ? item.content : item.description
  const metaRows = [
    [t('colType'), item.itemTypeLabel],
    [t('colCategory'), item.categoryName],
    [t('fieldOwner'), item.owner],
    [t('fieldStatus'), item.statusLabel],
    [t('fieldPriority'), item.priorityLabel],
    [t('fieldIteration'), item.iteration],
    [t('fieldDue'), item.dueDate],
    [t('fieldCreated'), item.createdAt ? relativeTime(item.createdAt) : ''],
    [t('fieldUpdated'), item.updatedAt ? relativeTime(item.updatedAt) : ''],
  ].filter(([, value]) => value !== undefined && value !== null && value !== '')

  return (
    <>
      <SheetHeader>
        <SheetTitle>{item.title}</SheetTitle>
        <SheetDescription className="flex flex-wrap items-center gap-2">
          {item.code ? <span className="font-mono text-[11px]">{item.code}</span> : null}
          <StatusBadge label={item.statusLabel} value={item.status} />
          {item.priorityLabel ? <Badge variant="secondary">{t('priority')}: {item.priorityLabel}</Badge> : null}
          <span className="font-mono text-[11px] text-muted-foreground">{record.ref}</span>
        </SheetDescription>
      </SheetHeader>
      <SheetBody>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
          {metaRows.map(([label, value]) => (
            <div key={label} className="flex min-w-0 flex-col">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="truncate">{value}</dd>
            </div>
          ))}
        </dl>
        <div className="rounded-md border border-border bg-background px-3 py-3">
          {body ? (
            <pre className="whitespace-pre-wrap break-words font-sans text-[13px] leading-6">{body}</pre>
          ) : (
            <p className="text-xs text-muted-foreground">{t('noBody')}</p>
          )}
        </div>
      </SheetBody>
      <SheetFooter>
        <Button onClick={onQuote}>
          <Quote />
          {t('quote')}
        </Button>
        <Button variant="outline" onClick={onEdit}>
          <Pencil />
          {t('edit')}
        </Button>
        <div className="ml-auto">
          <Button variant="destructive" onClick={onDelete}>
            <Trash2 />
            {t('delete')}
          </Button>
        </div>
      </SheetFooter>
    </>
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
  const statusOptions = typeRow?.statuses ?? []

  const submit = async () => {
    if (title.trim() === '') {
      setError(t('fieldRequired'))
      return
    }
    if (isDocument && categoryId.trim() === '') {
      setError(t('fieldCategoryRequired'))
      return
    }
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
      <DialogContent className={isDocument ? 'w-[min(820px,calc(100vw-48px))]' : undefined}>
        <DialogHeader>
          <DialogTitle>
            {mode === 'create' ? t('create') : t('edit')}
            {isDocument ? t('tabDocuments') : t('tabWorkItems')}
          </DialogTitle>
        </DialogHeader>
        <DialogBody>
          {error === undefined ? null : (
            <div className="rounded-md border border-destructive/30 bg-destructive/5 px-2.5 py-2 text-xs text-destructive">{error}</div>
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
                  <Input
                    id="kjb-category"
                    value={categoryId}
                    inputMode="numeric"
                    placeholder={t('fieldCategoryManual')}
                    onChange={event => setCategoryId(event.target.value)}
                  />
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
                {categories.length === 0 ? <p className="text-[11px] text-muted-foreground">{t('fieldCategoryEmpty')}</p> : null}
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
                <p className="text-[11px] text-muted-foreground">{t('fieldContentHint')}</p>
              </div>
              {mode === 'edit' ? (
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="kjb-note">{t('fieldChangeNote')}</Label>
                  <Input id="kjb-note" value={changeNote} onChange={event => setChangeNote(event.target.value)} />
                  <p className="text-[11px] text-muted-foreground">{t('fieldChangeNoteHint')}</p>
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
            <div className="rounded-md border border-destructive/30 bg-destructive/5 px-2.5 py-2 text-xs text-destructive">{error}</div>
          )}
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="kjb-base">{t('fieldBaseUrl')}</Label>
            <Input id="kjb-base" value={baseUrl} placeholder="https://kjb.example.com" onChange={event => setBaseUrl(event.target.value)} />
            <p className="text-[11px] text-muted-foreground">{t('fieldBaseUrlHint')}</p>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="kjb-keyenv">{t('fieldKeyEnv')}</Label>
              <Input id="kjb-keyenv" value={apiKeyEnv} onChange={event => setApiKeyEnv(event.target.value)} />
              <p className="text-[11px] text-muted-foreground">{t('fieldKeyEnvHint')}</p>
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
            <p className="text-[11px] text-muted-foreground">
              {status.apiKeyConfigured
                ? `${t('keyConfigured')}${status.apiKeyMasked ? ` · ${status.apiKeyMasked}` : ''}`
                : t('keyMissing')}
            </p>
          </div>
          {status.apiKeyConfigured ? (
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <Checkbox checked={clearKey} onCheckedChange={value => setClearKey(value === true)} />
              {t('clearKey')}
            </label>
          ) : null}
          <p className="text-[11px] text-muted-foreground">{t('settingsSecretHint')}</p>

          {test === undefined ? null : (
            <div className="flex flex-col gap-1.5 rounded-md border border-border bg-background px-3 py-2.5 text-xs">
              {test.error === undefined ? null : <span className="text-destructive">{test.error}</span>}
              {[['meta', t('testMeta')], ['workItems', t('testWorkItems')], ['documents', t('testDocuments')]].map(([key, label]) => {
                const entry = test[key]
                if (entry === undefined) return null
                return (
                  <div key={key} className="flex items-center gap-2">
                    {entry.ok ? <CheckCircle2 className="size-3.5 text-success" /> : <XCircle className="size-3.5 text-destructive" />}
                    <span className="text-muted-foreground">{label}</span>
                    <span className="truncate text-muted-foreground/80">
                      {entry.ok ? `${entry.latencyMs} ms` : `${entry.status ?? ''} ${entry.message ?? ''}`.trim()}
                    </span>
                  </div>
                )
              })}
              <span className="text-[11px] text-muted-foreground">{t('testHint')}</span>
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
    <div className="mx-auto mt-10 flex max-w-[520px] flex-col items-start gap-3 rounded-lg border border-border bg-background p-6">
      <div className="flex items-center gap-2">
        <Settings2 className="size-4 text-muted-foreground" />
        <h2 className="text-sm font-semibold">{t('setupTitle')}</h2>
      </div>
      <p className="text-xs leading-5 text-muted-foreground">{t('setupBody')}</p>
      <p className="text-xs leading-5 text-muted-foreground">{t('setupKeyHint')}</p>
      {statusInfo?.error ? <p className="text-xs text-destructive">{statusInfo.error}</p> : null}
      <Button onClick={onOpenSettings}>{t('settingsTitle')}</Button>
    </div>
  )
}
