/**
 * Browser half of `dsh-xiaobao`.
 *
 * The page itself is an isolated React island: antd-style UI built with
 * shadcn/ui components on Radix primitives, bundled with its own React 18 copy
 * so a future host React upgrade cannot break it. The slot shell around the
 * island stays on the host's React, because the Harness renders it.
 *
 * Contributes:
 *   1. a sidebar entry and the management page it opens (`sidebar.panellist` + `main`),
 *   2. an `@` reference source for requirements and PRD documents,
 *   3. a chip renderer for the canonical `@[label](kjb:work-item/…|kjb:doc/…)` mention.
 */
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { KjbApp } from './app.jsx'
import { en, zh } from './locales.js'
import styles from '../../.build/styles.js'
import {
  PANEL_ID,
  NS,
  BridgeError,
  api,
  clearBridgeInvoker,
  mentionFor,
  mentionLabel,
  setBridgeInvoker,
} from './core.js'

/** Host brand for the sidebar icon and the mention chip. */
function pluginGlyph(h, size) {
  return h(
    'svg',
    {
      width: size,
      height: size,
      viewBox: '0 0 16 16',
      fill: 'none',
      stroke: 'currentColor',
      strokeWidth: 1.4,
      strokeLinecap: 'round',
      strokeLinejoin: 'round',
      'aria-hidden': 'true',
      focusable: 'false',
    },
    h('path', { d: 'M4 2.25h8v11.5H4zM6 5.25h4M6 7.75h4M6 10.25h2.5' }),
  )
}

/** User-text rule that turns a canonical mention into a chip. */
const MENTION_RULE = {
  id: 'kjb',
  order: 20,
  match(text, from) {
    if (typeof text !== 'string') return undefined
    const pattern = /@\[([^\]\n]+)\]\(kjb:(?:work-item|doc)\/([^)\s]+)\)/uy
    for (let index = text.indexOf('@', from); index >= 0; index = text.indexOf('@', index + 1)) {
      pattern.lastIndex = index
      const match = pattern.exec(text)
      if (match !== null) {
        return {
          id: 'kjb',
          start: index,
          end: index + match[0].length,
          data: { label: match[1], ref: match[0] },
        }
      }
    }
    return undefined
  },
}

/** Extra CSS for host-rendered chips (the page stylesheet is scoped). */
const CHIP_STYLES = `
.kjb-chip{display:inline-flex;align-items:center;gap:4px;height:20px;padding:0 6px;border-radius:6px;
  background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary);font-size:12px;line-height:18px;vertical-align:baseline}
.kjb-chip-icon{display:inline-flex;color:var(--dsw-alias-label-secondary)}
.kjb-chip-label{max-width:240px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.kjb-chip-kind{font-size:10px;color:var(--dsw-alias-label-tertiary);border-left:1px solid var(--dsw-alias-border-l2);padding-left:4px}
`

/** Install the bundled stylesheet once; the module system removes it on unload. */
function installStyles() {
  if (typeof document === 'undefined') return () => {}
  const style = document.createElement('style')
  style.setAttribute('data-plugin', 'dsh-xiaobao')
  style.textContent = `${styles}\n${CHIP_STYLES}`
  document.head.appendChild(style)
  return () => style.remove()
}

/** Build the `@` source over the same bridge the page uses. */
function createReferenceSource(t) {
  return {
    trigger: '@',
    name: 'kjb',
    order: 20,
    showGroupTitle: true,
    async candidates(_session, request) {
      const query = String(request?.query ?? '').trim()
      try {
        const data = await api('/search', { query: { q: query, limit: 6 } })
        request?.signal?.throwIfAborted?.()
        return [
          ...(data.workItems ?? []).map(row => ({
            name: row.code ? `${row.code} ${row.title}` : row.title,
            label: row.code ? `${row.code} ${row.title}` : row.title,
            description: [row.statusLabel, row.priorityLabel, row.owner].filter(Boolean).join(' · '),
            icon: 'file',
            section: t('tabWorkItems'),
            value: JSON.stringify({ kind: 'work-item', id: row.id, title: row.title }),
          })),
          ...(data.documents ?? []).map(row => ({
            name: row.title,
            label: row.title,
            description: [row.categoryName, row.statusLabel].filter(Boolean).join(' · '),
            icon: 'file',
            section: t('tabDocuments'),
            value: JSON.stringify({ kind: 'document', id: row.id, title: row.title }),
          })),
        ]
      } catch {
        // A missing configuration must not take the whole @ menu down.
        return []
      }
    },
    onPick({ candidate, action }) {
      if (action === 'drill') return undefined
      let value
      try {
        value = JSON.parse(candidate.value)
      } catch {
        return undefined
      }
      if (value === null || typeof value !== 'object' || value.id === undefined) return undefined
      const ref = mentionFor(value.kind, value.id, value.title)
      return {
        insert: {
          source: 'kjb',
          ref,
          label: mentionLabel(value.title),
          appearance: 'file',
          clipboardText: ref,
        },
      }
    },
    openReference() {
      return false
    },
    codec: {
      clipboardText: ref => ref,
      serialize: ref => Promise.resolve(ref),
    },
  }
}

window.__ModuleLoader__.load({
  id: 'dsh-xiaobao',
  factory(require) {
    // The Harness renders the slot shell, so this component must use HOST React.
    // The page inside it is a separate root on the bundled React copy.
    const HostReact = require('react')
    const h = HostReact.createElement

    // Slot components are rendered by the HOST React (19 in DSH 0.3). They must
    // create host elements; the page island below still owns a separate React 18
    // root, so it must not leak its elements into the host tree.
    function PanelIcon({ size = 18, active = false }) {
      return h(
        'span',
        {
          style: {
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: active ? 'var(--dsw-alias-label-primary)' : 'var(--dsw-alias-label-secondary)',
          },
        },
        pluginGlyph(h, size),
      )
    }

    function KjbMentionChip({ node, raw, t }) {
      const label = node?.data?.label ?? ''
      const isDoc = String(raw ?? '').includes('kjb:doc/')
      return h(
        'span',
        { className: 'kjb-chip', title: raw },
        h('span', { className: 'kjb-chip-icon' }, pluginGlyph(h, 12)),
        h('span', { className: 'kjb-chip-label' }, label),
        isDoc ? h('span', { className: 'kjb-chip-kind' }, (t?.('tabDocuments')) ?? '文档') : null,
      )
    }

    function KjbIsland({ env }) {
      const ref = HostReact.useRef(null)
      HostReact.useEffect(() => {
        if (ref.current === null) return undefined
        const root = createRoot(ref.current)
        root.render(createElement(KjbApp, { env }))
        return () => root.unmount()
      }, [])
      return h('div', { ref, style: { height: '100%', minHeight: 0 } })
    }

    return {
      name: 'dsh-xiaobao',
      inject: ['slots', 'locale', 'uiWorkspace', 'connection'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'kjb: dictionaries')
        ctx.effect(() => installStyles(), 'kjb: styles')
        const t = ctx.locale.bind(NS)

        // Desktop pages (dsh-app://app) cannot fetch the Host's HTTP bridge:
        // DSH's request-source fence rejects their Origin before any route
        // runs. Use the authenticated connection RPC channel instead.
        const rpc = ctx.connection?.rpc
        if (typeof rpc?.call === 'function') {
          setBridgeInvoker(async (path, { method = 'GET', query, body } = {}) => {
            let result
            try {
              result = await rpc.call('/kjb-rpc', 'request', { method, path, query, body })
            } catch (error) {
              const message = error instanceof Error ? error.message : String(error)
              // 404/405 means the Host does not know the custom RPC channel:
              // it is still the previous plugin version or the RPC route has
              // not been loaded yet. Let core try its HTTP bridge.
              if (/HTTP (404|405)\b/.test(message)) throw new BridgeError(message, 0, 'rpc_unavailable')
              throw new BridgeError(message, 0, 'network')
            }
            if (result?.ok !== true) {
              const failure = result?.error
              throw new BridgeError(failure?.message ?? 'KJB bridge failed', 0, failure?.code ?? 'bridge')
            }
            const response = result.value
            const payload = response?.payload
            if (payload?.ok !== true) {
              const failure = payload?.error
              throw new BridgeError(
                failure?.message ?? `插件服务返回 HTTP ${response?.status ?? 0}`,
                response?.status ?? 0,
                failure?.code ?? `http_${response?.status ?? 0}`,
              )
            }
            return payload.data
          })
          ctx.effect(() => () => clearBridgeInvoker(), 'kjb: RPC bridge transport')
        }

        const env = { t, ctx }
        const BoundPage = slotProps => h(KjbIsland, { ...slotProps, env })

        // The page must resolve before the sidebar row can select it.
        ctx.slots.inject('main', () => ctx.slots.register(
          { name: 'main', key: PANEL_ID, locale: NS },
          BoundPage,
        ))
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register(
          { name: 'sidebar.panellist', id: PANEL_ID, order: 12, label: () => t('panel'), locale: NS },
          PanelIcon,
        ))

        ctx.inject(['inputTriggers'], triggerCtx => {
          const source = createReferenceSource(t)
          triggerCtx.effect(() => triggerCtx.inputTriggers.registerSource(source), 'kjb: @ source')
        })

        ctx.inject(['uiConversation'], textCtx => {
          const userText = textCtx.uiConversation?.userText
          if (typeof userText?.register !== 'function') return
          textCtx.effect(() => userText.register(MENTION_RULE), 'kjb: mention rule')
        })
        ctx.slots.inject('conversation.user.text.node', () => ctx.slots.register(
          { name: 'conversation.user.text.node', key: 'kjb', priority: 100, locale: NS },
          KjbMentionChip,
        ))
      },
    }
  },
})
