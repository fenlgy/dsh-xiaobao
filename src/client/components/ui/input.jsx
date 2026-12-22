import * as React from 'react'
import { cn } from '../../utils.js'

/** Single-line input. */
export const Input = React.forwardRef(function Input({ className, type = 'text', ...props }, ref) {
  return (
    <input
      ref={ref}
      type={type}
      className={cn(
        'flex h-8 w-full min-w-0 rounded-md border border-[var(--kjb-strong-border)] bg-card px-2.5 py-1 text-sm text-foreground outline-none transition-colors',
        'placeholder:text-muted-foreground hover:border-[var(--kjb-faint)] focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20',
        'disabled:cursor-not-allowed disabled:opacity-50',
        className,
      )}
      {...props}
    />
  )
})
