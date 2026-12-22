#!/usr/bin/env node
/**
 * Render the built browser page in jsdom with mocked bridge replies.
 *
 * This catches the class of defect that registration-only tests miss: a slot
 * entry that registers but throws while rendering (the whole sidebar row then
 * disappears). Run after `npm run build`:
 *
 *   node scripts/render-check.mjs
 */
import { JSDOM } from 'jsdom'
import * as HostReact from 'react'
import { createRoot } from 'react-dom/client'

const dom = new JSDOM('<!doctype html><html><body><div id="host"></div></body></html>', {
  url: 'http://127.0.0.1:63822/',
  pretendToBeVisual: true,
})
const { window } = dom
globalThis.window = window
globalThis.document = window.document
globalThis.getComputedStyle = window.getComputedStyle
globalThis.requestAnimationFrame = callback => setTimeout(callback, 0)
globalThis.cancelAnimationFrame = id => clearTimeout(id)
for (const name of [
  'DocumentFragment', 'Event', 'CustomEvent', 'MouseEvent', 'KeyboardEvent', 'PointerEvent',
  'Node', 'Element', 'HTMLElement', 'HTMLInputElement', 'HTMLButtonElement', 'HTMLDivElement', 'HTMLSpanElement',
  'HTMLTextAreaElement', 'HTMLAnchorElement', 'HTMLUListElement', 'HTMLTableElement', 'HTMLBodyElement',
  'DOMRect', 'Range', 'Selection', 'MutationObserver', 'CSS', 'NodeFilter', 'NodeIterator', 'TreeWalker', 'HTMLCollection', 'NamedNodeMap',
]) {
  if (window[name] !== undefined) globalThis[name] = window[name]
}
window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }
if (typeof window.PointerEvent === 'undefined') {
  window.PointerEvent = class PointerEvent extends window.MouseEvent {}
}
globalThis.PointerEvent = window.PointerEvent
window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })
window.__KJB_PLUGIN__ = { token: 'render-check', path: '/kjb', origin: 'http://127.0.0.1:63822' }

const meta = {
  itemTypes: [
    { value: 10, label: '需求', statuses: [{ value: 11, label: '待规划', category: 10 }, { value: 15, label: '已完成', category: 30 }] },
    { value: 20, label: '任务', statuses: [{ value: 21, label: '待办', category: 10 }] },
  ],
  statuses: [{ value: 11, label: '待规划', category: 10 }, { value: 15, label: '已完成', category: 30 }],
  priorities: [{ value: 1, label: '紧急' }, { value: 2, label: '高' }, { value: 3, label: '中' }],
  categories: [],
}
const items = [
  {
    ref: 'kjb:work-item/322', kind: 'work-item', id: '322', code: 'REQ-166', title: 'BOSS 端支持集团架构',
    status: 11, statusLabel: '待规划', statusCategory: 10, priority: 2, priorityLabel: '高',
    itemType: 10, itemTypeLabel: '需求', owner: 'li', creator: '管理员', iteration: '202606B',
    dueDate: '2026-12-15', createdAt: '2026-11-01T02:56:56.000+00:00', updatedAt: new Date().toISOString(),
    childCount: 1, doneChildCount: 0,
  },
  {
    ref: 'kjb:work-item/323', kind: 'work-item', id: '323', code: 'REQ-167', title: '子需求：集团树数据模型',
    status: 11, statusLabel: '待规划', statusCategory: 10, priority: 2, priorityLabel: '高',
    itemType: 20, itemTypeLabel: '任务', owner: 'li', creator: '管理员', iteration: '',
    parentId: '322', parentCode: 'REQ-166', parentTitle: 'BOSS 端支持集团架构',
    createdAt: '2026-11-02T02:56:56.000+00:00', updatedAt: '2026-11-05T15:20:29.000+00:00',
  },
  {
    ref: 'kjb:work-item/70', kind: 'work-item', id: '70', code: 'REQ-14', title: '共保比例展示', status: 15, statusLabel: '已完成',
    statusCategory: 30, priority: 3, priorityLabel: '中', itemType: 20, itemTypeLabel: '任务',
    owner: 'chen', creator: 'li', iteration: '', dueDate: '', createdAt: '2026-10-01T02:56:56.000+00:00', updatedAt: '2026-11-05T15:20:29.000+00:00',
    parentId: '999', parentCode: 'REQ-999',
  },
]

const children = [
  { id: '100', code: 'SUB-1', title: '按时发斯蒂芬', itemType: 20, itemTypeLabel: '任务', status: 23, statusLabel: '已完成', statusCategory: 30, priority: 3, priorityLabel: '中', owner: '老村长' },
  { id: '101', code: 'SUB-2', title: '官网总体框架设计', itemType: 10, itemTypeLabel: '需求', status: 11, statusLabel: '待规划', statusCategory: 10, priority: 1, priorityLabel: '紧急', owner: '' },
]

const fetchStub = async url => {
  const text = String(url)
  if (/\/items\/work-item\/\d+$/.test(text)) {
    return {
      ok: true,
      status: 200,
      json: async () => ({
        ok: true,
        data: {
          kind: 'work-item',
          ref: 'kjb:work-item/322',
          item: {
            ...items[0],
            description: text.endsWith('/70') ? '' : '介绍清楚**公司实力**、服务范围：\n\n- 共保比例\n- 查账口径',
            iteration: '202606B',
            dueDate: '2026-12-15',
            expectationStart: '2026-11-20',
            labels: ['体验', '金额精度'],
            children,
          },
        },
      }),
    }
  }
  const body = text.includes('/settings')
    ? { ok: true, data: { settings: {}, status: { configured: true, baseUrl: 'http://localhost:5174', version: '0.1.0', apiKeyConfigured: true, timeoutMs: 15000 } } }
    : text.includes('/meta')
      ? { ok: true, data: meta }
      : { ok: true, data: { kind: 'work-item', items, total: 3, pageNum: 1, pageSize: 20 } }
  return { ok: true, status: 200, json: async () => body }
}
window.fetch = fetchStub
globalThis.fetch = fetchStub

const errors = []
class Boundary extends HostReact.Component {
  constructor(props) { super(props); this.state = { failed: null } }
  static getDerivedStateFromError(error) { return { failed: error } }
  componentDidCatch(error) { errors.push(error) }
  render() {
    return this.state.failed
      ? HostReact.createElement('pre', { id: 'failed' }, String(this.state.failed?.stack ?? this.state.failed))
      : this.props.children
  }
}

globalThis.window.__ModuleLoader__ = { load(definition) { globalThis.__definition = definition } }
await import('../client.js')
const plugin = globalThis.__definition.factory(name => {
  if (name === 'react') return HostReact
  throw new Error(`unexpected require(${name})`)
})

const registered = {}
const ctx = {
  effect(fn) { const disposer = fn(); return typeof disposer === 'function' ? disposer : () => {} },
  inject(names, callback) { if (names.length > 0) callback(ctx) },
  get() { return undefined },
  locale: { register(namespace, dictionaries) { registered[namespace] = dictionaries; return () => {} }, bind: namespace => (key, params) => {
    const template = registered[namespace]?.zh?.[key] ?? key
    return params === undefined ? template : template.replace(/\{(\w+)\}/g, (_m, name) => String(params[name] ?? ''))
  } },
  slots: { inject(name, factory) { factory(); return () => {} }, register(options, component) { registered[options.name] = component; return () => {} } },
  inputTriggers: { registerSource() { return () => {} } },
  uiConversation: { userText: { register() { return () => {} } } },
  uiWorkspace: { startSession() {} },
}
plugin.apply(ctx)

const Page = registered.main
const env = { t: ctx.locale.bind('kjb'), ctx }
createRoot(document.getElementById('host')).render(
  HostReact.createElement(Boundary, null, HostReact.createElement(Page, { env })),
)
await new Promise(resolve => setTimeout(resolve, 300))

// The create modal opens from the page header and must render the wide
// two-column form plus the Markdown toolbar.
const createButton = [...document.querySelectorAll('button')].find(button => button.textContent.trim() === '新建')
createButton?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
await new Promise(resolve => setTimeout(resolve, 200))
const createDialog = document.querySelector('[role="dialog"]')?.innerHTML ?? ''
const createChecks = {
  'create dialog opens': createDialog.includes('创建需求'),
  'create dialog title counter': createDialog.includes('0 / 200'),
  'create dialog property rail': createDialog.includes('类型') && createDialog.includes('优先级') && createDialog.includes('截止日期'),
  'create dialog actions': createDialog.includes('提交并继续创建') && createDialog.includes('取消'),
  'create dialog editor': createDialog.includes('kjb-md-editor') && createDialog.includes('kjb-md-toolbar'),
}
const cancelButton = [...document.querySelectorAll('[role="dialog"] button')].find(button => button.textContent.trim() === '取消')
cancelButton?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
await new Promise(resolve => setTimeout(resolve, 150))
createChecks['create dialog closes'] = document.querySelector('[role="dialog"]') === null

// Open the first row and let the detail panel load its record.
const firstRow = document.querySelector('.kjb-table-row')
firstRow?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
await new Promise(resolve => setTimeout(resolve, 250))

const html = document.getElementById('host').innerHTML
const panel = document.querySelector('[role="dialog"]')?.innerHTML ?? ''
const failed = document.getElementById('failed')?.textContent
const checks = {
  ...createChecks,
  'no render error': errors.length === 0 && failed === undefined,
  'table rendered': html.includes('<table'),
  'record title': html.includes('BOSS 端支持集团架构'),
  'priority chip': html.includes('kjb-tag-orange'),
  'status chip': html.includes('kjb-tag-blue'),
  'avatar': html.includes('kjb-avatar'),
  'due badge': html.includes('2026年12月15日截止'),
  'code column': html.includes('REQ-166') && !html.includes('>#322<'),
  'list parent progress': html.includes('0/1 子需求'),
  'children collapsed by default': !html.includes('子需求：集团树数据模型') && html.includes('kjb-tree-toggle'),
  'list orphan parent link': html.includes('父需求 REQ-999'),
  'detail title': panel.includes('BOSS 端支持集团架构'),
  'detail description': panel.includes('介绍清楚') && panel.includes('<strong>公司实力</strong>') && panel.includes('<li>共保比例</li>'),
  'detail rail': panel.includes('处理人') && panel.includes('开始日期') && panel.includes('创建于'),
  'detail children': panel.includes('子需求') && panel.includes('0/1 已完成')
    && panel.includes('1/1 已完成') && panel.includes('按时发斯蒂芬')
    && panel.includes('官网总体框架设计') && panel.includes('kjb-child-row'),
  'row menu': html.includes('更多操作'),
  'no description heading': !panel.includes('>描述<'),
}

// Column resizing: the first two headers are frozen and carry no handle; every
// later header does.
const tableHeads = [...document.querySelectorAll('.kjb-list-table thead th')]
checks['column resize handles'] = document.querySelectorAll('.kjb-col-resizer').length === 9
checks['first two columns fixed'] = tableHeads[0]?.querySelector('.kjb-col-resizer') === null
  && tableHeads[1]?.querySelector('.kjb-col-resizer') === null
checks['title column resizable'] = tableHeads[2]?.querySelector('.kjb-col-resizer') !== null
checks['frozen first columns'] = tableHeads[0]?.classList.contains('kjb-sticky-col') === true
  && tableHeads[1]?.classList.contains('kjb-sticky-col') === true
  && tableHeads[2]?.classList.contains('kjb-sticky-col') === true
// The chevron expands the parent's children, then collapses them again.
const toggle = document.querySelector('.kjb-tree-toggle')
toggle?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
await new Promise(resolve => setTimeout(resolve, 150))
const expandedHtml = document.getElementById('host').innerHTML
checks['children expand on click'] = expandedHtml.includes('子需求：集团树数据模型')
  && expandedHtml.includes('padding-left: 20px')
  && expandedHtml.includes('lucide-corner-down-right')
toggle?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
await new Promise(resolve => setTimeout(resolve, 150))
checks['children collapse again'] = !document.getElementById('host').innerHTML.includes('子需求：集团树数据模型')

// The row menu offers copy + quote + delete.
const menuTrigger = document.querySelector('button[aria-label="更多操作"]')
if (menuTrigger) {
  menuTrigger.dispatchEvent(new window.PointerEvent('pointerdown', { bubbles: true, button: 0 }))
  menuTrigger.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
  await new Promise(resolve => setTimeout(resolve, 150))
}
const menuHtml = document.body.innerHTML
checks['row menu items'] = menuHtml.includes('复制编号') && menuHtml.includes('复制标题')

// A record without a description shows the click-to-edit placeholder.
const rows = [...document.querySelectorAll('.kjb-table-row')]
const emptyRow = rows.find(row => row.textContent.includes('REQ-14'))
emptyRow?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
await new Promise(resolve => setTimeout(resolve, 250))
const emptyPanel = document.querySelector('[role="dialog"]')?.innerHTML ?? ''
checks['empty description'] = emptyPanel.includes('暂无内容，点击编辑') && emptyPanel.includes('kjb-empty-desc')

// Clicking the empty block opens the Markdown editor with its toolbar.
document.querySelector('.kjb-empty-desc')?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
await new Promise(resolve => setTimeout(resolve, 150))
const editorPanel = document.querySelector('[role="dialog"]')?.innerHTML ?? ''
checks['inline editor has toolbar'] = editorPanel.includes('kjb-md-editor') && editorPanel.includes('加粗 Ctrl+B') && editorPanel.includes('预览')

let ok = true
for (const [name, pass] of Object.entries(checks)) {
  if (!pass) ok = false
  process.stdout.write(`${pass ? 'PASS' : 'FAIL'}  ${name}\n`)
}
if (failed !== undefined) process.stdout.write(`\n${failed.slice(0, 1200)}\n`)
if (errors.length > 0) process.stdout.write(`\n${errors.map(error => error.message).join('\n')}\n`)
process.exit(ok ? 0 : 1)
