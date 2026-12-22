/** Colored type glyph used by the list, the detail header and the create modal. */
import {
  Bug,
  ClipboardList,
  CornerDownRight,
  Layers,
  Lightbulb,
  SquareCheck,
} from 'lucide-react'
import { cn } from '../utils.js'

const SPEC = {
  10: { Icon: Lightbulb, color: 'var(--kjb-blue)', bg: 'var(--kjb-blue-soft)' },
  20: { Icon: SquareCheck, color: 'var(--kjb-green)', bg: 'var(--kjb-green-soft)' },
  30: { Icon: Bug, color: 'var(--kjb-red)', bg: 'var(--kjb-red-soft)' },
  40: { Icon: Layers, color: 'var(--kjb-orange)', bg: 'var(--kjb-orange-soft)' },
  50: { Icon: CornerDownRight, color: 'var(--color-muted-foreground)', bg: 'var(--kjb-chip)' },
}

export function typeTone(itemType) {
  return SPEC[String(itemType)] ?? { Icon: ClipboardList, color: 'var(--color-muted-foreground)', bg: 'var(--kjb-chip)' }
}

export function TypeIcon({ itemType, className }) {
  const { Icon, color } = typeTone(itemType)
  return (
    <Icon
      className={cn('size-4 shrink-0', className)}
      style={{ color }}
      strokeWidth={1.8}
      aria-hidden="true"
    />
  )
}
