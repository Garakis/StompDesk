import { useEffect, useState } from 'react'
import { downloadBackup, type Backup } from '../lib/backup'
import { clearRecent, listRecent, RECENT_MAX, removeRecent, type RecentBackup } from '../lib/recentBackups'
import { tr, locale } from '../i18n'

/** The copies kept before presets were overwritten or cleared: restore, download or delete each. */
export function RecentBackups({ label, onRestore, onClose }: {
  label: (i: number) => string; onRestore: (b: Backup) => void; onClose: () => void
}) {
  const [items, setItems] = useState<RecentBackup[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const load = () => listRecent().then(setItems, e => { setErr((e as Error).message); setItems([]) })
  useEffect(() => { load() }, [])
  const remove = (id: number) => removeRecent(id).then(load)
  const clear = () => clearRecent().then(load)

  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal restore" onClick={e => e.stopPropagation()}>
        <h3>{tr('Backups recentes', 'Recent backups')}</h3>
        <p className="muted small">
          {tr(`Antes de colar, trocar, apagar, importar ou restaurar presets na memória, o app guarda aqui uma cópia do que vai ser substituído. Ficam neste navegador as ${RECENT_MAX} mais recentes.`,
            `Before pasting, swapping, deleting, importing or restoring presets in memory, the app keeps a copy here of what gets replaced. The ${RECENT_MAX} most recent stay in this browser.`)}
        </p>
        {err && <p className="err small">{err}</p>}
        {items && !items.length && <p className="muted small">{tr('Nenhum backup guardado ainda.', 'No backups kept yet.')}</p>}
        {!!items?.length && (
          <ul className="restore-list recent-list">
            {items.map(r => (
              <li key={r.id}>
                <div className="recent-info">
                  <span>{r.reason}</span>
                  <span className="muted small">
                    {new Date(r.backup.created).toLocaleString(locale())} · {r.backup.presets.map(p => `${label(p.index)} ${p.name || tr('(vazio)', '(empty)')}`).slice(0, 3).join(', ')}
                    {r.backup.presets.length > 3 ? tr(` e mais ${r.backup.presets.length - 3}`, ` and ${r.backup.presets.length - 3} more`) : ''}
                  </span>
                </div>
                <div className="recent-actions">
                  <button className="btn small" onClick={() => onRestore(r.backup)}>{tr('Restaurar…', 'Restore…')}</button>
                  <button className="ghost small" onClick={() => downloadBackup(r.backup)}>{tr('Baixar', 'Download')}</button>
                  <button className="ghost small" onClick={() => remove(r.id)}>{tr('Apagar', 'Delete')}</button>
                </div>
              </li>
            ))}
          </ul>
        )}
        <div className="modal-actions">
          {!!items?.length && <button className="ghost" onClick={clear}>{tr('Apagar todos', 'Delete all')}</button>}
          <button className="primary" onClick={onClose}>{tr('Fechar', 'Close')}</button>
        </div>
      </div>
    </div>
  )
}
