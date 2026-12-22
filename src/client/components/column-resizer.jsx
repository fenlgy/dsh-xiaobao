/**
 * Drag handle for one resizable table column.
 *
 * The handle lives at the right edge of the header cell. Pointer capture keeps
 * the drag alive outside the 8px target, and the actual width is owned by the
 * table — this component only reports the requested pixels.
 */
import * as React from 'react'

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value))
}

export function ColumnResizer({ column, width, onResize, onReset, label }) {
  const drag = React.useRef(undefined)
  const previousBodyStyle = React.useRef(undefined)
  const [active, setActive] = React.useState(false)

  const restoreBody = () => {
    const previous = previousBodyStyle.current
    previousBodyStyle.current = undefined
    if (previous === undefined || typeof document === 'undefined') return
    document.body.style.cursor = previous.cursor
    document.body.style.userSelect = previous.userSelect
  }

  React.useEffect(() => () => restoreBody(), [])

  const start = event => {
    if (event.button !== 0) return
    const cell = event.currentTarget.parentElement
    if (cell === null) return
    event.preventDefault()
    event.stopPropagation()
    const current = typeof width === 'number' ? width : cell.getBoundingClientRect().width
    drag.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startWidth: current,
      next: Math.round(current),
      moved: false,
    }
    event.currentTarget.setPointerCapture?.(event.pointerId)
    previousBodyStyle.current = {
      cursor: document.body.style.cursor,
      userSelect: document.body.style.userSelect,
    }
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
    setActive(true)
  }

  const move = event => {
    const state = drag.current
    if (state === undefined) return
    const next = Math.round(clamp(
      state.startWidth + (event.clientX - state.startX),
      column.min ?? 48,
      column.max ?? 600,
    ))
    if (next !== state.next) state.moved = true
    state.next = next
    onResize(column.key, next)
  }

  const end = event => {
    const state = drag.current
    if (state === undefined) return
    drag.current = undefined
    try {
      event.currentTarget.releasePointerCapture?.(state.pointerId)
    } catch {
      /* the browser may already have released it */
    }
    restoreBody()
    setActive(false)
  }

  const cancel = event => {
    if (drag.current === undefined) return
    drag.current = undefined
    try {
      event.currentTarget.releasePointerCapture?.(event.pointerId)
    } catch {
      /* ignore */
    }
    restoreBody()
    setActive(false)
  }

  // Reset is a double-click on the handle; keep it separate from the pointerup
  // so a plain click on the handle does not turn an auto column into a fixed one.
  const reset = event => {
    event.preventDefault()
    event.stopPropagation()
    onReset(column.key)
  }

  const onKeyDown = event => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    const cell = event.currentTarget.parentElement
    const current = typeof width === 'number'
      ? width
      : (cell?.getBoundingClientRect().width ?? column.min ?? 48)
    const next = Math.round(clamp(
      current + (event.key === 'ArrowRight' ? 8 : -8),
      column.min ?? 48,
      column.max ?? 600,
    ))
    onResize(column.key, next)
  }

  return (
    <span
      className="kjb-col-resizer"
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={typeof width === 'number' ? width : undefined}
      aria-valuemin={column.min}
      aria-valuemax={column.max}
      title={label}
      tabIndex={0}
      data-active={active ? 'true' : 'false'}
      onPointerDown={start}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={cancel}
      onLostPointerCapture={cancel}
      onDoubleClick={reset}
      onKeyDown={onKeyDown}
      onClick={event => event.stopPropagation()}
    />
  )
}
