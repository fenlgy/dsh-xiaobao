/**
 * Markdown rendering for descriptions and PRD bodies.
 *
 * Kept in its own module because both the read-only detail view and the editor
 * preview need it. Rendering is centralized so the two never drift apart.
 */
import * as React from 'react'
import { marked } from 'marked'
import DOMPurify from 'dompurify'

marked.use({ gfm: true, breaks: true, html: true })

// DOMPurify degrades to a no-op outside a DOM (Node tests), so guard the hook.
if (typeof DOMPurify.addHook === 'function') {
  DOMPurify.addHook('afterSanitizeAttributes', node => {
    if (node.tagName === 'A') {
      node.setAttribute('target', '_blank')
      node.setAttribute('rel', 'noopener noreferrer')
    }
  })
}

/** Rendered Markdown from KJB bodies, sanitized before it reaches the DOM. */
export function Markdown({ text, className }) {
  const html = React.useMemo(
    () => DOMPurify.sanitize(marked.parse(String(text ?? '')), { USE_PROFILES: { html: true } }),
    [text],
  )
  return <div className={className === undefined ? 'kjb-md' : `kjb-md ${className}`} dangerouslySetInnerHTML={{ __html: html }} />
}
