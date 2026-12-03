import { useState } from 'react'
import type { Backup } from '../lib/backup'
import type { PresetName } from '../lib/device'
import { tr, locale } from '../i18n'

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
        <h3>{backup.source ? tr('Importar setlist', 'Import setlist') : tr('Restaurar backup', 'Restore backup')}</h3>
        {backup.source ? (
          <p className="muted small">
            {tr(`${backup.source}: ${backup.presets.length} presets. Cada um vai para o slot da mesma posição.`, `${backup.source}: ${backup.presets.length} presets. Each one goes into the slot at the same position.`)}
          </p>
        ) : <p className="muted small">
          {tr(`${backup.device}, setlist ${backup.setlist + 1}, feito em ${new Date(backup.created).toLocaleString(locale())}: ${backup.presets.length} presets.`,
            `${backup.device}, setlist ${backup.setlist + 1}, made on ${new Date(backup.created).toLocaleString(locale())}: ${backup.presets.length} presets.`)}
        </p>}
        {backup.failed.length > 0 && (
          <details className="small">
            <summary className="err">{tr(`${backup.failed.length} não podem ser importados e ficam de fora`, `${backup.failed.length} cannot be imported and are left out`)}</summary>
            <ul>{backup.failed.map(f => <li key={f.index}><span className="num">{label(f.index)}</span> {f.error}</li>)}</ul>
          </details>
        )}
        {!backup.source && (otherDevice || otherSetlist) && (
          <p className="err small">
            {tr(`Atenção: este backup é ${otherDevice ? `de outra pedaleira (${backup.device})` : ''}${otherDevice && otherSetlist ? ' e ' : ''} ${otherSetlist ? `do setlist ${backup.setlist + 1}` : ''}. Ele volta para os mesmos slots de onde saiu.`,
              `Warning: this backup is ${otherDevice ? `from another unit (${backup.device})` : ''}${otherDevice && otherSetlist ? ' and ' : ''} ${otherSetlist ? `from setlist ${backup.setlist + 1}` : ''}. It goes back into the same slots it came from.`)}
          </p>
        )}
        <div className="restore-tools">
          <button className="ghost small" onClick={() => setPicked(new Set(shown.map(p => p.index)))}>{tr('Marcar todos', 'Select all')}</button>
          <button className="ghost small" onClick={() => setPicked(new Set())}>{tr('Desmarcar todos', 'Select none')}</button>
          <label className="muted small"><input type="checkbox" checked={onlyChanged} onChange={e => setOnlyChanged(e.target.checked)} /> {tr('só os de nome diferente', 'only those with a different name')}</label>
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
                  <span className="pname">{p.name || tr('(vazio)', '(empty)')}</span>
                  {diff && <span className="muted small">{tr('agora:', 'now:')} {now || tr('(vazio)', '(empty)')}</span>}
                </label>
              </li>
            )
          })}
        </ul>
        <label className="small"><input type="checkbox" checked={safety} onChange={e => setSafety(e.target.checked)} /> {tr('Guardar antes um backup do estado atual em Backups recentes (recomendado)', 'Keep a backup of the current state in Recent backups first (recommended)')}</label>
        <p className="small">
          {tr('Grava', 'Writes')} <b>{picked.size}</b> preset{picked.size === 1 ? '' : 's'} {tr('na memória da pedaleira, por cima do que estiver nesses slots.', 'to the unit\'s memory, over whatever is in those slots.')}
          {' '}{tr('Cada slot é lido de volta e conferido byte a byte. O preset ativo e as edições não salvas dele não mudam.', 'Each slot is read back and checked byte by byte. The active preset and its unsaved edits don\'t change.')}
        </p>
        <div className="modal-actions">
          <button className="ghost" onClick={onCancel}>{tr('Cancelar', 'Cancel')}</button>
          <button className="primary" disabled={!picked.size} onClick={() => onRestore([...picked], safety)}>
            {backup.source ? tr('Importar', 'Import') : tr('Restaurar', 'Restore')} {picked.size}
          </button>
        </div>
      </div>
    </div>
  )
}
