import * as React from 'react'
import { cva } from 'class-variance-authority'
import { cn } from '../../utils.js'

const badgeVariants = cva(
  'inline-flex items-center gap-1 rounded-full border px-2 py-0 text-[11px] font-medium leading-[18px] whitespace-nowrap',
  {
    variants: {
      variant: {
        default: 'border-transparent bg-muted text-foreground',
        secondary: 'border-border bg-transparent text-muted-foreground',
        success: 'border-transparent bg-success/12 text-success',
        active: 'border-transparent bg-primary/12 text-primary',
        destructive: 'border-transparent bg-destructive/12 text-destructive',
        outline: 'border-border text-muted-foreground',
      },
    },
    defaultVariants: { variant: 'default' },
  },
)

/** Small status pill. */
export function Badge({ className, variant, ...props }) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />
}
