import { useEffect, useRef, useState } from 'react'
import type { HxDevice } from '../lib/device'
import type { MP } from '../lib/msgpack'
import { GlobalEQ } from './GlobalEQ'
import { GLOBALS, GLOBAL_GROUPS, globalNumber, typedGlobal, type GlobalDef } from '../lib/globals'
import { HXTRA_GLOBALS } from '../lib/hxtra'
import { tr } from '../i18n'

type Row = { def: GlobalDef; value: MP; error?: string }

/** The unit's Global Settings: read one by one (0x18), each change written at once (0x19) and read back. */
export function GlobalSettings({ dev, hxtra, onClose }: { dev: HxDevice; hxtra?: boolean; onClose: () => void }) {
  const defs = hxtra ? [...GLOBALS, ...HXTRA_GLOBALS] : GLOBALS
  const groups: string[] = hxtra ? [...GLOBAL_GROUPS, 'HXtra'] : [...GLOBAL_GROUPS]
  const [rows, setRows] = useState<Map<number, Row>>(new Map())
  const [loading, setLoading] = useState(0)
  const [group, setGroup] = useState<string>(GLOBAL_GROUPS[0])
  const [busy, setBusy] = useState<number | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const alive = useRef(true)

  useEffect(() => {
    alive.current = true
    ;(async () => {
      const out = new Map<number, Row>()
      for (const [i, def] of defs.entries()) {
        if (!alive.current) return
        try { out.set(def.id, { def, value: await dev.getGlobal(def.id) }) } catch (e) { out.set(def.id, { def, value: null, error: (e as Error).message }) }
        setLoading(i + 1)
        await new Promise(r => setTimeout(r, 40))
      }
      if (alive.current) setRows(out)
    })()
    return () => { alive.current = false }
  }, [dev])  // eslint-disable-line react-hooks/exhaustive-deps

  const write = async (row: Row, v: number | boolean) => {
    const value = typedGlobal(row.value, v)
    setBusy(row.def.id); setErr(null)
    try {
      await dev.setGlobal(row.def.id, value)
      const back = await dev.getGlobal(row.def.id)
      setRows(m => new Map(m).set(row.def.id, { ...row, value: back }))
    } catch (e) {
      setErr(`${row.def.name}: ${(e as Error).message}`)
    } finally { setBusy(null) }
  }

  const done = rows.size > 0
  const list = defs.filter(d => d.group === group).map(d => rows.get(d.id)).filter((r): r is Row => !!r && !r.error && globalNumber(r.value) !== null)

  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal globals" onClick={e => e.stopPropagation()}>
        <div className="globals-head">
          <h3>Global Settings</h3>
          <button className="ghost small" onClick={onClose}>{tr('Fechar', 'Close')}</button>
        </div>
        <p className="muted small">{tr('Valem para a pedaleira toda, não para o preset. Cada mudança vai na hora e fica gravada na HX Stomp. Os nomes são os da tela da pedaleira; onde o app não sabe o que cada número quer dizer, mostra o número.', 'These apply to the whole unit, not to the preset. Each change is sent right away and saved on the HX Stomp. The names are the ones on the unit\'s screen; where the app doesn\'t know what a number means, it shows the number.')}</p>
        {!done ? (
          <p className="muted">{tr('Lendo da pedaleira…', 'Reading from the unit…')} {loading}/{defs.length}</p>
        ) : (
          <div className="globals-body">
            <nav className="picker-groups">
              {groups.map(g => (
                <button key={g} className={'ghost small' + (g === group ? ' on' : '')} onClick={() => setGroup(g)}>{g}</button>
              ))}
            </nav>
            {group === 'Global EQ' ? <GlobalEQ dev={dev} /> : (<div className="globals-page">
            {group === 'HXtra' && <p className="muted small hx-note">{tr('As configurações que o HXtra acrescenta, lidas da pedaleira. Só para ver: o firmware recusa gravá-las pelo USB (testado), então mude na própria HX Stomp, em Global Settings.', 'The settings HXtra adds, read from the unit. View only: the firmware refuses to write them over USB (tested), so change them on the HX Stomp itself, in Global Settings.')}</p>}
            <table className="globals-table">
              <tbody>
                {list.map(r => (
                  <tr key={r.def.id}>
                    <td title={`ID ${r.def.id}${r.def.note ? ` · ${r.def.note}` : ''}`}>{r.def.name}</td>
                    <td><Editor row={r} disabled={busy !== null || r.def.group === 'HXtra'} onChange={v => write(r, v)} /></td>
                    <td className="muted small">{busy === r.def.id ? tr('gravando…', 'saving…') : ''}</td>
                  </tr>
                ))}
                {!list.length && <tr><td className="muted">{tr('Nenhuma configuração desta página respondeu.', 'No setting on this page responded.')}</td></tr>}
              </tbody>
            </table>
            </div>)}
          </div>
        )}
        {err && <p className="err small">{err}</p>}
      </div>
    </div>
  )
}

function Editor({ row, disabled, onChange }: { row: Row; disabled: boolean; onChange: (v: number | boolean) => void }) {
  const v = globalNumber(row.value)
  const k = row.def.kind
  const [text, setText] = useState(String(v ?? ''))
  useEffect(() => { setText(typeof v === 'number' ? String(Math.round(v * 100) / 100) : String(v ?? '')) }, [v])
  if (v === null) return <span className="muted">?</span>

  if (typeof v === 'boolean') {
    // Without a known meaning, Off/On would read as "switched off": show the raw 0/1 instead.
    const off = k?.t === 'bool' ? k.off ?? 'Off' : '0', on = k?.t === 'bool' ? k.on ?? 'On' : '1'
    return (
      <select value={v ? '1' : '0'} disabled={disabled} onChange={e => onChange(e.target.value === '1')}>
        <option value="0">{off}</option><option value="1">{on}</option>
      </select>
    )
  }
  if (k?.t === 'enum') {
    return (
      <select value={v} disabled={disabled} onChange={e => onChange(Number(e.target.value))}>
        {k.options.map((o, i) => <option key={i} value={i}>{o}</option>)}
        {(v < 0 || v >= k.options.length) && <option value={v}>{v}</option>}
      </select>
    )
  }
  if (k?.t === 'midiChannel') {
    return (
      <select value={v} disabled={disabled} onChange={e => onChange(Number(e.target.value))}>
        {Array.from({ length: 16 }, (_, i) => <option key={i} value={i}>{i + 1}</option>)}
      </select>
    )
  }
  const range = k?.t === 'float' || k?.t === 'int' ? k : undefined
  const commit = () => {
    const n = Number(text.replace(',', '.'))
    if (!Number.isFinite(n) || n === v) { setText(String(v)); return }
    if (range?.min !== undefined && n < range.min) { setText(String(v)); return }
    if (range?.max !== undefined && n > range.max) { setText(String(v)); return }
    onChange(n)
  }
  return (
    <span className="globals-num">
      <input value={text} disabled={disabled} inputMode="decimal" onChange={e => setText(e.target.value)} onBlur={commit}
        onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }} />
      {k?.t === 'float' && k.unit && <span className="muted small">{k.unit}</span>}
    </span>
  )
}
