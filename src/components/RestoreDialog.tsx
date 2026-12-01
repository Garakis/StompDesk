import { useState } from 'react'
import type { Backup } from '../lib/backup'
import type { PresetName } from '../lib/device'

/** Pick which presets of a backup go back into their slots. Nothing is written until "Restaurar". */
export function RestoreDialog({ backup, current, device, setlist, label, onRestore, onCancel }: {
  backup: Backup; current: PresetName[]; device: string; setlist: number; label: (i: number) => string
  onRestore: (indexes: number[], safety: boolean) => void; onCancel: () => void
}) {
  const nameNow = new Map(current.map(p => [p.index, p.name]))
  // presets that differ from what the slot holds by name come first in attention, but all start ticked
  const [picked, setPicked] = useState<Set<number>>(() => new Set(backup.presets.map(p => p.index)))
  const [safety, setSafety] = useState(true)
  const [onlyChanged, setOnlyChanged] = useState(false)
  const shown = backup.presets.filter(p => !onlyChanged || nameNow.get(p.index) !== p.name)
  const toggle = (i: number) => setPicked(s => { const n = new Set(s); if (n.has(i)) n.delete(i); else n.add(i); return n })
  const otherDevice = backup.device !== device
  const otherSetlist = backup.setlist !== setlist

  return (
    <div className="modal-bg" onClick={onCancel}>
      <div className="modal restore" onClick={e => e.stopPropagation()}>
        <h3>Restaurar backup</h3>
        <p className="muted small">
          {backup.device}, setlist {backup.setlist + 1}, feito em {new Date(backup.created).toLocaleString('pt-BR')}: {backup.presets.length} presets.
        </p>
        {(otherDevice || otherSetlist) && (
          <p className="err small">
            Atenção: este backup é {otherDevice ? `de outra pedaleira (${backup.device})` : ''}{otherDevice && otherSetlist ? ' e ' : ''}
            {otherSetlist ? `do setlist ${backup.setlist + 1}` : ''}. Ele volta para os mesmos slots de onde saiu.
          </p>
        )}
        <div className="restore-tools">
          <button className="ghost small" onClick={() => setPicked(new Set(shown.map(p => p.index)))}>Marcar todos</button>
          <button className="ghost small" onClick={() => setPicked(new Set())}>Desmarcar todos</button>
          <label className="muted small"><input type="checkbox" checked={onlyChanged} onChange={e => setOnlyChanged(e.target.checked)} /> só os de nome diferente</label>
        </div>
        <ul className="restore-list">
          {shown.map(p => {
            const now = nameNow.get(p.index)
            const diff = now !== p.name
            return (
              <li key={p.index}>
                <label>
                  <input type="checkbox" checked={picked.has(p.index)} onChange={() => toggle(p.index)} />
                  <span className="num">{label(p.index)}</span>
                  <span className="pname">{p.name || '(vazio)'}</span>
                  {diff && <span className="muted small">agora: {now || '(vazio)'}</span>}
                </label>
              </li>
            )
          })}
        </ul>
        <label className="small"><input type="checkbox" checked={safety} onChange={e => setSafety(e.target.checked)} /> Baixar antes um backup do estado atual (recomendado)</label>
        <p className="small">
          Grava <b>{picked.size}</b> preset{picked.size === 1 ? '' : 's'} na memória da pedaleira, por cima do que estiver nesses slots.
          Cada slot é lido de volta e conferido byte a byte. O preset ativo e as edições não salvas dele não mudam.
        </p>
        <div className="modal-actions">
          <button className="ghost" onClick={onCancel}>Cancelar</button>
          <button className="primary" disabled={!picked.size} onClick={() => onRestore([...picked], safety)}>
            Restaurar {picked.size}
          </button>
        </div>
      </div>
    </div>
  )
}
