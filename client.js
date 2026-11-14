/**
 * Browser half of `kjb-in-dsh`.
 *
 * Contributes three things to the harness GUI:
 *   1. a sidebar entry and the management page it opens (`sidebar.panellist` + `main`),
 *   2. an `@` reference source for requirements and PRD documents,
 *   3. a chip renderer for the canonical `@[label](kjb:work-item/…|kjb:doc/…)` mention.
 *
 * Every network call goes to this plugin's own host bridge under `/kjb`, which
 * adds the API key server-side. The browser therefore never sees the key, and
 * every reply is same-origin JSON. The bridge token is injected into the page
 * at render time; a 403 means the page predates a host restart, so the page
 * asks the user to refresh instead of retrying forever.
 *
 * Plain JavaScript, no build step: the module loader serves this file as-is.
 */
window.__ModuleLoader__.load({
  id: 'kjb-in-dsh',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useMemo, useRef, useState } = React

    /** Locale namespace; also the slot `locale` option. */
    const NS = 'kjb'
    /** Sidebar entry id and the `main` slot key. */
    const PANEL_ID = 'kjb'
    /** Host bridge prefix. */
    const BRIDGE = '/kjb'
    /** Header carrying the injected bridge token. */
    const TOKEN_HEADER = 'x-kjb-plugin-token'
    /** Default page size for both lists. */
    const PAGE_SIZE = 20

    // #region transport

    /**
     * Candidate bridge roots, most likely first.
     *
     * The plugin page sometimes runs on a shell-owned origin that is not the
     * Host HTTP origin (the desktop shell can supply `__DSH_TRANSPORT__`), so a
     * relative path is not guaranteed to reach the Host. The page tries these in
     * order and remembers the first one that answers:
     *   1. the document's own origin (the normal Web case),
     *   2. the origin injected with the page token,
     *   3. the shell transport base, when one exists.
     */
    function bridgeBases() {
      const bases = []
      const push = value => {
        try {
          if (typeof value !== 'string' || value === '') return
          const url = new URL(value)
          if (url.protocol !== 'http:' && url.protocol !== 'https:') return
          const href = `${url.origin}${BRIDGE}`
          if (!bases.includes(href)) bases.push(href)
        } catch {
          /* ignore a malformed candidate */
        }
      }
      if (typeof document !== 'undefined' && typeof document.baseURI === 'string') {
        try {
          push(new URL(BRIDGE, document.baseURI).href)
        } catch {
          /* a document without a usable base falls through */
        }
      }
      const injected = globalThis.__KJB_PLUGIN__
      if (injected && typeof injected.origin === 'string') {
        push(`${injected.origin}${injected.path ?? BRIDGE}`)
      }
      const transport = globalThis.__DSH_TRANSPORT__
      if (transport && typeof transport.streamBaseUrl === 'string') {
        push(new URL(BRIDGE, transport.streamBaseUrl).href)
      }
      return bases
    }

    /** The bridge root that answered last; tried first on the next call. */
    let activeBase

    /** Turn one HTTP reply into unwrapped data or a thrown BridgeError. */
    async function readBridgeReply(response, url) {
      let payload
      try {
        payload = await response.json()
      } catch {
        payload = undefined
      }
      if (!response.ok || payload?.ok !== true) {
        const code = payload?.error?.code ?? `http_${response.status}`
        const message = payload?.error?.message ?? `插件服务返回 HTTP ${response.status}（${url}）`
        throw new BridgeError(message, response.status, code)
      }
      return payload.data
    }

    /** The bridge token injected into this page, if the host rendered it. */
    function bridgeToken() {
      const injected = globalThis.__KJB_PLUGIN__
      return injected && typeof injected.token === 'string' ? injected.token : undefined
    }

    class BridgeError extends Error {
      constructor(message, status, code) {
        super(message)
        this.name = 'BridgeError'
        this.status = status
        this.code = code
      }
    }

    /**
     * Call one bridge endpoint, trying each candidate root until one answers.
     *
     * A network failure (the reply never arrived) moves to the next candidate;
     * an HTTP failure stops, because that root did reach a bridge and its answer
     * is the real one.
     * @param {string} path - path after `/kjb`, e.g. `/items/work-item`.
     * @param {{method?: string, query?: Record<string, unknown>, body?: unknown}} [options]
     */
    async function api(path, { method = 'GET', query, body } = {}) {
      const token = bridgeToken()
      const headers = { accept: 'application/json' }
      if (token !== undefined) headers[TOKEN_HEADER] = token
      if (body !== undefined) headers['content-type'] = 'application/json'
      const candidates = activeBase === undefined
        ? bridgeBases()
        : [activeBase, ...bridgeBases().filter(base => base !== activeBase)]
      const tried = []
      let lastError
      for (const base of candidates) {
        const url = new URL(`${base}${path}`)
        for (const [name, value] of Object.entries(query ?? {})) {
          if (value === undefined || value === null || value === '') continue
          url.searchParams.set(name, String(value))
        }
        tried.push(url.href)
        let response
        try {
          response = await fetch(url.href, {
            method,
            headers,
            body: body === undefined ? undefined : JSON.stringify(body),
            credentials: 'same-origin',
            cache: 'no-store',
          })
        } catch (error) {
          lastError = error
          continue
        }
        const data = await readBridgeReply(response, url.href)
        activeBase = base
        return data
      }
      const page = typeof document !== 'undefined' && typeof document.baseURI === 'string'
        ? document.baseURI
        : '(unknown)'
      const injected = globalThis.__KJB_PLUGIN__
      throw new BridgeError(
        `无法连接插件服务：${lastError instanceof Error ? lastError.message : 'Failed to fetch'}`
        + `｜页面 ${page}｜token ${injected?.token ? '已注入' : '未注入'}｜已尝试 ${tried.join('、')}`,
        0,
        'network',
      )
    }

    /** Human wording for a failed bridge call. */
    function describeFailure(error, t) {
      if (error instanceof BridgeError) {
        if (error.code === 'bad_token' || (error.code === 'forbidden' && /bridge token/.test(error.message))) {
          return t('errorStalePage')
        }
        if (error.code === 'cross_origin') return error.message
        if (error.code === 'config' || error.status === 409) return t('errorNotConfigured')
        // Permission failures carry KJB's own explanation (`该 API Key 没有 prd:read 权限`),
        // which is the single most useful line for the user.
        if (error.code === 'unauthorized' || error.code === 'forbidden') return error.message
        if (error.code === 'not_found') return error.message
        if (error.code === 'timeout') return t('errorTimeout')
        if (error.code === 'network') return error.status === 0 ? error.message : t('errorNetwork')
        return error.message
      }
      return error instanceof Error ? error.message : String(error)
    }

    // #endregion

    // #region shared helpers

    /** Make a mention label safe for `@[label](…)`. */
    function mentionLabel(label, fallback = 'KJB') {
      const safe = String(label ?? '').replace(/[\]\[\r\n]/g, ' ').replace(/\s+/g, ' ').trim()
      return safe === '' ? fallback : safe.slice(0, 120)
    }

    /** Canonical mention text for a record. */
    function mentionFor(kind, id, title) {
      const ref = kind === 'document' ? `kjb:doc/${encodeURIComponent(id)}` : `kjb:work-item/${encodeURIComponent(id)}`
      return `@[${mentionLabel(title)}](${ref})`
    }

    /** Short relative time for list rows. */
    function relativeTime(value) {
      if (typeof value !== 'string' || value === '') return ''
      const parsed = Date.parse(value)
      if (!Number.isFinite(parsed)) return value
      const delta = Date.now() - parsed
      if (delta < 60_000) return '刚刚'
      if (delta < 3_600_000) return `${Math.floor(delta / 60_000)} 分钟前`
      if (delta < 86_400_000) return `${Math.floor(delta / 3_600_000)} 小时前`
      if (delta < 30 * 86_400_000) return `${Math.floor(delta / 86_400_000)} 天前`
      const date = new Date(parsed)
      return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
    }

    /** Tone class for a status label, so the list scans quickly. */
    function statusTone(label, value) {
      const text = String(label ?? '')
      if (/已完成|完成|已通过|done|resolved/i.test(text)) return 'done'
      if (/进行中|评审中|in progress|review/i.test(text)) return 'active'
      if (/紧急|highest|urgent/i.test(text)) return 'urgent'
      if (/已关闭|已取消|closed|cancelled/i.test(text)) return 'muted'
      if (String(value) === '13') return 'done'
      return 'idle'
    }

    /** Icon glyph used by rows, chips and the sidebar entry. */
    function Glyph({ size = 16, path, label }) {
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
          'aria-hidden': true,
          focusable: 'false',
        },
        h('path', { d: path }),
        label === undefined ? null : h('title', null, label),
      )
    }

    const ICONS = {
      document: 'M3.5 1.75h5.2l3.05 3.05v9.45H3.5zM8.7 1.75v3.05h3.05',
      requirement: 'M4 2.25h8v11.5H4zM6 5.25h4M6 7.75h4M6 10.25h2.5',
      plus: 'M8 3.25v9.5M3.25 8h9.5',
      refresh: 'M13 4.25V7h-2.75M3 11.75V9h2.75M3.6 6.5a4.6 4.6 0 0 1 7.9-2.1M12.4 9.5a4.6 4.6 0 0 1-7.9 2.1',
      settings: 'M8 5.9a2.1 2.1 0 1 0 0 4.2 2.1 2.1 0 0 0 0-4.2M8 1.6v1.5M8 12.9v1.5M2.4 8h1.5M12.1 8h1.5M4 4l1.1 1.1M10.9 10.9L12 12M12 4l-1.1 1.1M5.1 10.9 4 12',
      quote: 'M3.5 3.5h9v9h-9zM5.5 8h5M8 5.5v5',
      trash: 'M3.5 4.5h9M6.5 4.5V3h3v1.5M4.5 4.5l.6 9h5.8l.6-9',
      close: 'M4 4l8 8M12 4l-8 8',
      search: 'M7.25 2.5a4.75 4.75 0 1 0 0 9.5 4.75 4.75 0 0 0 0-9.5M10.75 10.75 14 14',
      chevron: 'M6 4l4 4-4 4',
    }

    /** Sidebar entry icon. Receives `{size, active}` from the sidebar shell. */
    function PanelIcon({ size = 18, active = false }) {
      return h(
        'span',
        { className: 'kjb-panel-icon', 'data-active': active ? 'true' : 'false' },
        h(Glyph, { size, path: ICONS.requirement }),
      )
    }

    /** Non-interactive chip for a KJB mention in a sent message. */
    function KjbMentionChip({ node, raw }) {
      const label = node?.data?.label ?? ''
      const isDoc = String(raw ?? '').includes('kjb:doc/')
      return h(
        'span',
        { className: 'kjb-chip', title: raw },
        h(Glyph, { size: 12, path: isDoc ? ICONS.document : ICONS.requirement }),
        h('span', { className: 'kjb-chip-label' }, label),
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

    // #endregion

    // #region styles

    const STYLES = `
      .kjb-page{display:flex;flex-direction:column;height:100%;min-height:0;color:var(--dsw-alias-label-primary);font-family:var(--dsw-font-family);}
      .kjb-panel-icon{display:inline-flex;align-items:center;justify-content:center;color:var(--dsw-alias-label-secondary);}
      .kjb-panel-icon[data-active="true"]{color:var(--dsw-alias-label-primary);}
      .kjb-header{display:flex;align-items:center;gap:12px;padding:20px 24px 12px;min-height:56px;}
      .kjb-title{font-size:16px;font-weight:600;line-height:24px;}
      .kjb-subtitle{font-size:12px;color:var(--dsw-alias-label-tertiary);line-height:18px;}
      .kjb-spacer{flex:1 1 auto;}
      .kjb-btn{display:inline-flex;align-items:center;gap:6px;height:32px;padding:0 12px;border-radius:var(--dsw-radius-sm);
        border:1px solid var(--dsw-alias-border-l2);background:transparent;color:var(--dsw-alias-label-primary);
        font-size:13px;line-height:18px;cursor:pointer;white-space:nowrap;}
      .kjb-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);}
      .kjb-btn:disabled{opacity:.45;cursor:not-allowed;}
      .kjb-btn.primary{background:var(--dsw-alias-button-primary-fill);border-color:transparent;color:var(--dsw-alias-label-primary-foreground);}
      .kjb-btn.primary:hover:not(:disabled){filter:brightness(1.05);background:var(--dsw-alias-button-primary-fill);}
      .kjb-btn.ghost{border-color:transparent;}
      .kjb-btn.danger{color:var(--dsw-alias-state-error-primary);}
      .kjb-btn.icon{width:32px;padding:0;justify-content:center;}
      .kjb-toolbar{display:flex;align-items:center;gap:8px;padding:0 24px 12px;flex-wrap:wrap;}
      .kjb-tabs{display:inline-flex;padding:3px;gap:2px;border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-layer-2);}
      .kjb-tab{height:26px;padding:0 12px;border:0;border-radius:calc(var(--dsw-radius-sm) - 2px);background:transparent;
        color:var(--dsw-alias-label-secondary);font-size:13px;cursor:pointer;}
      .kjb-tab[data-active="true"]{background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);
        box-shadow:0 1px 2px rgba(15,23,42,.12);}
      .kjb-search{display:flex;align-items:center;gap:6px;height:32px;padding:0 10px;border:1px solid var(--dsw-alias-border-l2);
        border-radius:var(--dsw-radius-sm);color:var(--dsw-alias-label-tertiary);min-width:200px;flex:1 1 220px;max-width:340px;}
      .kjb-search input{border:0;outline:0;background:transparent;color:var(--dsw-alias-label-primary);font-size:13px;width:100%;}
      .kjb-select{height:32px;padding:0 8px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm);
        background:transparent;color:var(--dsw-alias-label-primary);font-size:13px;max-width:160px;}
      .kjb-body{flex:1 1 auto;min-height:0;display:flex;gap:0;border-top:1px solid var(--dsw-alias-border-l1);}
      .kjb-list{flex:0 0 46%;min-width:320px;overflow:auto;padding:8px 8px 24px 16px;border-right:1px solid var(--dsw-alias-border-l1);}
      .kjb-detail{flex:1 1 auto;overflow:auto;padding:16px 24px 40px;min-width:0;}
      .kjb-row{display:flex;align-items:flex-start;gap:10px;width:100%;padding:10px 12px;border:1px solid transparent;
        border-radius:var(--dsw-radius-sm);background:transparent;text-align:left;cursor:pointer;color:inherit;font:inherit;}
      .kjb-row:hover{background:var(--dsw-alias-interactive-bg-hover);}
      .kjb-row[data-selected="true"]{background:var(--dsw-alias-interactive-bg-hover);border-color:var(--dsw-alias-border-l2);}
      .kjb-row-main{flex:1 1 auto;min-width:0;}
      .kjb-row-title{display:flex;align-items:center;gap:6px;font-size:13px;font-weight:500;line-height:20px;}
      .kjb-row-title span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
      .kjb-row-meta{display:flex;align-items:center;gap:8px;margin-top:2px;font-size:12px;color:var(--dsw-alias-label-tertiary);flex-wrap:wrap;}
      .kjb-code{font-family:var(--dsw-font-family);font-size:11px;color:var(--dsw-alias-label-secondary);
        background:var(--dsw-alias-bg-layer-2);border-radius:4px;padding:0 5px;line-height:17px;flex:0 0 auto;}
      .kjb-pill{display:inline-flex;align-items:center;height:18px;padding:0 6px;border-radius:999px;font-size:11px;line-height:18px;
        background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);white-space:nowrap;}
      .kjb-pill.done{color:var(--dsw-alias-state-success-primary);background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 14%,transparent);}
      .kjb-pill.active{color:var(--dsw-alias-link);background:color-mix(in srgb,var(--dsw-alias-link) 14%,transparent);}
      .kjb-pill.urgent{color:var(--dsw-alias-state-error-primary);background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 14%,transparent);}
      .kjb-pill.muted{color:var(--dsw-alias-label-tertiary);}
      .kjb-row-quote{opacity:0;flex:0 0 auto;}
      .kjb-row:hover .kjb-row-quote,.kjb-row:focus-within .kjb-row-quote{opacity:1;}
      .kjb-snippet{font-size:12px;color:var(--dsw-alias-label-tertiary);margin-top:4px;line-height:18px;
        display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;}
      .kjb-detail-title{font-size:18px;font-weight:600;line-height:26px;margin:0 0 8px;word-break:break-word;}
      .kjb-detail-meta{display:flex;flex-wrap:wrap;gap:6px 14px;font-size:12px;color:var(--dsw-alias-label-tertiary);margin-bottom:14px;}
      .kjb-actions{display:flex;gap:8px;flex-wrap:wrap;margin:0 0 16px;}
      .kjb-body-text{font-size:13px;line-height:22px;white-space:pre-wrap;word-break:break-word;
        border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-md);padding:14px;background:var(--dsw-alias-bg-layer-1);}
      .kjb-body-text.empty{color:var(--dsw-alias-label-tertiary);}
      .kjb-empty{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;height:100%;
        min-height:220px;color:var(--dsw-alias-label-tertiary);font-size:13px;text-align:center;padding:24px;}
      .kjb-error{padding:10px 12px;border-radius:var(--dsw-radius-sm);font-size:12px;line-height:18px;
        color:var(--dsw-alias-state-error-primary);background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 10%,transparent);
        border:1px solid color-mix(in srgb,var(--dsw-alias-state-error-primary) 30%,transparent);margin:8px 0;}
      .kjb-foot{display:flex;align-items:center;gap:8px;padding:8px 8px 0;font-size:12px;color:var(--dsw-alias-label-tertiary);}
      .kjb-pager{display:flex;align-items:center;gap:6px;margin-left:auto;}
      .kjb-overlay{position:fixed;inset:0;z-index:60;display:flex;align-items:center;justify-content:center;
        background:rgba(15,23,42,.42);padding:24px;}
      .kjb-dialog{display:flex;flex-direction:column;width:min(620px,100%);max-height:calc(100vh - 48px);
        background:var(--dsw-alias-bg-overlay,var(--dsw-alias-bg-layer-1));border:1px solid var(--dsw-alias-border-l2);
        border-radius:var(--dsw-radius-lg);box-shadow:0 18px 48px rgba(15,23,42,.28);overflow:hidden;}
      .kjb-dialog.wide{width:min(860px,100%);}
      .kjb-dialog-head{display:flex;align-items:center;gap:8px;padding:14px 18px;border-bottom:1px solid var(--dsw-alias-border-l1);}
      .kjb-dialog-title{font-size:14px;font-weight:600;}
      .kjb-dialog-body{padding:16px 18px;overflow:auto;display:flex;flex-direction:column;gap:12px;min-height:0;}
      .kjb-dialog-foot{display:flex;align-items:center;gap:8px;justify-content:flex-end;padding:12px 18px;
        border-top:1px solid var(--dsw-alias-border-l1);}
      .kjb-field{display:flex;flex-direction:column;gap:6px;}
      .kjb-field label{font-size:12px;color:var(--dsw-alias-label-secondary);}
      .kjb-field input,.kjb-field select,.kjb-field textarea{font-family:var(--dsw-font-family);font-size:13px;
        color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-base);border:1px solid var(--dsw-alias-border-l2);
        border-radius:var(--dsw-radius-sm);padding:7px 9px;outline:none;width:100%;box-sizing:border-box;}
      .kjb-field textarea{min-height:96px;resize:vertical;line-height:20px;}
      .kjb-field textarea.code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;min-height:260px;}
      .kjb-field input:focus,.kjb-field select:focus,.kjb-field textarea:focus{border-color:var(--dsw-alias-state-business-primary);}
      .kjb-grid{display:grid;grid-template-columns:1fr 1fr;gap:12px;}
      .kjb-hint{font-size:12px;color:var(--dsw-alias-label-tertiary);line-height:18px;}
      .kjb-check{display:flex;align-items:center;gap:6px;font-size:12px;color:var(--dsw-alias-label-secondary);}
      .kjb-toast{position:fixed;left:50%;bottom:32px;transform:translateX(-50%);z-index:80;display:flex;align-items:center;gap:8px;
        padding:9px 14px;border-radius:999px;font-size:12px;background:var(--dsw-alias-bg-overlay,var(--dsw-alias-bg-layer-1));
        border:1px solid var(--dsw-alias-border-l2);box-shadow:0 10px 28px rgba(15,23,42,.2);color:var(--dsw-alias-label-primary);}
      .kjb-toast.error{color:var(--dsw-alias-state-error-primary);}
      .kjb-chip{display:inline-flex;align-items:center;gap:4px;height:20px;padding:0 6px;border-radius:6px;
        background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary);font-size:12px;line-height:18px;}
      .kjb-chip svg{flex:0 0 auto;color:var(--dsw-alias-label-secondary);}
      .kjb-chip-label{max-width:240px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
      .kjb-test{display:flex;flex-direction:column;gap:6px;padding:10px 12px;border-radius:var(--dsw-radius-sm);
        border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);}
      .kjb-test-row{display:flex;align-items:center;gap:8px;font-size:12px;line-height:18px;}
      .kjb-test-dot{width:14px;flex:0 0 auto;text-align:center;font-weight:600;}
      .kjb-test-dot.ok{color:var(--dsw-alias-state-success-primary);}
      .kjb-test-dot.fail{color:var(--dsw-alias-state-error-primary);}
      .kjb-test-label{color:var(--dsw-alias-label-secondary);min-width:76px;}
      .kjb-test-detail{color:var(--dsw-alias-label-tertiary);word-break:break-word;}
      .kjb-setup{display:flex;flex-direction:column;gap:10px;align-items:flex-start;padding:28px;max-width:560px;}
      .kjb-setup h3{margin:0;font-size:15px;font-weight:600;}
      .kjb-setup p{margin:0;font-size:13px;line-height:21px;color:var(--dsw-alias-label-secondary);}
      .kjb-setup code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;
        background:var(--dsw-alias-bg-layer-2);padding:1px 5px;border-radius:4px;}
      @media (max-width:900px){.kjb-body{flex-direction:column}.kjb-list{flex:1 1 auto;border-right:0;border-bottom:1px solid var(--dsw-alias-border-l1);max-height:46%}.kjb-detail{padding:16px}.kjb-grid{grid-template-columns:1fr}}
    `

    /** Install this plugin's stylesheet once; the module system removes it on unload. */
    function installStyles() {
      if (typeof document === 'undefined') return () => {}
      const style = document.createElement('style')
      style.setAttribute('data-plugin', 'kjb-in-dsh')
      style.textContent = STYLES
      document.head.appendChild(style)
      return () => style.remove()
    }

    // #endregion

    // #region page

    /** A labelled form control. */
    function Field({ label, hint, children }) {
      return h(
        'div',
        { className: 'kjb-field' },
        label === undefined ? null : h('label', null, label),
        children,
        hint === undefined ? null : h('div', { className: 'kjb-hint' }, hint),
      )
    }

    /** Modal shell: overlay, Escape handling, focus return. */
    function Dialog({ title, onClose, children, footer, wide = false }) {
      const card = useRef(null)
      useEffect(() => {
        const onKey = event => {
          if (event.key === 'Escape') {
            event.stopPropagation()
            onClose()
          }
        }
        document.addEventListener('keydown', onKey)
        const focusable = card.current?.querySelector('input,textarea,select,button')
        if (focusable instanceof HTMLElement) focusable.focus()
        return () => document.removeEventListener('keydown', onKey)
      }, [onClose])
      return h(
        'div',
        {
          className: 'kjb-overlay',
          role: 'presentation',
          onMouseDown: event => {
            if (event.target === event.currentTarget) onClose()
          },
        },
        h(
          'div',
          { className: `kjb-dialog${wide ? ' wide' : ''}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': title, ref: card },
          h(
            'div',
            { className: 'kjb-dialog-head' },
            h('div', { className: 'kjb-dialog-title' }, title),
            h('div', { className: 'kjb-spacer' }),
            h('button', { type: 'button', className: 'kjb-btn icon ghost', 'aria-label': 'close', onClick: onClose },
              h(Glyph, { path: ICONS.close })),
          ),
          h('div', { className: 'kjb-dialog-body' }, children),
          footer === undefined ? null : h('div', { className: 'kjb-dialog-foot' }, footer),
        ),
      )
    }

    /** Create/edit form for one record. */
    function RecordDialog({ mode, kind, record, meta, categories, defaultItemType, t, onClose, onSubmit }) {
      const initial = record ?? {}
      const [title, setTitle] = useState(initial.title ?? '')
      const [description, setDescription] = useState(initial.description ?? '')
      const [content, setContent] = useState(initial.content ?? '')
      const [itemType, setItemType] = useState(
        initial.itemType ?? defaultItemType ?? (meta.itemTypes[0]?.value ?? 10),
      )
      const [status, setStatus] = useState(initial.status ?? '')
      const [priority, setPriority] = useState(initial.priority ?? '')
      const [owner, setOwner] = useState(initial.owner ?? '')
      const [dueDate, setDueDate] = useState(initial.dueDate ?? '')
      const [labels, setLabels] = useState((initial.labels ?? []).join(','))
      const [categoryId, setCategoryId] = useState(initial.categoryId ?? (categories[0]?.value ?? ''))
      const [changeNote, setChangeNote] = useState('')
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState(undefined)

      const isDocument = kind === 'document'
      const submit = async () => {
        if (title.trim() === '') {
          setError(t('fieldRequired'))
          return
        }
        if (isDocument && (categoryId === '' || categoryId === undefined)) {
          setError(t('fieldCategoryRequired'))
          return
        }
        setBusy(true)
        setError(undefined)
        const values = { title: title.trim() }
        if (isDocument) {
          values.categoryId = Number(categoryId)
          values.content = content
          if (mode === 'edit' && changeNote.trim() !== '') values.changeNote = changeNote.trim()
        } else {
          values.itemType = Number(itemType)
          values.description = description
          values.owner = owner
          values.dueDate = dueDate
          values.labels = labels.split(/[,，]/).map(part => part.trim()).filter(Boolean)
          if (status !== '') values.status = Number(status)
          if (priority !== '') values.priority = Number(priority)
        }
        try {
          await onSubmit(values)
        } catch (failure) {
          setError(failure instanceof Error ? failure.message : String(failure))
          setBusy(false)
        }
      }

      const statusOptions = meta.statuses
      const priorityOptions = meta.priorities
      const typeOptions = meta.itemTypes.length > 0 ? meta.itemTypes : [{ value: 10, label: '需求' }]

      return h(
        Dialog,
        {
          title: `${mode === 'create' ? t('create') : t('edit')}${isDocument ? t('tabDocuments') : t('tabWorkItems')}`,
          wide: isDocument,
          onClose: busy ? () => {} : onClose,
          footer: [
            h('button', {
              key: 'test',
              type: 'button',
              className: 'kjb-btn',
              onClick: runTest,
              disabled: busy || testing,
            }, testing ? t('testing') : t('testConnection')),
            h('div', { key: 'spacer', className: 'kjb-spacer' }),
            h('button', { key: 'cancel', type: 'button', className: 'kjb-btn', onClick: onClose, disabled: busy }, t('cancel')),
            h('button', { key: 'save', type: 'button', className: 'kjb-btn primary', onClick: submit, disabled: busy },
              busy ? t('saving') : t('save')),
          ],
        },
        error === undefined ? null : h('div', { className: 'kjb-error' }, error),
        h(Field, { label: t('fieldTitle') },
          h('input', { value: title, onChange: event => setTitle(event.target.value), placeholder: t('fieldTitlePlaceholder') })),
        isDocument
          ? h(
            React.Fragment,
            null,
            h(Field, { label: t('fieldCategory'), hint: categories.length === 0 ? t('fieldCategoryEmpty') : undefined },
              categories.length === 0
                ? h('input', {
                  value: categoryId,
                  inputMode: 'numeric',
                  placeholder: t('fieldCategoryManual'),
                  onChange: event => setCategoryId(event.target.value),
                })
                : h('select', { value: categoryId, onChange: event => setCategoryId(event.target.value) },
                  categories.map(row => h('option', { key: String(row.value), value: row.value }, row.label)))),
            h(Field, { label: t('fieldContent'), hint: t('fieldContentHint') },
              h('textarea', {
                className: 'code',
                value: content,
                onChange: event => setContent(event.target.value),
                placeholder: '# 背景\n\n## 目标\n\n## 方案\n',
              })),
            mode === 'edit'
              ? h(Field, { label: t('fieldChangeNote'), hint: t('fieldChangeNoteHint') },
                h('input', { value: changeNote, onChange: event => setChangeNote(event.target.value) }))
              : null,
          )
          : h(
            React.Fragment,
            null,
            h(
              'div',
              { className: 'kjb-grid' },
              h(Field, { label: t('fieldType') },
                h('select', { value: itemType, onChange: event => setItemType(event.target.value) },
                  typeOptions.map(row => h('option', { key: String(row.value), value: row.value }, row.label)))),
              h(Field, { label: t('fieldStatus') },
                h('select', { value: status, onChange: event => setStatus(event.target.value) },
                  h('option', { value: '' }, t('keepDefault')),
                  statusOptions.map(row => h('option', { key: String(row.value), value: row.value }, row.label)))),
              h(Field, { label: t('fieldPriority') },
                h('select', { value: priority, onChange: event => setPriority(event.target.value) },
                  h('option', { value: '' }, t('keepDefault')),
                  priorityOptions.map(row => h('option', { key: String(row.value), value: row.value }, row.label)))),
              h(Field, { label: t('fieldOwner') },
                h('input', { value: owner, onChange: event => setOwner(event.target.value) })),
              h(Field, { label: t('fieldDue') },
                h('input', { value: dueDate, onChange: event => setDueDate(event.target.value), placeholder: 'YYYY-MM-DD' })),
              h(Field, { label: t('fieldLabels') },
                h('input', { value: labels, onChange: event => setLabels(event.target.value), placeholder: 'CRM,联调' })),
            ),
            h(Field, { label: t('fieldDescription') },
              h('textarea', { value: description, onChange: event => setDescription(event.target.value) })),
          ),
      )
    }

    /** Connection settings; the API key is write-only here. */
    function SettingsDialog({ status, t, onClose, onSave }) {
      const [baseUrl, setBaseUrl] = useState(status.baseUrl ?? '')
      const [apiKeyEnv, setApiKeyEnv] = useState(status.apiKeyEnv ?? 'KJB_API_KEY')
      const [timeoutMs, setTimeoutMs] = useState(String(status.timeoutMs ?? 15000))
      const [apiKey, setApiKey] = useState('')
      const [clearKey, setClearKey] = useState(false)
      const [busy, setBusy] = useState(false)
      const [testing, setTesting] = useState(false)
      const [test, setTest] = useState(undefined)
      const [error, setError] = useState(undefined)

      const runTest = async () => {
        setTesting(true)
        setTest(undefined)
        try {
          setTest(await api('/test'))
        } catch (failure) {
          setTest({ ok: false, error: describeFailure(failure, t) })
        } finally {
          setTesting(false)
        }
      }

      const submit = async () => {
        setBusy(true)
        setError(undefined)
        try {
          await onSave({
            baseUrl: baseUrl.trim(),
            apiKeyEnv: apiKeyEnv.trim(),
            timeoutMs: Number(timeoutMs),
            ...(apiKey.trim() === '' ? {} : { apiKey: apiKey.trim() }),
            ...(clearKey ? { clearApiKey: true } : {}),
          })
        } catch (failure) {
          setError(failure instanceof Error ? failure.message : String(failure))
          setBusy(false)
        }
      }

      return h(
        Dialog,
        {
          title: t('settingsTitle'),
          onClose: busy ? () => {} : onClose,
          footer: [
            h('button', {
              key: 'test',
              type: 'button',
              className: 'kjb-btn',
              onClick: runTest,
              disabled: busy || testing,
            }, testing ? t('testing') : t('testConnection')),
            h('div', { key: 'spacer', className: 'kjb-spacer' }),
            h('button', { key: 'cancel', type: 'button', className: 'kjb-btn', onClick: onClose, disabled: busy }, t('cancel')),
            h('button', { key: 'save', type: 'button', className: 'kjb-btn primary', onClick: submit, disabled: busy },
              busy ? t('saving') : t('save')),
          ],
        },
        error === undefined ? null : h('div', { className: 'kjb-error' }, error),
        h('div', { className: 'kjb-hint' }, t('settingsIntro')),
        h(Field, { label: t('fieldBaseUrl'), hint: t('fieldBaseUrlHint') },
          h('input', { value: baseUrl, placeholder: 'https://kjb.example.com', onChange: event => setBaseUrl(event.target.value) })),
        h(
          'div',
          { className: 'kjb-grid' },
          h(Field, { label: t('fieldKeyEnv'), hint: t('fieldKeyEnvHint') },
            h('input', { value: apiKeyEnv, onChange: event => setApiKeyEnv(event.target.value) })),
          h(Field, { label: t('fieldTimeout') },
            h('input', { value: timeoutMs, inputMode: 'numeric', onChange: event => setTimeoutMs(event.target.value) })),
        ),
        h(
          Field,
          {
            label: t('fieldApiKey'),
            hint: status.apiKeyConfigured
              ? `${t('keyConfigured')}${status.apiKeyMasked ? ` · ${status.apiKeyMasked}` : ''}${status.apiKeySource ? ` · ${status.apiKeySource}` : ''}`
              : t('keyMissing'),
          },
          h('input', {
            type: 'password',
            value: apiKey,
            autoComplete: 'off',
            placeholder: status.apiKeyConfigured ? '••••••••（留空表示不修改）' : 'sk-...',
            onChange: event => setApiKey(event.target.value),
          }),
        ),
        status.apiKeyConfigured
          ? h(
            'label',
            { className: 'kjb-check' },
            h('input', {
              type: 'checkbox',
              checked: clearKey,
              onChange: event => setClearKey(event.target.checked),
            }),
            t('clearKey'),
          )
          : null,
        h('div', { className: 'kjb-hint' }, t('settingsSecretHint')),
        test === undefined ? null : h('div', { className: 'kjb-test' },
          test.error === undefined ? null : h('div', { className: 'kjb-error' }, test.error),
          ...[
            ['meta', t('testMeta')],
            ['workItems', t('testWorkItems')],
            ['documents', t('testDocuments')],
          ].map(([key, label]) => {
            const entry = test[key]
            if (entry === undefined) return null
            return h('div', { key, className: 'kjb-test-row' },
              h('span', { className: `kjb-test-dot ${entry.ok ? 'ok' : 'fail'}` }, entry.ok ? '✓' : '✗'),
              h('span', { className: 'kjb-test-label' }, label),
              h('span', { className: 'kjb-test-detail' },
                entry.ok ? `${entry.latencyMs} ms` : `${entry.status ?? ''} ${entry.message ?? ''}`.trim()))
          }),
          h('div', { className: 'kjb-hint' }, t('testHint'))),
      )
    }

    /** One list row. */
    function Row({ row, selected, t, onSelect, onQuote }) {
      const isDoc = row.kind === 'document'
      return h(
        'div',
        {
          className: 'kjb-row',
          role: 'button',
          tabIndex: 0,
          'data-selected': selected ? 'true' : 'false',
          onClick: () => onSelect(row),
          onKeyDown: event => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              onSelect(row)
            }
          },
        },
        h(Glyph, { size: 15, path: isDoc ? ICONS.document : ICONS.requirement }),
        h(
          'div',
          { className: 'kjb-row-main' },
          h(
            'div',
            { className: 'kjb-row-title' },
            row.code ? h('span', { className: 'kjb-code' }, row.code) : null,
            h('span', null, row.title),
          ),
          h(
            'div',
            { className: 'kjb-row-meta' },
            row.itemTypeLabel ? h('span', { className: 'kjb-pill' }, row.itemTypeLabel) : null,
            row.statusLabel ? h('span', { className: `kjb-pill ${statusTone(row.statusLabel, row.status)}` }, row.statusLabel) : null,
            row.priorityLabel ? h('span', { className: 'kjb-pill' }, row.priorityLabel) : null,
            isDoc && row.categoryName ? h('span', null, row.categoryName) : null,
            row.owner ? h('span', null, row.owner) : null,
            row.updatedAt ? h('span', null, relativeTime(row.updatedAt)) : null,
          ),
          row.snippet ? h('div', { className: 'kjb-snippet' }, row.snippet) : null,
        ),
        h(
          'button',
          {
            type: 'button',
            className: 'kjb-btn icon ghost kjb-row-quote',
            title: t('quote'),
            'aria-label': t('quote'),
            onClick: event => {
              event.stopPropagation()
              onQuote(row)
            },
          },
          h(Glyph, { path: ICONS.quote }),
        ),
      )
    }

    /** The management page. */
    function KjbPage({ env }) {
      const { t, ctx } = env
      const [tab, setTab] = useState('work-item')
      const [query, setQuery] = useState('')
      const [keyword, setKeyword] = useState('')
      const [status, setStatus] = useState('')
      const [priority, setPriority] = useState('')
      const [itemType, setItemType] = useState('10')
      const [categoryId, setCategoryId] = useState('')
      const [seenCategories, setSeenCategories] = useState([])
      const [page, setPage] = useState(1)
      const [list, setList] = useState({ items: [], total: 0, pageNum: 1, loading: false, error: undefined })
      const [meta, setMeta] = useState({ itemTypes: [], statuses: [], priorities: [], categories: [] })
      const [statusInfo, setStatusInfo] = useState(undefined)
      const [selected, setSelected] = useState(undefined)
      const [detail, setDetail] = useState({ record: undefined, loading: false, error: undefined })
      const [dialog, setDialog] = useState(undefined)
      const [settingsOpen, setSettingsOpen] = useState(false)
      const [toast, setToast] = useState(undefined)
      const [reload, setReload] = useState(0)

      const notify = useCallback((message, kind = 'ok') => {
        setToast({ message, kind })
      }, [])

      useEffect(() => {
        if (toast === undefined) return undefined
        const timer = setTimeout(() => setToast(undefined), 3200)
        return () => clearTimeout(timer)
      }, [toast])

      useEffect(() => {
        const timer = setTimeout(() => setKeyword(query.trim()), 250)
        return () => clearTimeout(timer)
      }, [query])

      useEffect(() => {
        setPage(1)
      }, [tab, keyword, status, priority, itemType, categoryId])

      const refreshStatus = useCallback(async () => {
        try {
          const data = await api('/settings')
          setStatusInfo(data.status)
          return data.status
        } catch (error) {
          setStatusInfo({ configured: false, error: describeFailure(error, t) })
          return undefined
        }
      }, [t])

      useEffect(() => {
        let cancelled = false
        void refreshStatus().then(async info => {
          if (cancelled || info === undefined || info.configured !== true) return
          try {
            const dict = await api('/meta')
            if (!cancelled) {
              setMeta(dict)
              const types = dict.itemTypes ?? []
              if (types.length > 0 && !types.some(row => String(row.value) === '10')) {
                setItemType(String(types[0].value))
              }
            }
          } catch {
            /* dictionaries are optional: the page still lists records */
          }
        })
        return () => {
          cancelled = true
        }
      }, [refreshStatus, reload])

      const configured = statusInfo?.configured === true

      useEffect(() => {
        if (!configured) return undefined
        let cancelled = false
        setList(current => ({ ...current, loading: true, error: undefined }))
        const params = {
          pageNum: page,
          pageSize: PAGE_SIZE,
          keyword: keyword === '' ? undefined : keyword,
          itemType: tab === 'work-item' && itemType !== '' ? itemType : undefined,
          status: tab === 'work-item' && itemType !== '' && status !== '' ? status : undefined,
          priority: tab === 'work-item' && itemType !== '' && priority !== '' ? priority : undefined,
          categoryId: tab === 'document' && categoryId !== '' ? categoryId : undefined,
        }
        api(`/items/${tab}`, { query: params })
          .then(data => {
            if (cancelled) return
            setList({ items: data.items, total: data.total, pageNum: data.pageNum ?? page, loading: false, error: undefined })
          })
          .catch(error => {
            if (cancelled) return
            setList(current => ({ ...current, items: [], loading: false, error: describeFailure(error, t) }))
          })
        return () => {
          cancelled = true
        }
      }, [configured, tab, keyword, status, priority, itemType, categoryId, page, reload, t])

      // `meta` has no document categories in this deployment, so the filter is
      // built from the categories the loaded document rows report.
      useEffect(() => {
        if (tab !== 'document') return
        const known = new Map(seenCategories.map(row => [String(row.value), row]))
        for (const row of list.items) {
          if (row.categoryId === undefined || row.categoryId === null) continue
          if (!known.has(String(row.categoryId))) {
            known.set(String(row.categoryId), { value: row.categoryId, label: row.categoryName || String(row.categoryId) })
          }
        }
        const next = [...known.values()]
        if (next.length !== seenCategories.length) setSeenCategories(next)
      }, [tab, list.items, seenCategories])

      const openRecord = useCallback(async row => {
        setSelected({ kind: row.kind, id: row.id })
        setDetail({ record: undefined, loading: true, error: undefined })
        try {
          const data = await api(`/items/${row.kind}/${encodeURIComponent(row.id)}`)
          setDetail({ record: data, loading: false, error: undefined })
        } catch (error) {
          setDetail({ record: undefined, loading: false, error: describeFailure(error, t) })
        }
      }, [t])

      const quote = useCallback((row) => {
        const text = mentionFor(row.kind, row.id, row.title)
        try {
          ctx.uiWorkspace.startSession(undefined, { prompt: `${text} `, whenDraftExists: 'append' })
          notify(t('quoted'))
        } catch (error) {
          notify(error instanceof Error ? error.message : String(error), 'error')
        }
      }, [ctx, notify, t])

      const submitRecord = useCallback(async values => {
        const mode = dialog.mode
        if (mode === 'create') {
          const data = await api(`/items/${tab}`, { method: 'POST', body: values })
          setDialog(undefined)
          notify(t('created'))
          setReload(value => value + 1)
          setSelected({ kind: data.kind, id: data.item.id })
          setDetail({ record: data, loading: false, error: undefined })
        } else {
          const kind = detail.record?.kind ?? tab
          const id = detail.record?.item?.id
          const data = await api(`/items/${kind}/${encodeURIComponent(id)}`, { method: 'PUT', body: values })
          setDialog(undefined)
          notify(t('updated'))
          setDetail({ record: data, loading: false, error: undefined })
          setReload(value => value + 1)
        }
      }, [dialog, tab, detail, notify, t])

      const removeRecord = useCallback(async () => {
        const record = detail.record
        if (record === undefined) return
        if (globalThis.confirm?.(t('confirmDelete', { title: record.item.title })) !== true) return
        try {
          await api(`/items/${record.kind}/${encodeURIComponent(record.item.id)}`, { method: 'DELETE' })
          setDetail({ record: undefined, loading: false, error: undefined })
          setSelected(undefined)
          notify(t('deleted'))
          setReload(value => value + 1)
        } catch (error) {
          notify(describeFailure(error, t), 'error')
        }
      }, [detail, notify, t])

      const saveSettings = useCallback(async values => {
        await api('/settings', { method: 'PUT', body: values })
        setSettingsOpen(false)
        notify(t('settingsSaved'))
        await refreshStatus()
        setReload(value => value + 1)
      }, [notify, refreshStatus, t])

      const totalPages = Math.max(1, Math.ceil(list.total / PAGE_SIZE))
      const showSetup = configured === false && statusInfo !== undefined

      const typeRow = meta.itemTypes.find(row => String(row.value) === itemType)
      const statusOptions = typeRow?.statuses ?? []
      const categories = meta.categories.length > 0 ? meta.categories : seenCategories

      const filters = tab === 'work-item'
        ? [
          h('select', {
            key: 'type',
            className: 'kjb-select',
            value: itemType,
            'aria-label': t('filterType'),
            onChange: event => {
              setItemType(event.target.value)
              setStatus('')
            },
          },
          h('option', { value: '' }, t('filterTypeAll')),
          ...meta.itemTypes.map(row => h('option', { key: String(row.value), value: row.value }, row.label))),
          h('select', {
            key: 'status',
            className: 'kjb-select',
            value: status,
            disabled: statusOptions.length === 0,
            'aria-label': t('filterStatus'),
            onChange: event => setStatus(event.target.value),
          },
          h('option', { value: '' }, t('filterStatusAll')),
          ...statusOptions.map(row => h('option', { key: String(row.value), value: row.value }, row.label))),
          h('select', {
            key: 'priority',
            className: 'kjb-select',
            value: priority,
            'aria-label': t('filterPriority'),
            onChange: event => setPriority(event.target.value),
          },
          h('option', { value: '' }, t('filterPriorityAll')),
          ...meta.priorities.map(row => h('option', { key: String(row.value), value: row.value }, row.label))),
        ]
        : [
          h('select', {
            key: 'category',
            className: 'kjb-select',
            value: categoryId,
            disabled: categories.length === 0,
            'aria-label': t('filterCategory'),
            onChange: event => setCategoryId(event.target.value),
          },
          h('option', { value: '' }, t('filterCategoryAll')),
          ...categories.map(row => h('option', { key: String(row.value), value: row.value }, row.label))),
        ]

      const body = showSetup
        ? h(
          'div',
          { className: 'kjb-setup' },
          h('h3', null, t('setupTitle')),
          h('p', null, t('setupBody')),
          h('p', null, t('setupKeyHint')),
          h('button', { type: 'button', className: 'kjb-btn primary', onClick: () => setSettingsOpen(true) },
            t('settingsTitle')),
          statusInfo?.error ? h('div', { className: 'kjb-error' }, statusInfo.error) : null,
        )
        : h(
          'div',
          { className: 'kjb-body' },
          h(
            'div',
            { className: 'kjb-list' },
            list.error === undefined ? null : h('div', { className: 'kjb-error' }, list.error),
            list.loading && list.items.length === 0
              ? h('div', { className: 'kjb-empty' }, t('loading'))
              : list.items.length === 0
                ? h(
                  'div',
                  { className: 'kjb-empty' },
                  h(Glyph, { size: 28, path: tab === 'document' ? ICONS.document : ICONS.requirement }),
                  h('div', null, keyword === '' ? t('emptyList') : t('emptySearch')),
                )
                : list.items.map(row => h(Row, {
                  key: `${row.kind}:${row.id}`,
                  row,
                  selected: selected !== undefined && String(selected.id) === String(row.id) && selected.kind === row.kind,
                  t,
                  onSelect: openRecord,
                  onQuote: quote,
                })),
            h(
              'div',
              { className: 'kjb-foot' },
              h('span', null, t('totalCount', { count: list.total })),
              h(
                'div',
                { className: 'kjb-pager' },
                h('button', {
                  type: 'button',
                  className: 'kjb-btn icon',
                  disabled: page <= 1 || list.loading,
                  'aria-label': t('prev'),
                  onClick: () => setPage(value => Math.max(1, value - 1)),
                }, h(Glyph, { path: 'M10 4 6 8l4 4' })),
                h('span', null, t('pageOf', { page: list.pageNum ?? page, total: totalPages })),
                h('button', {
                  type: 'button',
                  className: 'kjb-btn icon',
                  disabled: page >= totalPages || list.loading,
                  'aria-label': t('next'),
                  onClick: () => setPage(value => Math.min(totalPages, value + 1)),
                }, h(Glyph, { path: ICONS.chevron })),
              ),
            ),
          ),
          h(
            'div',
            { className: 'kjb-detail' },
            detail.loading
              ? h('div', { className: 'kjb-empty' }, t('loading'))
              : detail.error !== undefined
                ? h('div', { className: 'kjb-error' }, detail.error)
                : detail.record === undefined
                  ? h(
                    'div',
                    { className: 'kjb-empty' },
                    h(Glyph, { size: 30, path: ICONS.requirement }),
                    h('div', null, t('detailEmpty')),
                  )
                  : h(RecordDetail, {
                    record: detail.record,
                    t,
                    onQuote: row => quote({ ...row, kind: detail.record.kind, id: detail.record.item.id, title: detail.record.item.title }),
                    onEdit: () => setDialog({ mode: 'edit' }),
                    onDelete: removeRecord,
                  }),
          ),
        )

      return h(
        'div',
        { className: 'kjb-page' },
        h(
          'div',
          { className: 'kjb-header' },
          h(
            'div',
            null,
            h('div', { className: 'kjb-title' }, t('panel')),
            h('div', { className: 'kjb-subtitle' },
              configured
                ? `${statusInfo.baseUrl || t('notConfigured')}${statusInfo.version ? ` · v${statusInfo.version}` : ''}`
                : t('notConfigured')),
          ),
          h('div', { className: 'kjb-spacer' }),
          h('button', {
            type: 'button',
            className: 'kjb-btn icon ghost',
            title: t('refresh'),
            'aria-label': t('refresh'),
            onClick: () => setReload(value => value + 1),
          }, h(Glyph, { path: ICONS.refresh })),
          h('button', {
            type: 'button',
            className: 'kjb-btn icon ghost',
            title: t('settingsTitle'),
            'aria-label': t('settingsTitle'),
            onClick: () => setSettingsOpen(true),
          }, h(Glyph, { path: ICONS.settings })),
          h('button', {
            type: 'button',
            className: 'kjb-btn primary',
            disabled: !configured,
            onClick: () => setDialog({ mode: 'create' }),
          }, h(Glyph, { path: ICONS.plus }), t('create')),
        ),
        h(
          'div',
          { className: 'kjb-toolbar' },
          h(
            'div',
            { className: 'kjb-tabs', role: 'tablist' },
            h('button', {
              type: 'button',
              role: 'tab',
              className: 'kjb-tab',
              'data-active': tab === 'work-item' ? 'true' : 'false',
              'aria-selected': tab === 'work-item',
              onClick: () => setTab('work-item'),
            }, t('tabWorkItems')),
            h('button', {
              type: 'button',
              role: 'tab',
              className: 'kjb-tab',
              'data-active': tab === 'document' ? 'true' : 'false',
              'aria-selected': tab === 'document',
              onClick: () => setTab('document'),
            }, t('tabDocuments')),
          ),
          h(
            'div',
            { className: 'kjb-search' },
            h(Glyph, { size: 14, path: ICONS.search }),
            h('input', {
              value: query,
              placeholder: t('searchPlaceholder'),
              'aria-label': t('searchPlaceholder'),
              onChange: event => setQuery(event.target.value),
            }),
          ),
          ...filters,
        ),
        body,
        dialog === undefined
          ? null
          : h(RecordDialog, {
            mode: dialog.mode,
            kind: dialog.mode === 'edit' ? (detail.record?.kind ?? tab) : tab,
            record: dialog.mode === 'edit' ? detail.record?.item : undefined,
            meta,
            categories,
            defaultItemType: itemType === '' ? undefined : itemType,
            t,
            onClose: () => setDialog(undefined),
            onSubmit: submitRecord,
          }),
        settingsOpen
          ? h(SettingsDialog, {
            status: statusInfo ?? {},
            t,
            onClose: () => setSettingsOpen(false),
            onSave: saveSettings,
          })
          : null,
        toast === undefined
          ? null
          : h('div', { className: `kjb-toast${toast.kind === 'error' ? ' error' : ''}` }, toast.message),
      )
    }

    /** Read-only detail pane for one record. */
    function RecordDetail({ record, t, onQuote, onEdit, onDelete }) {
      const item = record.item
      const isDocument = record.kind === 'document'
      const body = isDocument ? item.content : item.description
      const meta = [
        item.code ? `${t('fieldCode')} ${item.code}` : undefined,
        item.itemTypeLabel,
        item.categoryName,
        item.statusLabel || (item.status === undefined || item.status === null ? undefined : String(item.status)),
        item.priorityLabel,
        item.owner ? `${t('fieldOwner')} ${item.owner}` : undefined,
        item.iteration,
        item.dueDate ? `${t('fieldDue')} ${item.dueDate}` : undefined,
        item.updatedAt ? `${t('fieldUpdated')} ${relativeTime(item.updatedAt)}` : undefined,
      ].filter(Boolean)
      return h(
        'div',
        null,
        h('h2', { className: 'kjb-detail-title' }, item.title),
        h('div', { className: 'kjb-detail-meta' }, meta.map((entry, index) => h('span', { key: index }, entry))),
        h(
          'div',
          { className: 'kjb-actions' },
          h('button', { type: 'button', className: 'kjb-btn primary', onClick: onQuote },
            h(Glyph, { path: ICONS.quote }), t('quote')),
          h('button', { type: 'button', className: 'kjb-btn', onClick: onEdit }, t('edit')),
          h('button', { type: 'button', className: 'kjb-btn danger', onClick: onDelete },
            h(Glyph, { path: ICONS.trash }), t('delete')),
        ),
        h('div', { className: `kjb-body-text${body ? '' : ' empty'}` }, body || t('noBody')),
      )
    }

    // #endregion

    return {
      name: 'kjb-in-dsh',
      inject: ['slots', 'locale'],
      apply(ctx) {
        const zh = {
          panel: 'KJB 需求与文档',
          subtitle: '需求 · PRD',
          create: '新建',
          edit: '编辑',
          delete: '删除',
          save: '保存',
          saving: '保存中…',
          cancel: '取消',
          refresh: '刷新',
          quote: '引用到对话',
          quoted: '已写入会话草稿，继续输入你的指令即可',
          created: '已创建',
          updated: '已保存',
          deleted: '已删除',
          loading: '加载中…',
          notConfigured: '未配置',
          tabWorkItems: '工作项',
          tabDocuments: '文档',
          filterType: '类型',
          filterTypeAll: '全部类型',
          testConnection: '测试连接',
          testing: '测试中…',
          testMeta: '字典接口',
          testWorkItems: '工作项接口',
          testDocuments: '文档接口',
          testHint: '测试使用已保存的设置；改完地址请先保存再测试。',
          searchPlaceholder: '搜索标题、编号或正文',
          filterStatus: '状态',
          filterStatusAll: '全部状态',
          filterPriority: '优先级',
          filterPriorityAll: '全部优先级',
          filterCategory: '分类',
          filterCategoryAll: '全部分类',
          totalCount: '共 {count} 条',
          pageOf: '第 {page} / {total} 页',
          prev: '上一页',
          next: '下一页',
          emptyList: '这里还没有记录',
          emptySearch: '没有匹配的记录',
          detailEmpty: '从左侧选择一条需求或文档',
          noBody: '这条记录没有正文',
          fieldTitle: '标题',
          fieldTitlePlaceholder: '一句话说清楚要做什么',
          fieldDescription: '描述 / 正文',
          fieldContent: '文档正文',
          fieldContentHint: 'Markdown。写 PRD 时可以先用工具读取相关需求与参考文档。',
          fieldCategory: '分类',
          fieldCategoryEmpty: '服务端没有返回分类字典，直接填写分类 id，或先用文档接口确认。',
          fieldCategoryManual: '分类 id（数字）',
          fieldChangeNote: '变更说明',
          fieldChangeNoteHint: '会写入 KJB 的文档历史',
          fieldType: '需求类型',
          fieldStatus: '状态',
          fieldPriority: '优先级',
          fieldOwner: '处理人',
          fieldDue: '截止日期',
          fieldLabels: '标签',
          fieldCode: '编号',
          fieldUpdated: '更新于',
          keepDefault: '保持默认',
          none: '无',
          fieldRequired: '标题不能为空',
          fieldCategoryRequired: '文档必须选择分类',
          confirmDelete: '确定删除「{title}」吗？删除后无法在插件内恢复。',
          settingsTitle: '连接设置',
          settingsIntro: '服务地址与超时保存在本机；API Key 写入 DSH 凭据库，不写入插件配置，也不会出现在浏览器请求里。',
          fieldBaseUrl: '服务地址',
          fieldBaseUrlHint: 'KJB 部署地址，可带路径前缀；末尾斜杠可省略。',
          fieldKeyEnv: '凭据名',
          fieldKeyEnvHint: '读取 API Key 所用的环境变量名，默认 KJB_API_KEY。',
          fieldTimeout: '超时（毫秒）',
          fieldApiKey: 'API Key',
          keyConfigured: '已配置',
          keyMissing: '未配置：填写后保存，或改用 $DSH_HOME/.env',
          clearKey: '清除已保存的 Key',
          settingsSecretHint: 'Key 只在本机 Host 进程读取；保存后立即生效，无需重启。',
          settingsSaved: '设置已保存',
          setupTitle: '先把 KJB 接上',
          setupBody: '填写 KJB 服务地址并保存 API Key 后，这里会列出需求与 PRD 文档。',
          setupKeyHint: 'API Key 存放在 DSH 凭据库（$DSH_HOME/.credentials.yaml，仅本人可读），不会写进插件配置或仓库。',
          errorStalePage: '页面与插件进程已不同步（插件可能重启过），请刷新页面后重试。',
          errorOrigin: '页面来源与插件监听地址不一致，请用同一个地址打开 DSH。',
          errorNotConfigured: 'KJB 尚未配置：请打开右上角设置填写服务地址与 API Key。',
          errorUnauthorized: 'API Key 无效、已停用或已过期。',
          errorForbidden: '当前 API Key 没有这个操作的权限。',
          errorNotFound: '记录不存在或已被删除。',
          errorTimeout: 'KJB 响应超时，请稍后重试。',
          errorNetwork: '无法连接 KJB，请检查服务地址与网络。',
        }
        const en = {
          panel: 'KJB requirements & docs',
          subtitle: 'Requirements · PRD',
          create: 'New',
          edit: 'Edit',
          delete: 'Delete',
          save: 'Save',
          saving: 'Saving…',
          cancel: 'Cancel',
          refresh: 'Refresh',
          quote: 'Quote in chat',
          quoted: 'Added to the chat draft — keep typing your instruction',
          created: 'Created',
          updated: 'Saved',
          deleted: 'Deleted',
          loading: 'Loading…',
          notConfigured: 'Not configured',
          tabWorkItems: 'Work items',
          tabDocuments: 'Documents',
          filterType: 'Type',
          filterTypeAll: 'All types',
          testConnection: 'Test connection',
          testing: 'Testing…',
          testMeta: 'Dictionaries',
          testWorkItems: 'Work items',
          testDocuments: 'Documents',
          testHint: 'The test uses the saved settings — save a changed address first.',
          searchPlaceholder: 'Search title, code or body',
          filterStatus: 'Status',
          filterStatusAll: 'All statuses',
          filterPriority: 'Priority',
          filterPriorityAll: 'All priorities',
          filterCategory: 'Category',
          filterCategoryAll: 'All categories',
          totalCount: '{count} records',
          pageOf: 'Page {page} / {total}',
          prev: 'Previous page',
          next: 'Next page',
          emptyList: 'Nothing here yet',
          emptySearch: 'No matching records',
          detailEmpty: 'Select a requirement or document',
          noBody: 'This record has no body',
          fieldTitle: 'Title',
          fieldTitlePlaceholder: 'Say what should happen in one line',
          fieldDescription: 'Description',
          fieldContent: 'Document body',
          fieldContentHint: 'Markdown. Read the related requirements and reference docs first.',
          fieldCategory: 'Category',
          fieldCategoryEmpty: 'The server returned no category dictionary — type the category id.',
          fieldCategoryManual: 'Category id',
          fieldChangeNote: 'Change note',
          fieldChangeNoteHint: 'Recorded in KJB document history',
          fieldType: 'Type',
          fieldStatus: 'Status',
          fieldPriority: 'Priority',
          fieldOwner: 'Owner',
          fieldDue: 'Due date',
          fieldLabels: 'Labels',
          fieldCode: 'Code',
          fieldUpdated: 'Updated',
          keepDefault: 'Keep default',
          none: 'None',
          fieldRequired: 'Title is required',
          fieldCategoryRequired: 'A document needs a category',
          confirmDelete: 'Delete “{title}”? This cannot be undone from the plugin.',
          settingsTitle: 'Connection settings',
          settingsIntro: 'The address and timeout stay on this machine; the API key goes to the DSH credential store, never to plugin config or a browser request.',
          fieldBaseUrl: 'Server address',
          fieldBaseUrlHint: 'KJB deployment root, optionally with a path prefix.',
          fieldKeyEnv: 'Credential name',
          fieldKeyEnvHint: 'Environment variable name holding the key, KJB_API_KEY by default.',
          fieldTimeout: 'Timeout (ms)',
          fieldApiKey: 'API key',
          keyConfigured: 'Configured',
          keyMissing: 'Missing — save one here, or use $DSH_HOME/.env',
          clearKey: 'Remove the stored key',
          settingsSecretHint: 'The key is read by the local Host process only; saves apply immediately.',
          settingsSaved: 'Settings saved',
          setupTitle: 'Connect KJB first',
          setupBody: 'Save the KJB server address and an API key, then requirements and PRD documents appear here.',
          setupKeyHint: 'The key is stored in the DSH credential store (owner-readable file), not in plugin config or the repo.',
          errorStalePage: 'This page is out of sync with the plugin process (it may have restarted). Refresh the page and retry.',
          errorOrigin: 'The page origin does not match the plugin listener — open DSH on the same address.',
          errorNotConfigured: 'KJB is not configured yet — open Settings and fill in the address and key.',
          errorUnauthorized: 'The API key is invalid, disabled or expired.',
          errorForbidden: 'This API key lacks the permission for that action.',
          errorNotFound: 'The record does not exist or was deleted.',
          errorTimeout: 'KJB did not answer in time. Try again.',
          errorNetwork: 'Cannot reach KJB — check the address and network.',
        }

        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'kjb: dictionaries')
        ctx.effect(() => installStyles(), 'kjb: styles')
        const t = ctx.locale.bind(NS)

        /** The page receives the environment once, so slot components stay prop-only. */
        const env = { t, ctx }
        const BoundPage = slotProps => h(KjbPage, { ...slotProps, env })

        // Register the page before the sidebar entry: a sidebar row refuses to
        // select a key that `main` does not resolve.
        ctx.slots.inject('main', () => ctx.slots.register(
          { name: 'main', key: PANEL_ID, locale: NS },
          BoundPage,
        ))
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register(
          { name: 'sidebar.panellist', id: PANEL_ID, order: 12, label: () => t('panel'), locale: NS },
          PanelIcon,
        ))

        // `@` reference source: requirements and documents beside files and sessions.
        ctx.inject(['inputTriggers'], (triggerCtx) => {
          const source = {
            trigger: '@',
            name: 'kjb',
            order: 20,
            showGroupTitle: true,
            async candidates(session, request) {
              const query = String(request?.query ?? '').trim()
              try {
                const data = await api('/search', { query: { q: query, limit: 6 } })
                const rows = [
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
                request?.signal?.throwIfAborted?.()
                return rows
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
          triggerCtx.effect(() => triggerCtx.inputTriggers.registerSource(source), 'kjb: @ source')
        })

        // Chips in sent messages. The renderer arrives with newer clients only;
        // without it the plain mention text stays readable.
        ctx.inject(['uiConversation'], (textCtx) => {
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
