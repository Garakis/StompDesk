import { useEffect, useMemo, useRef, useState } from 'react'
import type { IrInfo, PresetName } from '../lib/device'
import { Icon } from '../ui/Icon'
import type { Capture } from '../lib/hxtra'
import { contextMenu, MenuButton, type MenuItem } from '../ui/overlay'
import { tr } from '../i18n'

export interface PresetActions {
  select: (i: number) => void
  rename: (i: number, name: string) => void
  copy: (i: number) => void
  paste: (i: number) => void
  swapStart: (i: number) => void
  swapWith: (i: number) => void
  swapCancel: () => void
  exportHlx: (i: number) => void
  importHlx: (i: number) => void
  clear: (i: number) => void
}
export interface IrActions { upload: () => void; refresh: () => void; rename: (ir: IrInfo) => void; remove: (ir: IrInfo) => void }

const EMPTY = 'New Preset'

/** The sidebar: the setlist's presets and the unit's IRs, each row with its own menu (or right click). */
export function Library({ list, current, label, busy, clip, swapFrom, canHlx, manage, actions, irs, ir, captures = {} }: {
  list: PresetName[]; current?: number; label: (i: number) => string; busy: boolean
  clip: string | null; swapFrom: number | null; canHlx: boolean; manage: boolean
  actions: PresetActions; irs: IrInfo[] | null; ir: IrActions; captures?: Record<number, Capture | null>
}) {
  const [tab, setTab] = useState<'presets' | 'irs'>('presets')
  const [filter, setFilter] = useState('')
  const [editing, setEditing] = useState<number | null>(null)
  const activeRef = useRef<HTMLLIElement>(null)

  useEffect(() => { activeRef.current?.scrollIntoView({ block: 'center' }) }, [current, tab, list.length])
  useEffect(() => {
    if (swapFrom === null) return
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') actions.swapCancel() }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [swapFrom, actions])

  const shown = useMemo(() => {
    const q = filter.trim().toLowerCase()
    return q ? list.filter(p => p.name.toLowerCase().includes(q) || label(p.index).toLowerCase().includes(q)) : list
  }, [list, filter, label])

  const presetMenu = (p: PresetName): MenuItem[] => {
    const empty = p.name === EMPTY
    return [
      { label: tr('Carregar', 'Load'), icon: 'play', onSelect: () => actions.select(p.index), disabled: p.index === current },
      { label: tr('Renomear', 'Rename'), icon: 'pencil', hint: tr('duplo clique', 'double-click'), onSelect: () => setEditing(p.index) },
      { sep: true },
      { label: tr('Copiar', 'Copy'), icon: 'copy', onSelect: () => actions.copy(p.index), disabled: empty },
      { label: clip ? tr(`Colar "${clip}"`, `Paste "${clip}"`) : tr('Colar', 'Paste'), icon: 'paste', onSelect: () => actions.paste(p.index), disabled: !clip },
      { label: tr('Trocar de lugar com…', 'Swap places with…'), icon: 'swap', onSelect: () => actions.swapStart(p.index) },
      { sep: true },
      { label: tr('Exportar .hlx', 'Export .hlx'), icon: 'download', onSelect: () => actions.exportHlx(p.index), disabled: empty || !canHlx },
      { label: tr('Importar .hlx aqui…', 'Import .hlx here…'), icon: 'upload', onSelect: () => actions.importHlx(p.index), disabled: !canHlx },
      { sep: true },
      { label: tr('Apagar', 'Delete'), icon: 'trash', danger: true, onSelect: () => actions.clear(p.index), disabled: empty },
    ]
  }
  const irMenu = (x: IrInfo): MenuItem[] => [
    { label: tr('Renomear', 'Rename'), icon: 'pencil', onSelect: () => ir.rename(x) },
    { sep: true },
    { label: tr('Apagar da pedaleira', 'Delete from the unit'), icon: 'trash', danger: true, onSelect: () => ir.remove(x) },
  ]

  return (
    <aside className="library">
      <div className="lib-tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'presets'} className={tab === 'presets' ? 'on' : ''} onClick={() => setTab('presets')}>Presets</button>
        <button role="tab" aria-selected={tab === 'irs'} className={tab === 'irs' ? 'on' : ''} onClick={() => setTab('irs')}>
          IRs{irs ? <span className="count">{irs.length}</span> : null}
        </button>
      </div>

      {tab === 'presets' && <>
        <label className="lib-search">
          <Icon name="search" />
          <input placeholder={tr('Buscar preset', 'Search presets')} value={filter} onChange={e => setFilter(e.target.value)}
            onKeyDown={e => { if (e.key === 'Escape') setFilter('') }} />
        </label>
        {swapFrom !== null && (
          <div className="lib-mode">
            <Icon name="swap" />
            <span>{tr('Escolha o preset que troca de lugar com', 'Choose the preset to swap places with')} <b>{label(swapFrom)}</b></span>
            <button className="link" onClick={actions.swapCancel}>{tr('Cancelar', 'Cancel')}</button>
          </div>
        )}
        {swapFrom === null && clip && (
          <div className="lib-mode subtle">
            <Icon name="copy" />
            <span>{tr('Copiado:', 'Copied:')} <b>{clip}</b>. {tr('Cole pelo menu de um preset.', 'Paste it from a preset\'s menu.')}</span>
          </div>
        )}
        <ol className="preset-list">
          {shown.map(p => {
            const active = p.index === current
            const empty = p.name === EMPTY
            return (
              <li key={p.index} ref={active ? activeRef : undefined}
                className={'preset-item' + (active ? ' active' : '') + (empty ? ' empty' : '') + (p.index % 3 === 0 && !filter ? ' bank' : '')
                  + (swapFrom === p.index ? ' swap-src' : '') + (swapFrom !== null && swapFrom !== p.index ? ' swap-target' : '')}
                onContextMenu={manage ? e => contextMenu(e, presetMenu(p), `p${p.index}`) : undefined}>
                {editing === p.index ? (
                  <RenameField value={p.name} label={label(p.index)}
                    onDone={name => { setEditing(null); if (name !== null && name !== p.name) actions.rename(p.index, name) }} />
                ) : (
                  <button className="preset-main" disabled={busy && !active}
                    onClick={() => (swapFrom !== null ? (swapFrom !== p.index && actions.swapWith(p.index)) : actions.select(p.index))}
                    onDoubleClick={() => manage && swapFrom === null && setEditing(p.index)}>
                    <span className="slot-no">{label(p.index)}</span>
                    <span className="preset-name">{empty ? tr('Vazio', 'Empty') : p.name}</span>
                  </button>
                )}
                {manage && editing !== p.index && swapFrom === null && (
                  <MenuButton owner={`p${p.index}`} title={tr(`Opções de ${label(p.index)}`, `Options for ${label(p.index)}`)} className="row-menu" items={() => presetMenu(p)} />
                )}
              </li>
            )
          })}
          {!shown.length && <li className="lib-empty">{tr(`Nenhum preset com "${filter}".`, `No presets matching "${filter}".`)}</li>}
        </ol>
      </>}

      {tab === 'irs' && <>
        <div className="lib-toolbar">
          <button className="btn small" disabled={busy} onClick={ir.upload} title={tr('Um IR (.wav) ou uma captura NAM A2 Lite (.nam), que o app converte como o HXtra', 'An IR (.wav) or a NAM A2 Lite capture (.nam), which the app converts the way HXtra does')}><Icon name="upload" />{tr('Enviar .wav ou .nam', 'Upload .wav or .nam')}</button>
          <button className="icon-btn" title={tr('Ler a lista de novo', 'Read the list again')} onClick={ir.refresh}><Icon name="refresh" /></button>
        </div>
        <ol className="preset-list">
          {irs === null && <li className="lib-empty">{tr('Lendo…', 'Reading…')}</li>}
          {irs?.length === 0 && <li className="lib-empty">{tr('Nenhum IR na pedaleira.', 'No IRs on the unit.')}</li>}
          {irs?.map(x => (
            <li key={x.slot} className="preset-item" title={x.md5 ? `MD5 ${x.md5}` : undefined}
              onContextMenu={e => contextMenu(e, irMenu(x), `ir${x.slot}`)}>
              <div className="preset-main static">
                <span className="slot-no">{String(x.slot + 1).padStart(3, '0')}</span>
                <span className="preset-name">{x.name || tr('Sem nome', 'Untitled')}</span>
                {captures[x.slot] && (
                  <span className="ir-badge" title={[captures[x.slot]!.inputDbu !== undefined && tr(`Calibrada a ${captures[x.slot]!.inputDbu!.toFixed(1)} dBu`, `Calibrated at ${captures[x.slot]!.inputDbu!.toFixed(1)} dBu`),
                    captures[x.slot]!.loudness !== undefined && `loudness ${captures[x.slot]!.loudness!.toFixed(1)} dB`].filter(Boolean).join(', ') || tr('Captura NAM sem calibração', 'NAM capture without calibration')}>
                    NAM{captures[x.slot]!.inputDbu !== undefined ? ` ${captures[x.slot]!.inputDbu!.toFixed(0)} dBu` : ''}
                  </span>
                )}
              </div>
              <MenuButton owner={`ir${x.slot}`} className="row-menu" items={() => irMenu(x)} />
            </li>
          ))}
        </ol>
      </>}
    </aside>
  )
}

function RenameField({ value, label, onDone }: { value: string; label: string; onDone: (v: string | null) => void }) {
  const [v, setV] = useState(value === EMPTY ? '' : value)
  const done = useRef(false)
  const finish = (x: string | null) => { if (done.current) return; done.current = true; onDone(x) }
  return (
    <div className="preset-main editing">
      <span className="slot-no">{label}</span>
      <input autoFocus maxLength={16} value={v} onFocus={e => e.target.select()} onChange={e => setV(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter') finish(v.trim() || null); if (e.key === 'Escape') finish(null) }}
        onBlur={() => finish(v.trim() || null)} />
    </div>
  )
}
