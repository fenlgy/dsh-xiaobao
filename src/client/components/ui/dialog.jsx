import * as React from 'react'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { X } from 'lucide-react'
import { cn } from '../../utils.js'

const Dialog = DialogPrimitive.Root
const DialogTrigger = DialogPrimitive.Trigger
const DialogClose = DialogPrimitive.Close

/** Dimmed background. */
function DialogOverlay({ className, ...props }) {
  return (
    <DialogPrimitive.Overlay
      className={cn('fixed inset-0 z-[60] bg-black/40 backdrop-blur-[1px]', className)}
      {...props}
    />
  )
}

/** Modal surface. */
const DialogContent = React.forwardRef(function DialogContent(
  { className, children, hideClose = false, ...props },
  ref,
) {
  return (
    <DialogPrimitive.Portal>
      <DialogOverlay />
      <DialogPrimitive.Content
        ref={ref}
        className={cn(
          'kjb-portal fixed top-1/2 left-1/2 z-[65] flex max-h-[calc(100vh-48px)] w-[min(560px,calc(100vw-48px))] -translate-x-1/2 -translate-y-1/2 flex-col',
          'rounded-lg border border-border bg-popover text-popover-foreground shadow-2xl outline-none',
          className,
        )}
        {...props}
      >
        {children}
        {hideClose ? null : (
          <DialogPrimitive.Close className="absolute top-3 right-3 rounded p-1 text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
            <X className="size-4" />
            <span className="sr-only">Close</span>
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  )
})

function DialogHeader({ className, ...props }) {
  return <div className={cn('flex shrink-0 flex-col gap-1 border-b border-border px-4 py-3 pr-10', className)} {...props} />
}

function DialogBody({ className, ...props }) {
  return <div className={cn('flex min-h-0 flex-1 flex-col gap-3 overflow-auto px-4 py-4', className)} {...props} />
}

function DialogFooter({ className, ...props }) {
  return <div className={cn('flex shrink-0 items-center justify-end gap-2 border-t border-border px-4 py-3', className)} {...props} />
}

const DialogTitle = React.forwardRef(function DialogTitle({ className, ...props }, ref) {
  return <DialogPrimitive.Title ref={ref} className={cn('text-sm font-semibold', className)} {...props} />
})

const DialogDescription = React.forwardRef(function DialogDescription({ className, ...props }, ref) {
  return <DialogPrimitive.Description ref={ref} className={cn('text-xs text-muted-foreground', className)} {...props} />
})

export {
  Dialog,
  DialogTrigger,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogBody,
  DialogFooter,
  DialogTitle,
  DialogDescription,
}
