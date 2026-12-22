import * as React from 'react'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { X } from 'lucide-react'
import { cn } from '../../utils.js'

const Sheet = DialogPrimitive.Root
const SheetTrigger = DialogPrimitive.Trigger
const SheetClose = DialogPrimitive.Close

const SHEET_WIDTH_KEY = 'kjb:sheet-width:v1'
const SHEET_MIN_WIDTH = 720
const SHEET_MAX_WIDTH = 1400

/** Clamp a width to the viewport and the supported range. */
function clampSheetWidth(width) {
  const viewportMax = typeof window === 'undefined' ? SHEET_MAX_WIDTH : window.innerWidth - 80
  const max = Math.max(480, Math.min(SHEET_MAX_WIDTH, viewportMax))
  const min = Math.min(SHEET_MIN_WIDTH, max)
  return Math.max(min, Math.min(max, Math.round(width)))
}

function readSheetWidth() {
  if (typeof window === 'undefined') return undefined
  try {
    const raw = window.localStorage.getItem(SHEET_WIDTH_KEY)
    if (raw === null || raw === '') return undefined
    const value = Number(raw)
    return Number.isFinite(value) && value > 0 ? clampSheetWidth(value) : undefined
  } catch {
    return undefined
  }
}

/**
 * Right-hand drawer used for record details.
 *
 * Animation and the floating close "ear" follow the KJB QA platform drawer:
 * the panel slides in from the right, the inner content fades in, and the close
 * button is a 32px white circle straddling the left edge (half outside) rather
 * than an X in the top-right corner. The left edge also hosts a drag handle that
 * resizes (and remembers) the drawer width.
 */
const SheetContent = React.forwardRef(function SheetContent(
  { className, children, side = 'right', closeLabel = 'Close', resizeLabel = 'Drag to resize, double-click to reset', style: styleProp, ...props },
  ref,
) {
  const contentRef = React.useRef(null)
  const drag = React.useRef(undefined)
  const bodyStyle = React.useRef(undefined)
  const [width, setWidth] = React.useState(readSheetWidth)
  const [resizing, setResizing] = React.useState(false)

  const assignRef = node => {
    contentRef.current = node
    if (typeof ref === 'function') ref(node)
    else if (ref !== null && typeof ref === 'object') ref.current = node
  }

  const restoreBody = () => {
    const previous = bodyStyle.current
    bodyStyle.current = undefined
    if (previous === undefined || typeof document === 'undefined') return
    document.body.style.cursor = previous.cursor
    document.body.style.userSelect = previous.userSelect
  }

  React.useEffect(() => () => restoreBody(), [])

  const startResize = event => {
    if (event.button !== 0) return
    const content = contentRef.current
    if (content === null) return
    event.preventDefault()
    event.stopPropagation()
    const startWidth = content.getBoundingClientRect().width
    drag.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startWidth,
      next: Math.round(startWidth),
      moved: false,
    }
    event.currentTarget.setPointerCapture?.(event.pointerId)
    bodyStyle.current = {
      cursor: document.body.style.cursor,
      userSelect: document.body.style.userSelect,
    }
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
    setResizing(true)
  }

  const moveResize = event => {
    const state = drag.current
    if (state === undefined) return
    const next = clampSheetWidth(state.startWidth + (state.startX - event.clientX))
    if (next !== state.next) state.moved = true
    state.next = next
    setWidth(next)
  }

  const finishResize = event => {
    const state = drag.current
    if (state === undefined) return
    drag.current = undefined
    try {
      event.currentTarget.releasePointerCapture?.(state.pointerId)
    } catch {
      /* capture may already be released */
    }
    restoreBody()
    setResizing(false)
    if (state.moved) {
      try {
        window.localStorage.setItem(SHEET_WIDTH_KEY, String(state.next))
      } catch {
        /* storage is optional; resize still applies for this session */
      }
    }
  }

  const cancelResize = event => {
    const state = drag.current
    if (state === undefined) return
    drag.current = undefined
    try {
      event.currentTarget.releasePointerCapture?.(state.pointerId)
    } catch {
      /* ignore */
    }
    restoreBody()
    setResizing(false)
  }

  const resetWidth = event => {
    event.preventDefault()
    event.stopPropagation()
    setWidth(undefined)
    try {
      window.localStorage.removeItem(SHEET_WIDTH_KEY)
    } catch {
      /* ignore */
    }
  }

  const onResizeKeyDown = event => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    const content = contentRef.current
    const current = width ?? content?.getBoundingClientRect().width ?? SHEET_MIN_WIDTH
    const next = clampSheetWidth(current + (event.key === 'ArrowLeft' ? 16 : -16))
    setWidth(next)
    try {
      window.localStorage.setItem(SHEET_WIDTH_KEY, String(next))
    } catch {
      /* ignore */
    }
  }

  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="kjb-sheet-overlay fixed inset-0 z-[60] bg-black/30" />
      <DialogPrimitive.Content
        ref={assignRef}
        className={cn(
          'kjb-sheet-content kjb-portal fixed top-0 z-[65] flex h-full w-[min(1080px,94vw)] flex-col border-border bg-popover text-popover-foreground shadow-2xl outline-none',
          side === 'right' ? 'right-0 border-l' : 'left-0 border-r',
          className,
        )}
        style={{
          ...(width === undefined ? null : { width: `${width}px` }),
          maxWidth: 'calc(100vw - 80px)',
          ...styleProp,
        }}
        {...props}
      >
        <div className="kjb-sheet-inner flex h-full min-h-0 flex-col">{children}</div>
        <span
          className="kjb-sheet-resizer"
          role="separator"
          aria-orientation="vertical"
          aria-label={resizeLabel}
          title={resizeLabel}
          tabIndex={0}
          data-active={resizing ? 'true' : 'false'}
          onPointerDown={startResize}
          onPointerMove={moveResize}
          onPointerUp={finishResize}
          onPointerCancel={cancelResize}
          onLostPointerCapture={cancelResize}
          onDoubleClick={resetWidth}
          onKeyDown={onResizeKeyDown}
        />
        <DialogPrimitive.Close
          className="kjb-sheet-close"
          aria-label={closeLabel}
          title={closeLabel}
        >
          <X className="size-3.5" />
          <span className="sr-only">{closeLabel}</span>
        </DialogPrimitive.Close>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  )
})

function SheetHeader({ className, ...props }) {
  return <div className={cn('flex shrink-0 flex-col gap-2 border-b border-border px-5 py-4', className)} {...props} />
}

function SheetBody({ className, ...props }) {
  return <div className={cn('flex min-h-0 flex-1 flex-col gap-4 overflow-auto px-5 py-4', className)} {...props} />
}

function SheetFooter({ className, ...props }) {
  return <div className={cn('flex shrink-0 flex-wrap items-center gap-2 border-t border-border px-5 py-3', className)} {...props} />
}

/** Accessible sheet title. */
const SheetTitle = React.forwardRef(function SheetTitle({ className, ...props }, ref) {
  return <DialogPrimitive.Title ref={ref} className={cn('text-base font-semibold leading-6', className)} {...props} />
})

/** Optional sheet description. */
const SheetDescription = React.forwardRef(function SheetDescription({ className, ...props }, ref) {
  return <DialogPrimitive.Description ref={ref} className={cn('text-xs text-muted-foreground', className)} {...props} />
})

export { Sheet, SheetTrigger, SheetClose, SheetContent, SheetHeader, SheetBody, SheetFooter, SheetTitle, SheetDescription }
