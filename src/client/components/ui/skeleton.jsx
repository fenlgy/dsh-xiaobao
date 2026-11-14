import * as React from 'react'
import { cn } from '../../utils.js'

/** Pulsing placeholder block. */
export function Skeleton({ className, ...props }) {
  return <div className={cn('animate-pulse rounded-md bg-muted', className)} {...props} />
}
