/**
 * Markdown editor: a source textarea with the same toolbar, outline and
 * keyboard behaviour as the KJB QA platform's editor, without turning the
 * stored body into HTML. The Markdown text stays the single source of truth,
 * so editing an existing PRD can never drop syntax the preview does not know.
 */
import * as React from 'react'
import {
  Bold,
  Braces,
  Check,
  Code,
  Highlighter,
  Image as ImageIcon,
  Italic,
  Link2,
  List,
  ListOrdered,
  ListTodo,
  Palette,
  Quote,
  Redo2,
  Strikethrough,
  Table,
  Underline,
  Undo2,
  X,
} from 'lucide-react'
import { Markdown } from '../markdown.jsx'
import { cn } from '../utils.js'
import { Button } from './ui/button.jsx'
import { Input } from './ui/input.jsx'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select.jsx'

/** Same palette as the QA platform, so copied text keeps its meaning. */
const TEXT_COLORS = [
  { label: '默认', value: '' },
  { label: '深灰', value: '#1d2129' },
  { label: '次要', value: '#4e5969' },
  { label: '品牌蓝', value: '#0052d9' },
  { label: '成功绿', value: '#00b42a' },
  { label: '警告橙', value: '#ff7d00' },
  { label: '危险红', value: '#f53f3f' },
  { label: '紫色', value: '#722ed1' },
]

const HEADING_LEVELS = [0, 1, 2, 3, 4, 5, 6]

/** Line bounds around a caret. */
function lineBounds(text, position) {
  const start = text.lastIndexOf('\n', Math.max(0, position - 1)) + 1
  const found = text.indexOf('\n', position)
  const end = found < 0 ? text.length : found
  return { start, end, line: text.slice(start, end) }
}

/** Heading level of the line the caret sits on (0 = paragraph). */
function headingAt(text, position) {
  const { line } = lineBounds(text, position)
  const match = /^(#{1,6})\s+/.exec(line)
  return match === null ? 0 : match[1].length
}

/** Headings outside fenced code blocks, with the offsets the outline jumps to. */
function outlineOf(text) {
  const rows = []
  let offset = 0
  let fenced = false
  for (const [index, line] of text.split('\n').entries()) {
    if (/^\s*```/.test(line)) fenced = !fenced
    if (!fenced) {
      const match = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line)
      if (match !== null) {
        rows.push({ level: match[1].length, text: match[2], offset, line: index })
      }
    }
    offset += line.length + 1
  }
  return rows
}

/** Toggle a line prefix, preserving each line's indentation. */
function toggleLines(lines, kind) {
  const patterns = {
    bullet: /^(\s*)[-*+]\s+/,
    ordered: /^(\s*)\d+\.\s+/,
    task: /^(\s*)[-*+]\s+\[[ xX]\]\s+/,
    quote: /^(\s*)>\s?/,
  }
  const pattern = patterns[kind]
  const taskPattern = /^(\s*)[-*+]\s+\[[ xX]\]\s+/
  const filled = lines.filter(line => line.trim() !== '')
  const allHave = filled.length > 0 && filled.every(line => {
    if (!pattern.test(line)) return false
    // A task line also matches the bullet pattern; converting bullets must not
    // eat the "- " of a task and leave "[ ] text" behind.
    return kind !== 'bullet' || !taskPattern.test(line)
  })
  return lines.map((line, index) => {
    if (line.trim() === '') return line
    if (allHave) return line.replace(pattern, (_match, indent) => indent)
    const indent = /^\s*/.exec(line)[0]
    const body = line.slice(indent.length)
    const clean = kind === 'quote'
      ? body
      : body.replace(/^([-*+]|\d+\.)\s+(?:\[[ xX]\]\s+)?/, '')
    if (kind === 'ordered') return `${indent}${index + 1}. ${clean}`
    if (kind === 'task') return `${indent}- [ ] ${clean}`
    if (kind === 'quote') return `${indent}> ${clean}`
    return `${indent}- ${clean}`
  })
}

/** A toolbar icon button; mousedown is swallowed so the caret stays put. */
function ToolButton({ label, active = false, disabled = false, onClick, children }) {
  return (
    <button
      type="button"
      className="kjb-md-btn"
      data-active={active ? 'true' : 'false'}
      title={label}
      aria-label={label}
      disabled={disabled}
      onMouseDown={event => event.preventDefault()}
      onClick={onClick}
    >
      {children}
    </button>
  )
}

export function MarkdownEditor({
  value,
  onChange,
  placeholder,
  height = 236,
  fill = false,
  outline = true,
  toolbar = true,
  autoFocus = false,
  onSubmit,
  onCancel,
  t,
  className,
}) {
  const text = String(value ?? '')
  const tr = React.useCallback((key, params) => (typeof t === 'function' ? t(key, params) : key), [t])

  const rootRef = React.useRef(null)
  const colorAnchorRef = React.useRef(null)
  const textareaRef = React.useRef(null)
  const pendingSelection = React.useRef(undefined)
  const history = React.useRef({ stack: [{ value: text, start: 0, end: 0 }], index: 0, typingAt: 0 })
  const lastInit = React.useRef(text)

  const [preview, setPreview] = React.useState(false)
  const [colorOpen, setColorOpen] = React.useState(false)
  const [color, setColor] = React.useState('')
  const [colorPos, setColorPos] = React.useState({ left: 0, top: 0 })
  const [panel, setPanel] = React.useState(undefined)
  const [caret, setCaret] = React.useState(0)

  // A record switch inside the same mount must not undo into the previous body.
  if (lastInit.current !== text && history.current.stack.length === 1) {
    lastInit.current = text
    history.current = { stack: [{ value: text, start: 0, end: 0 }], index: 0, typingAt: 0 }
  }

  const outlineRows = React.useMemo(() => outlineOf(text), [text])
  const activeOutline = React.useMemo(() => {
    let active = -1
    for (const [index, row] of outlineRows.entries()) if (row.offset <= caret) active = index
    return active
  }, [outlineRows, caret])
  const headingValue = String(headingAt(text, caret))

  const focusEditor = React.useCallback((start, end) => {
    const textarea = textareaRef.current
    if (textarea === null) return
    textarea.focus()
    textarea.setSelectionRange(start, end)
    setCaret(end)
  }, [])

  const selectNow = focusEditor

  React.useEffect(() => {
    if (pendingSelection.current === undefined) return
    const { start, end } = pendingSelection.current
    pendingSelection.current = undefined
    focusEditor(start, end)
  }, [text, focusEditor])

  React.useEffect(() => {
    if (autoFocus) textareaRef.current?.focus()
  }, [autoFocus])

  React.useEffect(() => {
    if (!colorOpen && panel === undefined) return undefined
    const onPointerDown = event => {
      if (rootRef.current?.contains(event.target)) return
      setColorOpen(false)
      setPanel(undefined)
    }
    document.addEventListener('mousedown', onPointerDown, true)
    return () => document.removeEventListener('mousedown', onPointerDown, true)
  }, [colorOpen, panel])

  /*
   * Escape belongs to the innermost layer. Radix listens on document capture,
   * so an editor without its own capture listener would close the whole sheet
   * while the user only wanted to leave the textarea. Intercept at window
   * capture, handle the panel first, then the edit session.
   */
  React.useEffect(() => {
    const onEscape = event => {
      if (event.key !== 'Escape' || event.isComposing) return
      const root = rootRef.current
      const target = event.target
      if (root === null || !(root.contains(target) || root.contains(document.activeElement))) return
      if (panel !== undefined) {
        event.preventDefault()
        event.stopPropagation()
        setPanel(undefined)
        return
      }
      if (colorOpen) {
        event.preventDefault()
        event.stopPropagation()
        setColorOpen(false)
        return
      }
      if (preview) {
        event.preventDefault()
        event.stopPropagation()
        setPreview(false)
        return
      }
      if (onCancel !== undefined) {
        event.preventDefault()
        event.stopPropagation()
        onCancel()
      }
    }
    window.addEventListener('keydown', onEscape, true)
    return () => window.removeEventListener('keydown', onEscape, true)
  }, [panel, colorOpen, preview, onCancel])

  const record = (next, start, end, coalesce) => {
    const state = history.current
    const now = Date.now()
    if (coalesce && now - state.typingAt < 800 && state.index === state.stack.length - 1) {
      state.stack[state.index] = { value: next, start, end }
    } else {
      state.stack = state.stack.slice(0, state.index + 1)
      state.stack.push({ value: next, start, end })
      state.index = state.stack.length - 1
    }
    state.typingAt = coalesce ? now : 0
  }

  const commit = (next, start, end, options = {}) => {
    if (next === text) {
      selectNow(start, end)
      return
    }
    record(next, start, end, options.coalesce === true)
    onChange?.(next)
    pendingSelection.current = { start, end }
  }

  const handleChange = event => {
    const next = event.target.value
    record(next, event.target.selectionStart, event.target.selectionEnd, true)
    onChange?.(next)
    setCaret(event.target.selectionStart)
  }

  const undo = () => {
    const state = history.current
    if (state.index <= 0) return
    state.index -= 1
    state.typingAt = 0
    const entry = state.stack[state.index]
    onChange?.(entry.value)
    pendingSelection.current = { start: entry.start, end: entry.end }
  }

  const redo = () => {
    const state = history.current
    if (state.index >= state.stack.length - 1) return
    state.index += 1
    state.typingAt = 0
    const entry = state.stack[state.index]
    onChange?.(entry.value)
    pendingSelection.current = { start: entry.start, end: entry.end }
  }

  /** Selection read from the textarea, not from React state. */
  const selection = () => {
    const textarea = textareaRef.current
    const start = textarea?.selectionStart ?? text.length
    const end = textarea?.selectionEnd ?? text.length
    return { start, end, selected: text.slice(start, end) }
  }

  const applyInline = (prefix, suffix, sample) => {
    const { start, end, selected } = selection()
    const before = text.slice(0, start)
    const after = text.slice(end)
    if (selected.length >= prefix.length + suffix.length && selected.startsWith(prefix) && selected.endsWith(suffix)) {
      const inner = selected.slice(prefix.length, selected.length - suffix.length)
      commit(before + inner + after, start, start + inner.length)
      return
    }
    if (before.endsWith(prefix) && after.startsWith(suffix)) {
      commit(
        before.slice(0, -prefix.length) + selected + after.slice(suffix.length),
        start - prefix.length,
        start - prefix.length + selected.length,
      )
      return
    }
    const inner = selected === '' ? sample : selected
    commit(before + prefix + inner + suffix + after, start + prefix.length, start + prefix.length + inner.length)
  }

  const applyItalic = () => {
    const { start, end, selected } = selection()
    const before = text.slice(0, start)
    const after = text.slice(end)
    // Already bold+italic: drop one star on each side, keep bold.
    if (before.endsWith('***') && after.startsWith('***')) {
      commit(before.slice(0, -1) + selected + after.slice(1), start - 1, start - 1 + selected.length)
      return
    }
    // Bold only: nest italic inside it instead of rewriting bold as italic.
    if (before.endsWith('**') && after.startsWith('**')) {
      const inner = selected === '' ? '斜体' : selected
      commit(`${before}*${inner}*${after}`, start + 1, start + 1 + inner.length)
      return
    }
    applyInline('*', '*', '斜体')
  }

  const applyHeading = level => {
    const textarea = textareaRef.current
    const position = textarea?.selectionStart ?? 0
    const endPosition = textarea?.selectionEnd ?? position
    const start = lineBounds(text, position).start
    const end = lineBounds(text, endPosition).end
    const block = text.slice(start, end)
    const lines = block.split('\n')
    const allSame = lines.every(line => {
      const match = /^(#{1,6})\s+/.exec(line)
      if (level === 0) return match === null
      return match !== null && match[1].length === level
    })
    const nextLines = lines.map(line => {
      const match = /^(#{1,6})\s+/.exec(line)
      const body = match === null ? line : line.slice(match[0].length)
      if (allSame || level === 0) return body
      return `${'#'.repeat(level)} ${body}`
    })
    const nextBlock = nextLines.join('\n')
    const next = text.slice(0, start) + nextBlock + text.slice(end)
    const delta = nextBlock.length - block.length
    const nextCaret = Math.max(start, position + delta)
    commit(next, nextCaret, nextCaret)
  }

  const applyLines = kind => {
    const textarea = textareaRef.current
    const position = textarea?.selectionStart ?? 0
    const endPosition = textarea?.selectionEnd ?? position
    const start = lineBounds(text, position).start
    const tail = lineBounds(text, endPosition).end
    const block = text.slice(start, tail)
    const nextBlock = toggleLines(block.split('\n'), kind).join('\n')
    if (nextBlock === block) return
    const delta = nextBlock.length - block.length
    const nextCaret = Math.max(start, position + delta)
    commit(text.slice(0, start) + nextBlock + text.slice(tail), nextCaret, nextCaret)
  }

  const applyCodeBlock = () => {
    const { start, end, selected } = selection()
    const before = text.slice(0, start)
    const after = text.slice(end)
    if (/^```/.test(selected) && /```\s*$/.test(selected)) {
      const inner = selected.replace(/^```[^\n]*\n?/, '').replace(/\n?```\s*$/, '')
      commit(before + inner + after, start, start + inner.length)
      return
    }
    const lead = start > 0 && before.endsWith('\n') ? '' : '\n'
    const body = selected === '' ? '' : selected
    const block = `${lead}\`\`\`\n${body}\n\`\`\`\n`
    const caret = start + lead.length + 4 + body.length
    commit(before + block + after, caret, caret)
  }

  const insertTable = () => {
    const { start, end } = selection()
    const before = text.slice(0, start)
    const after = text.slice(end)
    const lead = before === '' || before.endsWith('\n') ? '' : '\n'
    const tail = after !== '' && !after.startsWith('\n') ? '\n' : ''
    const table = '| 列 1 | 列 2 | 列 3 |\n| --- | --- | --- |\n| 内容 | 内容 | 内容 |\n'
    const next = before + lead + table + tail + after
    const first = start + lead.length + 2
    commit(next, first, first + 3)
  }

  const openPanel = mode => {
    const { start, end, selected } = selection()
    setColorOpen(false)
    if (mode === 'link') {
      const match = /^\[([^\]]*)\]\(([^)]*)\)$/.exec(selected)
      setPanel({ mode, href: match?.[2] ?? '', label: match?.[1] ?? selected, start, end, selected })
    } else {
      const match = /^!\[([^\]]*)\]\(([^)]*)\)$/.exec(selected)
      setPanel({ mode, href: match?.[2] ?? '', label: match?.[1] ?? '', start, end, selected })
    }
  }

  const confirmPanel = () => {
    if (panel === undefined) return
    const href = panel.href.trim()
    if (href === '') return
    const label = panel.label.trim() || href
    const snippet = panel.mode === 'image' ? `![${label}](${href})` : `[${label}](${href})`
    const next = text.slice(0, panel.start) + snippet + text.slice(panel.end)
    commit(next, panel.start, panel.start + snippet.length)
    setPanel(undefined)
  }

  const applyColor = next => {
    setColor(next)
    setColorOpen(false)
    const { start, end, selected } = selection()
    const before = text.slice(0, start)
    const after = text.slice(end)
    if (next === '') {
      const opening = /<span style="color:[^"]*">$/.exec(before)
      if (opening !== null && after.startsWith('</span>')) {
        commit(
          before.slice(0, -opening[0].length) + selected + after.slice('</span>'.length),
          start - opening[0].length,
          start - opening[0].length + selected.length,
        )
      }
      return
    }
    applyInline(`<span style="color:${next}">`, '</span>', '文字')
  }

  const isActive = (prefix, suffix) => {
    const { start, end } = selection()
    const selected = text.slice(start, end)
    if (selected.length >= prefix.length + suffix.length && selected.startsWith(prefix) && selected.endsWith(suffix)) return true
    return text.slice(0, start).endsWith(prefix) && text.slice(end).startsWith(suffix)
  }

  /** Whether the caret's line already carries a block prefix. */
  const lineActive = kind => {
    const { line } = lineBounds(text, caret)
    if (kind === 'task') return /^\s*[-*+]\s+\[[ xX]\]\s+/.test(line)
    if (kind === 'bullet') return /^\s*[-*+]\s+/.test(line) && !/^\s*[-*+]\s+\[[ xX]\]\s+/.test(line)
    if (kind === 'ordered') return /^\s*\d+\.\s+/.test(line)
    if (kind === 'quote') return /^\s*>\s?/.test(line)
    return false
  }

  const onKeyDown = event => {
    // Never act on the Enter that confirms an IME composition.
    if (event.nativeEvent?.isComposing || event.keyCode === 229) return
    const modifier = event.metaKey || event.ctrlKey
    if (modifier && event.key.toLowerCase() === 'enter') {
      event.preventDefault()
      onSubmit?.()
      return
    }
    if (modifier) {
      const key = event.key.toLowerCase()
      if (key === 'b') { event.preventDefault(); applyInline('**', '**', '加粗'); return }
      if (key === 'i') { event.preventDefault(); applyItalic(); return }
      if (key === 'u') { event.preventDefault(); applyInline('<u>', '</u>', '下划线'); return }
      if (key === 'k') { event.preventDefault(); openPanel('link'); return }
    }
    if (event.key === 'Enter' && !event.shiftKey && panel === undefined) {
      const textarea = event.currentTarget
      const position = textarea.selectionStart
      if (position !== textarea.selectionEnd) return
      const { start, line } = lineBounds(text, position)
      const match = /^(\s*)([-*+]|\d+\.)\s+(\[[ xX]\]\s+)?(.*)$/.exec(line)
      if (match === null) return
      event.preventDefault()
      const [, indent, marker, task, content] = match
      if (content.trim() === '') {
        const next = text.slice(0, start) + '\n' + text.slice(position)
        commit(next, start + 1, start + 1)
        return
      }
      const nextMarker = /^\d+\.$/.test(marker) ? `${Number.parseInt(marker, 10) + 1}.` : marker
      const insert = `\n${indent}${nextMarker} ${task === undefined ? '' : '[ ] '}`
      const next = text.slice(0, position) + insert + text.slice(position)
      commit(next, position + insert.length, position + insert.length)
    }
  }

  const jumpTo = row => {
    const textarea = textareaRef.current
    if (textarea === null) return
    textarea.focus()
    textarea.setSelectionRange(row.offset, row.offset)
    // Line height is fixed by CSS; wrapping can make this approximate, which is
    // still close enough to land on the heading.
    textarea.scrollTop = Math.max(0, row.line * 24 - 24)
    setCaret(row.offset)
  }

  const headingLabel = level => tr(`mdHeading${level}`)
  const count = text.length
  const toolsDisabled = preview

  return (
    <div
      ref={rootRef}
      className={cn('kjb-md-editor', className)}
      data-fill={fill ? 'true' : 'false'}
      data-preview={preview ? 'true' : 'false'}
      style={fill ? undefined : { height: `${height}px` }}
    >
      {toolbar ? (
        <div className="kjb-md-toolbar" onScroll={() => { if (colorOpen) setColorOpen(false) }}>
          <div className="kjb-md-heading-wrap">
            <Select value={headingValue} onValueChange={next => applyHeading(Number(next))} disabled={toolsDisabled}>
              <SelectTrigger className="kjb-md-heading" aria-label={tr('mdHeading')}>
                <SelectValue>{headingLabel(Number(headingValue))}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {HEADING_LEVELS.map(level => (
                  <SelectItem key={level} value={String(level)}>{headingLabel(level)}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <span className="kjb-md-sep" />
          <ToolButton label={tr('mdBold')} active={!toolsDisabled && isActive('**', '**')} disabled={toolsDisabled} onClick={() => applyInline('**', '**', '加粗')}><Bold /></ToolButton>
          <ToolButton
            label={tr('mdItalic')}
            active={!toolsDisabled && isActive('*', '*') && (!isActive('**', '**') || isActive('***', '***'))}
            disabled={toolsDisabled}
            onClick={applyItalic}
          ><Italic /></ToolButton>
          <ToolButton label={tr('mdUnderline')} active={!toolsDisabled && isActive('<u>', '</u>')} disabled={toolsDisabled} onClick={() => applyInline('<u>', '</u>', '下划线')}><Underline /></ToolButton>
          <ToolButton label={tr('mdStrike')} active={!toolsDisabled && isActive('~~', '~~')} disabled={toolsDisabled} onClick={() => applyInline('~~', '~~', '删除线')}><Strikethrough /></ToolButton>
          <ToolButton label={tr('mdCode')} active={!toolsDisabled && isActive('`', '`')} disabled={toolsDisabled} onClick={() => applyInline('`', '`', '代码')}><Code /></ToolButton>

          <span className="kjb-md-pop" ref={colorAnchorRef}>
            <ToolButton
              label={tr('mdColor')}
              disabled={toolsDisabled}
              onClick={() => {
                setPanel(undefined)
                const anchor = colorAnchorRef.current
                const root = rootRef.current
                if (anchor !== null && root !== null) {
                  const box = anchor.getBoundingClientRect()
                  const host = root.getBoundingClientRect()
                  setColorPos({
                    left: Math.max(6, Math.min(box.left - host.left, root.clientWidth - 118)),
                    top: box.bottom - host.top + 4,
                  })
                }
                setColorOpen(open => !open)
              }}
            >
              <span className="kjb-md-color">
                <Palette />
                <span className="kjb-md-color-bar" style={{ background: color === '' ? 'currentColor' : color }} />
              </span>
            </ToolButton>
          </span>

          <ToolButton label={tr('mdHighlight')} active={!toolsDisabled && isActive('<mark>', '</mark>')} disabled={toolsDisabled} onClick={() => applyInline('<mark>', '</mark>', '高亮')}><Highlighter /></ToolButton>
          <ToolButton label={tr('mdLink')} disabled={toolsDisabled} onClick={() => openPanel('link')}><Link2 /></ToolButton>

          <span className="kjb-md-sep" />
          <ToolButton label={tr('mdBullet')} active={!toolsDisabled && lineActive('bullet')} disabled={toolsDisabled} onClick={() => applyLines('bullet')}><List /></ToolButton>
          <ToolButton label={tr('mdOrdered')} active={!toolsDisabled && lineActive('ordered')} disabled={toolsDisabled} onClick={() => applyLines('ordered')}><ListOrdered /></ToolButton>
          <ToolButton label={tr('mdTask')} active={!toolsDisabled && lineActive('task')} disabled={toolsDisabled} onClick={() => applyLines('task')}><ListTodo /></ToolButton>
          <ToolButton label={tr('mdQuote')} active={!toolsDisabled && lineActive('quote')} disabled={toolsDisabled} onClick={() => applyLines('quote')}><Quote /></ToolButton>
          <ToolButton label={tr('mdCodeBlock')} disabled={toolsDisabled} onClick={applyCodeBlock}><Braces /></ToolButton>

          <span className="kjb-md-sep" />
          <ToolButton label={tr('mdTable')} disabled={toolsDisabled} onClick={insertTable}><Table /></ToolButton>
          <ToolButton label={tr('mdImage')} disabled={toolsDisabled} onClick={() => openPanel('image')}><ImageIcon /></ToolButton>

          <span className="kjb-md-sep" />
          <ToolButton label={tr('mdUndo')} disabled={toolsDisabled || history.current.index <= 0} onClick={undo}><Undo2 /></ToolButton>
          <ToolButton label={tr('mdRedo')} disabled={toolsDisabled || history.current.index >= history.current.stack.length - 1} onClick={redo}><Redo2 /></ToolButton>

          <span className="kjb-md-grow" />
          <div className="kjb-md-tail">
            <span className="kjb-md-count">{tr('mdChars', { count })}</span>
            <div className="kjb-md-modes" role="tablist" aria-label={tr('mdMode')}>
              <button type="button" role="tab" aria-selected={preview ? 'false' : 'true'} data-active={preview ? 'false' : 'true'} onClick={() => { setPanel(undefined); setColorOpen(false); setPreview(false); focusEditor(caret, caret) }}>{tr('mdEdit')}</button>
              <button type="button" role="tab" aria-selected={preview ? 'true' : 'false'} data-active={preview ? 'true' : 'false'} onClick={() => { setPanel(undefined); setColorOpen(false); setPreview(true) }}>{tr('mdPreview')}</button>
            </div>
          </div>
        </div>
      ) : null}

      {colorOpen ? (
        <div
          className="kjb-md-color-panel"
          role="menu"
          aria-label={tr('mdColor')}
          style={{ left: `${colorPos.left}px`, top: `${colorPos.top}px` }}
        >
          {TEXT_COLORS.map(row => (
            <button
              key={row.value || 'default'}
              type="button"
              className="kjb-md-color-dot"
              data-default={row.value === '' ? 'true' : 'false'}
              data-active={color === row.value ? 'true' : 'false'}
              style={row.value === '' ? undefined : { background: row.value }}
              title={row.label}
              aria-label={row.label}
              onMouseDown={event => event.preventDefault()}
              onClick={() => applyColor(row.value)}
            >
              {color === row.value ? <Check /> : null}
            </button>
          ))}
        </div>
      ) : null}

      {panel !== undefined ? (
        <div className="kjb-md-panel" role="dialog" aria-label={panel.mode === 'image' ? tr('mdImage') : tr('mdLink')}>
          <div className="flex items-center gap-2">
            <Input
              value={panel.href}
              autoFocus
              placeholder={panel.mode === 'image' ? tr('mdImageAddress') : tr('mdLinkAddress')}
              aria-label={panel.mode === 'image' ? tr('mdImageAddress') : tr('mdLinkAddress')}
              onChange={event => setPanel({ ...panel, href: event.target.value })}
              onKeyDown={event => {
                if (event.key === 'Enter') { event.preventDefault(); confirmPanel() }
                if (event.key === 'Escape') { event.preventDefault(); setPanel(undefined) }
              }}
            />
            <Input
              value={panel.label}
              placeholder={panel.mode === 'image' ? tr('mdImageAlt') : tr('mdLinkText')}
              aria-label={panel.mode === 'image' ? tr('mdImageAlt') : tr('mdLinkText')}
              onChange={event => setPanel({ ...panel, label: event.target.value })}
              onKeyDown={event => {
                if (event.key === 'Enter') { event.preventDefault(); confirmPanel() }
                if (event.key === 'Escape') { event.preventDefault(); setPanel(undefined) }
              }}
            />
          </div>
          <div className="mt-2 flex items-center justify-end gap-1.5">
            <Button size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={() => setPanel(undefined)}>{tr('mdCancel')}</Button>
            <Button size="sm" className="h-6 px-2 text-xs" disabled={panel.href.trim() === ''} onClick={confirmPanel}>{tr('mdConfirm')}</Button>
            <button type="button" className="ml-1 text-muted-foreground hover:text-foreground" aria-label={tr('mdClose')} onClick={() => setPanel(undefined)}>
              <X className="size-3.5" />
            </button>
          </div>
        </div>
      ) : null}

      <div className="kjb-md-surface">
        {preview ? (
          <div className="kjb-md-preview"><Markdown text={text} /></div>
        ) : (
          <textarea
            ref={textareaRef}
            className="kjb-md-input"
            aria-label={tr('mdEditor')}
            value={text}
            placeholder={placeholder ?? tr('mdPlaceholder')}
            spellCheck={false}
            disabled={false}
            style={outline && outlineRows.length > 0 ? { paddingRight: 42 } : undefined}
            onChange={handleChange}
            onKeyDown={onKeyDown}
            onSelect={event => setCaret(event.currentTarget.selectionStart)}
            onClick={event => setCaret(event.currentTarget.selectionStart)}
            onKeyUp={event => setCaret(event.currentTarget.selectionStart)}
            onFocus={event => setCaret(event.currentTarget.selectionStart)}
          />
        )}
        {outline && outlineRows.length > 0 && !preview ? (
          <nav className="kjb-md-outline" aria-label={tr('mdOutline')}>
            {outlineRows.map((row, index) => (
              <button
                key={`${row.offset}:${row.text}`}
                type="button"
                className="kjb-md-outline-item"
                data-active={index === activeOutline ? 'true' : 'false'}
                title={row.text}
                onClick={() => jumpTo(row)}
              >
                <span className="kjb-md-outline-bar" style={{ width: `${8 + Math.min(6, row.level) * 2}px` }} />
                <span className="kjb-md-outline-text" style={{ paddingLeft: `${(row.level - 1) * 10}px` }}>{row.text}</span>
              </button>
            ))}
          </nav>
        ) : null}
      </div>
    </div>
  )
}
