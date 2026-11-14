import * as React from 'react'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { X } from 'lucide-react'
import { cn } from '../../utils.js'

const Sheet = DialogPrimitive.Root
const SheetTrigger = DialogPrimitive.Trigger
const SheetClose = DialogPrimitive.Close

/** Right-hand drawer used for record details. */
const SheetContent = React.forwardRef(function SheetContent(
  { className, children, side = 'right', ...props },
  ref,
) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-[60] bg-black/30" />
      <DialogPrimitive.Content
        ref={ref}
        className={cn(
          'kjb-portal fixed top-0 z-[65] flex h-full w-[min(620px,100vw)] flex-col border-border bg-popover text-popover-foreground shadow-2xl outline-none',
          side === 'right' ? 'right-0 border-l' : 'left-0 border-r',
          className,
        )}
        {...props}
      >
        {children}
        <DialogPrimitive.Close className="absolute top-3 right-3 rounded p-1 text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
          <X className="size-4" />
          <span className="sr-only">Close</span>
        </DialogPrimitive.Close>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  )
})

function SheetHeader({ className, ...props }) {
  return <div className={cn('flex shrink-0 flex-col gap-2 border-b border-border px-5 py-4 pr-12', className)} {...props} />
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
