// Menus, dialogs and toasts: one host at the root of the app, called from anywhere.
//   openMenu(items, anchor)        a menu at a button or at the pointer (right click)
//   ask.confirm({...}) / ask.prompt({...})   resolve to the answer, like window.confirm/prompt
//   toast(text, kind)              a note in the corner that goes away by itself

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { Icon, type IconName } from './Icon'
import { tr } from '../i18n'

export type MenuItem =
  | { label: string; icon?: IconName; hint?: string; onSelect: () => void; disabled?: boolean; danger?: boolean }
  | { sep: true }
  | { header: string }

type Anchor = { x: number; y: number; alignRight?: boolean }
interface MenuState { items: MenuItem[]; at: Anchor; owner?: string }
interface Dialog {
  kind: 'confirm' | 'prompt'
  title: string
  body?: React.ReactNode
  confirm: string
  danger?: boolean
  value?: string
  maxLength?: number
  placeholder?: string
  resolve: (v: unknown) => void
}
interface Toast { id: number; text: string; kind: 'ok' | 'err' | 'info' }
interface State { menu: MenuState | null; dialog: Dialog | null; toasts: Toast[] }

let state: State = { menu: null, dialog: null, toasts: [] }
const subs = new Set<() => void>()
const set = (patch: Partial<State>) => { state = { ...state, ...patch }; subs.forEach(f => f()) }
const useStore = () => useSyncExternalStore(f => { subs.add(f); return () => subs.delete(f) }, () => state)

export function openMenu(items: MenuItem[], at: Anchor, owner?: string) { set({ menu: { items, at, owner } }) }
export function closeMenu() { if (state.menu) set({ menu: null }) }
export const useMenuOwner = () => useStore().menu?.owner

/** A menu at the pointer, for onContextMenu. */
export function contextMenu(e: React.MouseEvent, items: MenuItem[], owner?: string) {
  e.preventDefault()
  openMenu(items, { x: e.clientX, y: e.clientY }, owner)
}

export const ask = {
  confirm: (o: { title: string; body?: React.ReactNode; confirm?: string; danger?: boolean }) =>
    new Promise<boolean>(resolve => set({ dialog: { kind: 'confirm', confirm: o.confirm ?? tr('Continuar', 'Continue'), ...o, resolve: v => resolve(!!v) } })),
  prompt: (o: { title: string; body?: React.ReactNode; value?: string; confirm?: string; maxLength?: number; placeholder?: string }) =>
    new Promise<string | null>(resolve => set({ dialog: { kind: 'prompt', confirm: o.confirm ?? 'OK', ...o, resolve: v => resolve(v as string | null) } })),
}

let nextToast = 1
export function toast(text: string, kind: Toast['kind'] = 'ok') {
  const id = nextToast++
  set({ toasts: [...state.toasts.slice(-3), { id, text, kind }] })
  if (kind !== 'err') setTimeout(() => dismiss(id), Math.min(12000, 3500 + text.length * 40))
}
function dismiss(id: number) { set({ toasts: state.toasts.filter(t => t.id !== id) }) }

export function MenuButton({ items, title = tr('Mais opções', 'More options'), owner, className, icon = 'more', label }: {
  items: () => MenuItem[]; title?: string; owner: string; className?: string; icon?: IconName; label?: string
}) {
  const open = useMenuOwner() === owner
  return (
    <button type="button" className={(label ? 'btn' : 'icon-btn') + (open ? ' open' : '') + (className ? ' ' + className : '')} title={title}
      aria-haspopup="menu" aria-expanded={open}
      onClick={e => {
        e.stopPropagation()
        if (open) { closeMenu(); return }
        const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
        openMenu(items(), { x: r.right, y: r.bottom + 4, alignRight: true }, owner)
      }}>
      {label && <span>{label}</span>}
      <Icon name={icon} />
    </button>
  )
}

function Menu({ m }: { m: MenuState }) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)
  const [hot, setHot] = useState(-1)
  const actionable = m.items.map((it, i) => ('onSelect' in it && !it.disabled ? i : -1)).filter(i => i >= 0)

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const w = el.offsetWidth, h = el.offsetHeight
    let left = m.at.alignRight ? m.at.x - w : m.at.x
    let top = m.at.y
    left = Math.max(8, Math.min(left, window.innerWidth - w - 8))
    if (top + h > window.innerHeight - 8) top = Math.max(8, (m.at.alignRight ? m.at.y - 8 - h - 28 : m.at.y - h))
    setPos({ left, top })
  }, [m])

  useEffect(() => {
    const away = (e: Event) => { if (!ref.current?.contains(e.target as Node)) closeMenu() }
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); closeMenu() }
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        const at = actionable.indexOf(hot)
        const n = e.key === 'ArrowDown' ? (at + 1) % actionable.length : (at <= 0 ? actionable.length - 1 : at - 1)
        setHot(actionable[n])
      } else if (e.key === 'Enter' && hot >= 0) {
        e.preventDefault()
        const it = m.items[hot]
        closeMenu()
        if ('onSelect' in it) it.onSelect()
      }
    }
    const t = setTimeout(() => {
      window.addEventListener('mousedown', away)
      window.addEventListener('contextmenu', away)
    })
    window.addEventListener('keydown', key)
    window.addEventListener('resize', closeMenu)
    window.addEventListener('blur', closeMenu)
    return () => {
      clearTimeout(t)
      window.removeEventListener('mousedown', away); window.removeEventListener('contextmenu', away)
      window.removeEventListener('keydown', key); window.removeEventListener('resize', closeMenu); window.removeEventListener('blur', closeMenu)
    }
  }, [m, hot, actionable])

  return (
    <div ref={ref} className="menu" role="menu" style={pos ?? { left: -9999, top: -9999 }} onContextMenu={e => e.preventDefault()}>
      {m.items.map((it, i) => {
        if ('sep' in it) return <div key={i} className="menu-sep" />
        if ('header' in it) return <div key={i} className="menu-header">{it.header}</div>
        return (
          <button key={i} type="button" role="menuitem" disabled={it.disabled}
            className={'menu-item' + (it.danger ? ' danger' : '') + (hot === i ? ' hot' : '')}
            onMouseEnter={() => setHot(i)}
            onClick={() => { closeMenu(); it.onSelect() }}>
            <span className="menu-icon">{it.icon && <Icon name={it.icon} />}</span>
            <span className="menu-label">{it.label}</span>
            {it.hint && <span className="menu-hint">{it.hint}</span>}
          </button>
        )
      })}
    </div>
  )
}

function DialogView({ d }: { d: Dialog }) {
  const [value, setValue] = useState(d.value ?? '')
  const done = (v: unknown) => { set({ dialog: null }); d.resolve(v) }
  const ok = () => done(d.kind === 'prompt' ? (value.trim() || null) : true)
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); done(d.kind === 'prompt' ? null : false) } }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  return (
    <div className="scrim" onMouseDown={() => done(d.kind === 'prompt' ? null : false)}>
      <form className="dialog" role="dialog" aria-modal="true" onMouseDown={e => e.stopPropagation()}
        onSubmit={e => { e.preventDefault(); ok() }}>
        <h3>{d.title}</h3>
        {d.body && <div className="dialog-body">{d.body}</div>}
        {d.kind === 'prompt' && (
          <input className="text-input" autoFocus value={value} maxLength={d.maxLength} placeholder={d.placeholder}
            onFocus={e => e.target.select()} onChange={e => setValue(e.target.value)} />
        )}
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={() => done(d.kind === 'prompt' ? null : false)}>{tr('Cancelar', 'Cancel')}</button>
          <button type="submit" className={'btn ' + (d.danger ? 'danger-solid' : 'primary')} autoFocus={d.kind === 'confirm'}
            disabled={d.kind === 'prompt' && !value.trim()}>{d.confirm}</button>
        </div>
      </form>
    </div>
  )
}

export function OverlayHost() {
  const s = useStore()
  return createPortal(
    <>
      {s.menu && <Menu m={s.menu} />}
      {s.dialog && <DialogView key={s.dialog.title} d={s.dialog} />}
      <div className="toasts" aria-live="polite">
        {s.toasts.map(t => (
          <div key={t.id} className={'toast ' + t.kind} onClick={() => dismiss(t.id)}>
            <Icon name={t.kind === 'err' ? 'alert' : t.kind === 'ok' ? 'check' : 'info'} />
            <span>{t.text}</span>
          </div>
        ))}
      </div>
    </>,
    document.body,
  )
}
