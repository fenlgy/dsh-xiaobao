import * as React from 'react'
import { cn } from '../../utils.js'

/** Multi-line input with a sensible minimum height. */
export const Textarea = React.forwardRef(function Textarea({ className, ...props }, ref) {
  return (
    <textarea
      ref={ref}
      className={cn(
        'flex min-h-20 w-full rounded-md border border-[var(--kjb-strong-border)] bg-card px-2.5 py-2 text-sm leading-5 text-foreground outline-none transition-colors',
        'placeholder:text-muted-foreground hover:border-[var(--kjb-faint)] focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20',
        'disabled:cursor-not-allowed disabled:opacity-50',
        className,
      )}
      {...props}
    />
  )
})
