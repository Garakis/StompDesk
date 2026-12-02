import { useMemo, useRef, useState } from 'react'
import { Icon } from '../ui/Icon'
import type { Catalog, ModelDef } from '../lib/catalog'
import type { Favorite } from '../lib/favorites'
import { tr } from '../i18n'

const FAV = 'Favoritos'    // the favorites group's key; shown through tr()

/** Choose a model from the user's HX Edit catalog, by group or by name. */
export function ModelPicker({ catalog, title, current, only, onPick, onClose, favorites, onPickFavorite, onRenameFavorite, onDeleteFavorite, onExportFavorites, onImportFavorites }: {
  catalog: Catalog; title: string; current?: number
  /** Restrict to one group (picking a cab for an amp+cab block). */
  only?: string
  onPick: (m: ModelDef, withCab: boolean) => void; onClose: () => void
  /** Favorite blocks; the group shows only when this is given. */
  favorites?: Favorite[]
  onPickFavorite?: (f: Favorite) => void; onRenameFavorite?: (f: Favorite) => void; onDeleteFavorite?: (f: Favorite) => void
  onExportFavorites?: () => void; onImportFavorites?: (file: File) => void
}) {
  const importInput = useRef<HTMLInputElement>(null)
  const groups = useMemo(() => Object.values(catalog.categories).filter(g => !only || g.name === only).sort((a, b) => a.order - b.order), [catalog, only])
  const [group, setGroup] = useState<string>(() => only || (current !== undefined && catalog.models[current]?.group) || groups[0]?.name)
  const [withCab, setWithCab] = useState(true)
  const [q, setQ] = useState('')
  const showFav = !!favorites && group === FAV && !q
  const favList = useMemo(() => (favorites ?? []).filter(f => !q || f.name.toLowerCase().includes(q.trim().toLowerCase())), [favorites, q])
  const [stereo, setStereo] = useState(false)

  const list = useMemo(() => {
    const needle = q.trim().toLowerCase()
    const all = Object.values(catalog.models).filter(m => m.group && !/Filler/.test(m.symbol))
    // A model with Mono and Stereo variants shows once, in the variant asked for.
    const hasPair = (m: ModelDef) => /(Mono|Stereo)$/.test(m.symbol)
    return all
      .filter(m => !hasPair(m) || m.stereo === stereo)
      .filter(m => !only || m.group === only)
      .filter(m => (needle ? m.name.toLowerCase().includes(needle) || m.symbol.toLowerCase().includes(needle) : m.group === group))
      .sort((a, b) => a.name.localeCompare(b.name))
  }, [catalog, group, q, stereo, only])

  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal picker" onClick={e => e.stopPropagation()}>
        <div className="picker-head">
          <h3>{title}</h3>
          <input autoFocus placeholder={tr('Buscar modelo…', 'Search models…')} value={q} onChange={e => setQ(e.target.value)} />
          <label className="muted small"><input type="checkbox" checked={stereo} onChange={e => setStereo(e.target.checked)} /> {tr('estéreo', 'stereo')}</label>
          {!only && (group === 'Amp' || q) && (
            <label className="muted small" title={tr('Amp e cab num bloco só, com o cab que o HX Edit sugere para o amp', 'Amp and cab in a single block, with the cab HX Edit suggests for the amp')}>
              <input type="checkbox" checked={withCab} onChange={e => setWithCab(e.target.checked)} /> {tr('amp com cab', 'amp with cab')}
            </label>
          )}
        </div>
        <div className="picker-body">
          <nav className="picker-groups">
            {favorites && (
              <button className={'ghost small' + (!q && group === FAV ? ' on' : '')} style={{ borderLeft: '3px solid #ffd60a' }}
                onClick={() => { setGroup(FAV); setQ('') }}>{tr('Favoritos', 'Favorites')} ({favorites.length})</button>
            )}
            {groups.map(g => (
              <button key={g.name} className={'ghost small' + (!q && g.name === group ? ' on' : '')}
                style={{ borderLeft: `3px solid ${g.color ?? 'var(--line)'}` }}
                onClick={() => { setGroup(g.name); setQ('') }}>{g.name}</button>
            ))}
          </nav>
          {showFav ? (
            <div className="picker-list fav-list">
              <ul>
                {favorites!.map(f => (
                  <li key={f.id} className="fav-row">
                    <button onClick={() => onPickFavorite?.(f)} title={`${catalog.models[f.model]?.name ?? tr('modelo ', 'model ') + f.model}${f.cab !== undefined ? ' + ' + (catalog.models[f.cab]?.name ?? 'cab ' + f.cab) : ''}`}>
                      <span>{f.name}</span>
                      <span className="muted small">{catalog.models[f.model]?.name ?? `id ${f.model}`}{f.cab !== undefined ? ' + cab' : ''}{f.enabled ? '' : ` · ${tr('desligado', 'off')}`}</span>
                    </button>
                    <button className="icon-btn" title={tr('Renomear', 'Rename')} onClick={() => onRenameFavorite?.(f)}><Icon name="pencil" /></button>
                    <button className="icon-btn" title={tr('Tirar dos favoritos', 'Remove from favorites')} onClick={() => onDeleteFavorite?.(f)}><Icon name="trash" /></button>
                  </li>
                ))}
                {!favorites!.length && <li className="muted">{tr('Nenhum favorito ainda. No menu de um bloco, use "Salvar nos favoritos".', 'No favorites yet. From a block\'s menu, use "Save to favorites".')}</li>}
              </ul>
              <div className="fav-actions">
                <button className="ghost small" disabled={!favorites!.length} onClick={onExportFavorites}>{tr('Exportar arquivo', 'Export file')}</button>
                <button className="ghost small" onClick={() => importInput.current?.click()}>{tr('Importar arquivo…', 'Import file…')}</button>
                <input ref={importInput} type="file" accept=".json,application/json" hidden
                  onChange={e => { const f = e.target.files?.[0]; if (f) onImportFavorites?.(f); e.target.value = '' }} />
              </div>
            </div>
          ) : (
          <ul className="picker-list">
            {q && favList.map(f => (
              <li key={'fav' + f.id}>
                <button onClick={() => onPickFavorite?.(f)}><span className="with-icon"><Icon name="star" size={13} />{f.name}</span><span className="muted small">{tr('favorito', 'favorite')}</span></button>
              </li>
            ))}
            {list.map(m => (
              <li key={m.num}>
                <button className={m.num === current ? 'on' : ''} onClick={() => onPick(m, withCab)} title={`${m.symbol} · id ${m.num}`}>
                  <span>{m.name}</span>
                  <span className="muted small">{q ? m.group : ''} {m.params.length} knobs</span>
                </button>
              </li>
            ))}
            {!list.length && !(q && favList.length) && <li className="muted">{tr('Nenhum modelo.', 'No models.')}</li>}
          </ul>
          )}
        </div>
        <p className="muted small">{tr('A pedaleira preenche os valores padrão do modelo. Fica no edit buffer até você salvar.', 'The unit fills in the model\'s default values. It stays in the edit buffer until you save.')}</p>
      </div>
    </div>
  )
}
