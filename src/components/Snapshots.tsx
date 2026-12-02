import { useEffect, useState } from 'react'
import { FS_COLORS } from '../lib/device'
import type { ModelDef } from '../lib/catalog'
import { formatValue } from '../lib/catalog'
import { F32, F64, type MP } from '../lib/msgpack'
import { readBlocks, readControllers, readSnapshots, SRC_SNAPSHOTS, type Preset } from '../lib/preset'
import { tr } from '../i18n'

const SWATCH = ['transparent', '#f2f2f2', '#ff3b30', '#ff7a1a', '#ffb05c', '#ffd60a', '#34c759', '#2ed6c8', '#2f7bff', '#9b5cff', '#ff5ca8', '#333']

const numOf = (v: MP) => (v instanceof F32 || v instanceof F64 ? v.value : typeof v === 'number' ? v : typeof v === 'boolean' ? (v ? 1 : 0) : NaN)

/**
 * The preset's snapshots side by side: name and LED (edited live, 0x59 / 0x62), tempo, which blocks
 * are on, and the value of every parameter under the Snapshots controller. Values change the usual
 * way: recall a snapshot and turn the knob; the unit keeps it in that snapshot.
 */
export function Snapshots({ preset, current, busy, model, label, onRecall, onRename, onLed, onCopy, onPaste }: {
  preset: Preset; current: number; busy: boolean
  model: (id?: number) => ModelDef | undefined; label: (id?: number) => string
  onRecall: (i: number) => void; onRename: (i: number, name: string) => void; onLed: (i: number, color: number) => void
  onCopy: () => void; onPaste: () => void
}) {
  const snaps = readSnapshots(preset)
  const blocks = readBlocks(preset).filter(b => !b.empty)
  const ctl = readControllers(preset).filter(c => c.source === SRC_SNAPSHOTS)
  const [names, setNames] = useState(snaps.map(s => s.name))
  const key = snaps.map(s => s.name).join('\0')
  useEffect(() => { setNames(snaps.map(s => s.name)) }, [key])   // eslint-disable-line react-hooks/exhaustive-deps
  const [copied, setCopied] = useState(false)
  if (!snaps.length) return null

  const differs = (vals: unknown[]) => vals.some(v => v !== vals[0])
  return (
    <div className="snapshots-panel">
      <div className="snap-head">
        <h2>Snapshots</h2>
        <div className="spacer" />
        <button className="ghost small" disabled={busy} onClick={() => { onCopy(); setCopied(true) }}
          title={tr('Copia o snapshot atual (como no menu Snapshots do HX Edit)', 'Copies the current snapshot (as in HX Edit\'s Snapshots menu)')}>{tr(`Copiar o ${current + 1}`, `Copy ${current + 1}`)}</button>
        <button className="ghost small" disabled={busy || !copied} onClick={onPaste}
          title={tr('Cola o snapshot copiado por cima do atual', 'Pastes the copied snapshot over the current one')}>{tr(`Colar no ${current + 1}`, `Paste to ${current + 1}`)}</button>
      </div>
      <table className="snap-table">
        <thead>
          <tr>
            <th />
            {snaps.map(s => (
              <th key={s.index} className={s.index === current ? 'on' : ''}>
                <button className="ghost small" disabled={busy} onClick={() => onRecall(s.index)}>{s.index + 1}</button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr>
            <td className="muted small">{tr('Nome', 'Name')}</td>
            {snaps.map((s, i) => (
              <td key={i}>
                <input className="snap-name" maxLength={16} value={names[i] ?? ''} disabled={busy}
                  onChange={e => setNames(n => n.map((x, k) => (k === i ? e.target.value : x)))}
                  onBlur={() => { const n = (names[i] ?? '').trim(); if (n && n !== s.name) onRename(i, n); else setNames(x => x.map((y, k) => (k === i ? s.name : y))) }}
                  onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }} />
              </td>
            ))}
          </tr>
          <tr>
            <td className="muted small">LED</td>
            {snaps.map((s, i) => (
              <td key={i}>
                <span className="fs-led" style={{ background: SWATCH[s.led] ?? 'transparent' }} />
                <select value={s.led} disabled={busy} onChange={e => onLed(i, Number(e.target.value))}>
                  {FS_COLORS.map((c, k) => <option key={k} value={k}>{c}</option>)}
                </select>
              </td>
            ))}
          </tr>
          <tr>
            <td className="muted small">Tempo</td>
            {snaps.map((s, i) => <td key={i} className="small">{s.tempo !== null ? `${s.tempo.toFixed(1)} BPM` : '-'}</td>)}
          </tr>
          {blocks.map(b => {
            const vals = snaps.map(s => s.enabled[b.index] ?? null)
            return (
              <tr key={'b' + b.index} className={differs(vals) ? 'changes' : ''}>
                <td className="small">{label(b.modelId)}</td>
                {vals.map((v, i) => <td key={i} className="small">{v === null ? '-' : <span className={'onoff' + (v ? ' on' : '')}>{v ? tr('Ligado', 'On') : tr('Desligado', 'Off')}</span>}</td>)}
              </tr>
            )
          })}
          {ctl.map(c => {
            const blk = blocks.find(b => b.index === c.block)
            const def = (c.sub ? model(blk?.cabId) : model(blk?.modelId))?.params[c.param]
            const vals = snaps.map(s => s.values.get(c.slot))
            return (
              <tr key={'c' + c.slot} className="changes">
                <td className="small">{label(c.sub ? blk?.cabId : blk?.modelId)}: {def?.name ?? tr(`parâmetro ${c.param + 1}`, `parameter ${c.param + 1}`)}</td>
                {vals.map((v, i) => <td key={i} className="small">{v === undefined || v === null ? '-' : Number.isNaN(numOf(v)) ? String(v) : formatValue(def, numOf(v))}</td>)}
              </tr>
            )
          })}
        </tbody>
      </table>
      <p className="muted small">
        {tr('Em destaque, o que muda de um snapshot para outro. Para mudar um valor, escolha o snapshot e mexa no knob: a pedaleira guarda '
          + 'nele. Para um knob mudar por snapshot, ponha-o no controlador "Snapshots" (botão ao lado do knob).',
        'Highlighted: what changes from one snapshot to another. To change a value, choose the snapshot and turn the knob: the unit stores it '
          + 'in that snapshot. To make a knob change per snapshot, assign it to the "Snapshots" controller (the button next to the knob).')}
      </p>
    </div>
  )
}
