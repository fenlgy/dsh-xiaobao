/**
 * Create/edit modal for work items and documents.
 *
 * Layout follows the KJB QA platform's create modal: a wide left column for the
 * title and Markdown body, a 268px property rail on the right, and the submit
 * actions in one row at the bottom. The buttons carry no icons — the labels
 * already say what they do.
 */
import * as React from 'react'
import { FileText, Loader2, X } from 'lucide-react'
import { cn } from '../utils.js'
import { MarkdownEditor } from './markdown-editor.jsx'
import { typeTone } from './type-icon.jsx'
import { Button } from './ui/button.jsx'
import { Input } from './ui/input.jsx'
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from './ui/dialog.jsx'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from './ui/select.jsx'

const TITLE_MAX = 200
const NONE = '__none__'

function splitList(value) {
  return String(value ?? '')
    .split(/[,，]/)
    .map(part => part.trim())
    .filter(Boolean)
}

/** One label + control pair in the right rail. */
function RailField({ label, required = false, hint, children }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-xs text-[var(--color-muted-foreground)]">
        {label}
        {required ? <em className="ml-0.5 text-[var(--kjb-red)] not-italic">*</em> : null}
      </span>
      {children}
      {hint ? <p className="text-[11px] leading-4 text-[var(--color-muted-foreground)]">{hint}</p> : null}
    </div>
  )
}

/**
 * Radix Select cannot hold an empty string, so "nothing chosen" is a sentinel
 * that the callers translate back to `''`.
 */
function FieldSelect({ value, onChange, options, placeholder, noneLabel, allowNone = true, disabled = false }) {
  return (
    <Select
      value={value === '' ? NONE : value}
      onValueChange={next => onChange(next === NONE ? '' : next)}
      disabled={disabled}
    >
      <SelectTrigger className="h-7 px-2 text-[13px]">
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {allowNone ? <SelectItem value={NONE}>{noneLabel ?? placeholder}</SelectItem> : null}
        {options.map(row => (
          <SelectItem key={String(row.value)} value={String(row.value)}>{row.label}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

export function RecordDialog({
  mode,
  kind,
  record,
  meta,
  categories,
  defaultItemType,
  t,
  onClose,
  onSubmit,
}) {
  const isDocument = kind === 'document'
  const initial = record ?? {}
  const titleRef = React.useRef(null)

  const [title, setTitle] = React.useState(initial.title ?? '')
  const [description, setDescription] = React.useState(initial.description ?? '')
  const [content, setContent] = React.useState(initial.content ?? '')
  const [itemType, setItemType] = React.useState(String(initial.itemType ?? defaultItemType ?? (meta.itemTypes[0]?.value ?? 10)))
  const [status, setStatus] = React.useState(initial.status === undefined || initial.status === null ? '' : String(initial.status))
  const [priority, setPriority] = React.useState(initial.priority === undefined || initial.priority === null ? '' : String(initial.priority))
  const [owner, setOwner] = React.useState(initial.owner ?? '')
  const [iteration, setIteration] = React.useState(initial.iteration ?? '')
  const [dueDate, setDueDate] = React.useState(String(initial.dueDate ?? '').slice(0, 10))
  const [expectStart, setExpectStart] = React.useState(String(initial.expectationStart ?? initial.expectStartDate ?? '').slice(0, 10))
  const [labels, setLabels] = React.useState((initial.labels ?? []).join(','))
  const [categoryId, setCategoryId] = React.useState(String(initial.categoryId ?? categories[0]?.value ?? ''))
  const [tags, setTags] = React.useState((initial.tags ?? []).join(','))
  const [changeNote, setChangeNote] = React.useState('')

  const [editorKey, setEditorKey] = React.useState(0)
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState(undefined)
  const [titleError, setTitleError] = React.useState(undefined)

  const typeRow = meta.itemTypes.find(row => String(row.value) === itemType)
  const statusOptions = typeRow?.statuses ?? meta.statuses ?? []
  const typeLabel = isDocument ? t('tabDocuments') : (typeRow?.label ?? t('tabWorkItems'))
  const tone = isDocument
    ? { Icon: FileText, color: 'var(--kjb-blue)', bg: 'var(--kjb-blue-soft)' }
    : typeTone(itemType)

  const descPlaceholder = isDocument
    ? t('editorDocPlaceholder')
    : {
        20: t('editorTaskPlaceholder'),
        30: t('editorBugPlaceholder'),
        40: t('editorEpicPlaceholder'),
      }[String(itemType)] ?? t('editorDescPlaceholder')

  const submit = async (continueCreate = false) => {
    if (busy) return
    if (title.trim() === '') {
      setTitleError(t('fieldRequired'))
      titleRef.current?.focus()
      return
    }
    if (isDocument && categoryId.trim() === '') {
      setError(t('fieldCategoryRequired'))
      return
    }
    setTitleError(undefined)
    setError(undefined)
    setBusy(true)
    const values = { title: title.trim() }
    if (isDocument) {
      values.categoryId = Number(categoryId)
      values.content = content
      values.tags = splitList(tags)
      if (mode === 'edit' && changeNote.trim() !== '') values.changeNote = changeNote.trim()
    } else {
      values.itemType = Number(itemType)
      values.description = description
      values.owner = owner
      values.dueDate = dueDate
      values.labels = splitList(labels)
      if (iteration.trim() !== '') values.iterationName = iteration.trim()
      if (expectStart !== '') values.expectStartDate = expectStart
      if (status !== '') values.status = Number(status)
      if (priority !== '') values.priority = Number(priority)
    }
    try {
      await onSubmit(values, { continueCreate })
      if (continueCreate) {
        // Keep the properties, clear the body, and drop the old undo stack.
        setTitle('')
        setDescription('')
        setContent('')
        setEditorKey(value => value + 1)
        window.requestAnimationFrame(() => titleRef.current?.focus())
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open onOpenChange={next => { if (!next && !busy) onClose() }}>
      <DialogContent
        hideClose
        aria-describedby={undefined}
        className="w-[min(1000px,calc(100vw-48px))] overflow-hidden p-0"
        onInteractOutside={event => event.preventDefault()}
      >
        <div className="flex items-center gap-2 border-b border-border px-5 py-4">
          <span
            className="flex size-[18px] shrink-0 items-center justify-center rounded-[2px]"
            style={{ background: tone.bg, color: tone.color }}
          >
            <tone.Icon className="size-3" strokeWidth={2} aria-hidden="true" />
          </span>
          <DialogTitle className="text-base font-semibold leading-6">
            {mode === 'create' ? t('createVerb') : t('edit')}{typeLabel}
          </DialogTitle>
          <DialogDescription className="sr-only">
            {mode === 'create' ? t('createVerb') : t('edit')}{typeLabel}
          </DialogDescription>
          <button
            type="button"
            className="ml-auto flex size-6 items-center justify-center rounded text-[var(--color-muted-foreground)] transition-colors hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
            aria-label={t('close')}
            disabled={busy}
            onClick={onClose}
          >
            <X className="size-4" />
          </button>
        </div>

        <DialogBody className="min-h-0 flex-1 gap-0 overflow-hidden p-0">
          <div className="flex min-h-0 flex-1">
            <div className="flex min-w-0 flex-1 flex-col gap-4 overflow-auto px-5 py-4">
              {error === undefined ? null : (
                <div className="rounded border border-destructive/30 bg-destructive/5 px-2.5 py-2 text-xs text-destructive">{error}</div>
              )}

              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-xs text-[var(--color-muted-foreground)]">
                    {t('fieldTitle')}
                    <em className="ml-0.5 text-[var(--kjb-red)] not-italic">*</em>
                  </span>
                  <span className="text-[11px] tabular-nums text-[var(--kjb-faint)]">{title.length} / {TITLE_MAX}</span>
                </div>
                <Input
                  ref={titleRef}
                  value={title}
                  maxLength={TITLE_MAX}
                  aria-label={t('fieldTitle')}
                  autoFocus
                  placeholder={t('fieldTitlePlaceholder')}
                  onChange={event => {
                    setTitle(event.target.value)
                    if (titleError !== undefined) setTitleError(undefined)
                  }}
                  onKeyDown={event => {
                    if (event.nativeEvent?.isComposing || event.keyCode === 229) return
                    if (event.key === 'Enter' && !event.shiftKey) {
                      event.preventDefault()
                      void submit(false)
                    }
                  }}
                  className={cn('h-8 text-[13px]', titleError !== undefined && 'border-destructive focus-visible:border-destructive')}
                />
                {titleError === undefined ? null : <p className="text-[11px] text-destructive">{titleError}</p>}
              </div>

              <div className="flex min-h-[236px] flex-1 flex-col gap-1.5">
                <span className="text-xs text-[var(--color-muted-foreground)]">
                  {isDocument ? t('fieldContent') : t('fieldDescription')}
                </span>
                <div className="min-h-[236px] flex-1">
                  <MarkdownEditor
                    key={editorKey}
                    value={isDocument ? content : description}
                    onChange={next => (isDocument ? setContent(next) : setDescription(next))}
                    placeholder={descPlaceholder}
                    fill
                    outline={false}
                    t={t}
                    onSubmit={() => void submit(false)}
                  />
                </div>
              </div>
            </div>

            <aside className="flex w-[268px] shrink-0 flex-col gap-3.5 overflow-auto border-l border-border bg-[var(--kjb-rail-bg)] px-5 py-4">
              {isDocument ? (
                <>
                  <RailField label={t('fieldCategory')} required>
                    {categories.length === 0 ? (
                      <Input
                        value={categoryId}
                        inputMode="numeric"
                        placeholder={t('fieldCategoryManual')}
                        onChange={event => setCategoryId(event.target.value)}
                        className="h-7 text-[13px]"
                      />
                    ) : (
                      <FieldSelect
                        value={categoryId}
                        onChange={setCategoryId}
                        options={categories}
                        placeholder={t('fieldCategory')}
                        allowNone={false}
                      />
                    )}
                  </RailField>
                  {categories.length === 0 ? (
                    <p className="text-[11px] leading-4 text-[var(--color-muted-foreground)]">{t('fieldCategoryEmpty')}</p>
                  ) : null}
                  <RailField label={t('fieldLabels')}>
                    <Input value={tags} placeholder={t('labelsPlaceholder')} onChange={event => setTags(event.target.value)} className="h-7 text-[13px]" />
                  </RailField>
                  <RailField label={t('fieldDocCode')}>
                    <span className="text-[13px] text-[var(--color-muted-foreground)]">
                      {mode === 'edit' ? (initial.code || `#${initial.id}`) : t('docCodeAuto')}
                    </span>
                  </RailField>
                  {mode === 'edit' ? (
                    <RailField label={t('fieldChangeNote')} hint={t('fieldChangeNoteHint')}>
                      <Input value={changeNote} onChange={event => setChangeNote(event.target.value)} className="h-7 text-[13px]" />
                    </RailField>
                  ) : null}
                  <p className="mt-auto rounded border border-dashed border-[var(--kjb-strong-border)] px-3 py-2 text-[11px] leading-4 text-[var(--color-muted-foreground)]">
                    {t('docRailHint')}
                  </p>
                </>
              ) : (
                <>
                  <RailField label={t('fieldType')}>
                    <FieldSelect
                      value={itemType}
                      onChange={next => { setItemType(next); setStatus('') }}
                      options={meta.itemTypes.length > 0 ? meta.itemTypes : [{ value: 10, label: '需求' }]}
                      allowNone={false}
                      placeholder={t('fieldType')}
                    />
                  </RailField>
                  <RailField label={t('fieldStatus')}>
                    <FieldSelect
                      value={status}
                      onChange={setStatus}
                      options={statusOptions}
                      placeholder={t('keepDefault')}
                      noneLabel={t('keepDefault')}
                      allowNone
                    />
                  </RailField>
                  <RailField label={t('fieldPriority')}>
                    <FieldSelect
                      value={priority}
                      onChange={setPriority}
                      options={meta.priorities}
                      placeholder={t('none')}
                      noneLabel={t('none')}
                      allowNone
                    />
                  </RailField>
                  <RailField label={t('fieldOwner')}>
                    <Input value={owner} placeholder={t('unassigned')} onChange={event => setOwner(event.target.value)} className="h-7 text-[13px]" />
                  </RailField>
                  <RailField label={t('fieldIteration')}>
                    <Input value={iteration} placeholder={t('iterationEmpty')} onChange={event => setIteration(event.target.value)} className="h-7 text-[13px]" />
                  </RailField>
                  <RailField label={t('fieldExpectStart')}>
                    <Input type="date" value={expectStart} onChange={event => setExpectStart(event.target.value)} className="h-7 text-[13px]" />
                  </RailField>
                  <RailField label={t('fieldDue')}>
                    <Input type="date" value={dueDate} onChange={event => setDueDate(event.target.value)} className="h-7 text-[13px]" />
                  </RailField>
                  <RailField label={t('fieldLabels')}>
                    <Input value={labels} placeholder={t('labelsPlaceholder')} onChange={event => setLabels(event.target.value)} className="h-7 text-[13px]" />
                  </RailField>
                </>
              )}
            </aside>
          </div>
        </DialogBody>

        <DialogFooter className="justify-start px-5 py-3">
          <Button onClick={() => void submit(false)} disabled={busy}>
            {busy ? <Loader2 className="animate-spin" /> : null}
            {busy ? t('saving') : mode === 'create' ? t('createVerb') : t('save')}
          </Button>
          {mode === 'create' ? (
            <Button variant="outline" onClick={() => void submit(true)} disabled={busy}>
              {t('createContinue')}
            </Button>
          ) : null}
          <Button variant="ghost" onClick={onClose} disabled={busy}>{t('cancel')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
