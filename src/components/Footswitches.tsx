import { useEffect, useState } from 'react'
import { Icon } from '../ui/Icon'
import { FS_COLORS, type Footswitch } from '../lib/device'
import { tr } from '../i18n'

// Approximate swatches for the LED colours (index 0 = automatic, follows the block).
const SWATCH = ['transparent', '#f2f2f2', '#ff3b30', '#ff7a1a', '#ffb05c', '#ffd60a', '#34c759', '#2ed6c8', '#2f7bff', '#9b5cff', '#ff5ca8', '#333']

/** The preset's footswitches: name, LED colour, latching or momentary, and what each one switches. */
export function Footswitches({ list, busy, blockName, onName, onColor, onMomentary, onUnassign }: {
  list: Footswitch[]; busy: boolean; blockName: (index: number) => string
  onName: (fs: number, name: string | null) => void
  onColor: (fs: number, color: number) => void
  onMomentary: (fs: number, on: boolean) => void
  onUnassign: (fs: number, block: number) => void
}) {
  return (
    <div className="footswitches-panel">
      <h2>Footswitches</h2>
      <div className="fs-grid">
        {list.map(f => <FsCard key={f.index} f={f} busy={busy} blockName={blockName}
          onName={onName} onColor={onColor} onMomentary={onMomentary} onUnassign={onUnassign} />)}
      </div>
      <p className="muted small">{tr('FS4 e FS5 são os footswitches externos da HX Stomp. Parâmetros controlados por um footswitch aparecem aqui só para leitura.', 'FS4 and FS5 are the HX Stomp\'s external footswitches. Parameters controlled by a footswitch appear here read-only.')}</p>
    </div>
  )
}

function FsCard({ f, busy, blockName, onName, onColor, onMomentary, onUnassign }: {
  f: Footswitch; busy: boolean; blockName: (index: number) => string
  onName: (fs: number, name: string | null) => void
  onColor: (fs: number, color: number) => void
  onMomentary: (fs: number, on: boolean) => void
  onUnassign: (fs: number, block: number) => void
}) {
  const [name, setName] = useState(f.name ?? '')
  useEffect(() => { setName(f.name ?? '') }, [f.name])
  const commit = () => { const n = name.trim(); if (n !== (f.name ?? '')) onName(f.index, n || null) }
  return (
    <div className="fs-card">
      <div className="fs-card-head">
        <span className="fs-led" style={{ background: SWATCH[f.color] ?? 'transparent', borderStyle: f.color ? 'solid' : 'dashed' }} />
        <b>FS{f.index + 1}</b>
        <input className="fs-name" placeholder={tr('nome automático', 'automatic name')} maxLength={16} value={name} disabled={busy}
          onChange={e => setName(e.target.value)} onBlur={commit}
          onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }} />
      </div>
      <div className="fs-card-row">
        <select value={f.color} disabled={busy} onChange={e => onColor(f.index, Number(e.target.value))} title={tr('Cor do LED', 'LED color')}>
          {FS_COLORS.map((c, i) => <option key={i} value={i}>{c}</option>)}
        </select>
        <button className={f.momentary ? 'toggle on small' : 'toggle small'} disabled={busy}
          onClick={() => onMomentary(f.index, !f.momentary)} title={tr('Latching: cada toque alterna. Momentâneo: só enquanto pisa.', 'Latching: each press toggles. Momentary: only while held down.')}>
          {f.momentary ? tr('Momentâneo', 'Momentary') : 'Latching'}
        </button>
      </div>
      <ul className="fs-assign">
        {f.assignments.length === 0 && <li className="muted small">{tr('Nada atribuído', 'Nothing assigned')}</li>}
        {f.assignments.map((a, k) => (
          <li key={k}>
            {a.kind === 'bypass'
              ? <><span>{tr('Liga/desliga', 'Bypass')} <b>{blockName(a.block)}</b></span>
                  <button className="ghost small" disabled={busy} title={tr('Tirar deste footswitch', 'Remove from this footswitch')} onClick={() => onUnassign(f.index, a.block)}><Icon name="x" size={13} /></button></>
              : <span className="muted">{tr('Parâmetro', 'Parameter')} <b>{a.label}</b> {tr('de', 'of')} {blockName(a.block)}</span>}
          </li>
        ))}
      </ul>
    </div>
  )
}
