import { useEffect, useMemo, useState } from 'react'
import { ask } from '../ui/overlay'
import type { HxDevice } from '../lib/device'
import { F32 } from '../lib/msgpack'
import { EQ_ENABLED_ID, EQ_FIRST_ID, EQ_PARAMS, eqResponse, formatEq, type GlobalEq } from '../lib/eq'
import { tr } from '../i18n'

const W = 560, H = 170, DB = 15
const FMIN = 20, FMAX = 20000
const xOf = (f: number) => (Math.log10(f / FMIN) / Math.log10(FMAX / FMIN)) * W
const yOf = (db: number) => H / 2 - (Math.max(-DB, Math.min(DB, db)) / DB) * (H / 2 - 6)

/** The Global EQ: its curve, on/off, and each value written at once (0x19) and read back from the unit. */
export function GlobalEQ({ dev }: { dev: HxDevice }) {
  const [eq, setEq] = useState<GlobalEq | null>(null)
  const [draft, setDraft] = useState<number[] | null>(null)     // what the sliders show while dragging
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => { dev.getGlobalEQ().then(setEq, e => setErr((e as Error).message)) }, [dev])

  const vals = draft ?? eq?.values ?? []
  const path = useMemo(() => {
    if (vals.length !== 11) return ''
    const pts: string[] = []
    for (let i = 0; i <= 200; i++) {
      const f = FMIN * (FMAX / FMIN) ** (i / 200)
      pts.push(`${i ? 'L' : 'M'}${xOf(f).toFixed(1)},${yOf(eqResponse(vals, f)).toFixed(1)}`)
    }
    return pts.join(' ')
  }, [vals])

  const run = async (fn: () => Promise<GlobalEq | void>) => {
    setBusy(true); setErr(null)
    try {
      const r = await fn()
      setEq(r ?? await dev.getGlobalEQ())
    } catch (e) { setErr((e as Error).message); setEq(await dev.getGlobalEQ().catch(() => eq)) }
    finally { setBusy(false); setDraft(null) }
  }
  const commit = (i: number, v: number) => {
    const p = EQ_PARAMS[i]
    const x = Math.min(p.max, Math.max(p.min, v))
    if (eq && Math.abs(eq.values[i] - x) < 1e-4) { setDraft(null); return }
    run(async () => { await dev.setGlobal(EQ_FIRST_ID + i, new F32(x)) })
  }

  if (!eq) return <p className="muted">{err ?? tr('Lendo o Global EQ…', 'Reading the Global EQ…')}</p>

  return (
    <div className="geq">
      <div className="geq-head">
        <button className={eq.enabled ? 'toggle on' : 'toggle'} disabled={busy}
          onClick={() => run(async () => { await dev.setGlobal(EQ_ENABLED_ID, !eq.enabled) })}>{eq.enabled ? tr('Ligado', 'On') : tr('Desligado', 'Off')}</button>
        <span className="muted small">{tr('Vale para as saídas da pedaleira, em todos os presets.', 'Applies to the unit\'s outputs, in every preset.')}</span>
        <div className="spacer" />
        <button className="ghost small" disabled={busy}
          onClick={async () => { if (await ask.confirm({ title: tr('Voltar o Global EQ ao padrão de fábrica?', 'Reset the Global EQ to factory defaults?'), body: tr('Os valores atuais se perdem.', 'The current values will be lost.'), confirm: tr('Voltar ao padrão', 'Reset'), danger: true })) run(() => dev.resetGlobalEQ()) }}>{tr('Padrão de fábrica', 'Factory defaults')}</button>
      </div>
      <svg className={'geq-curve' + (eq.enabled ? '' : ' off')} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={tr('Curva de resposta do Global EQ', 'Global EQ response curve')}>
        {[100, 1000, 10000].map(f => <line key={f} x1={xOf(f)} x2={xOf(f)} y1={0} y2={H} className="geq-grid" />)}
        {[-12, -6, 6, 12].map(d => <line key={d} x1={0} x2={W} y1={yOf(d)} y2={yOf(d)} className="geq-grid" />)}
        <line x1={0} x2={W} y1={yOf(0)} y2={yOf(0)} className="geq-zero" />
        {[[100, '100'], [1000, '1k'], [10000, '10k']].map(([f, t]) => <text key={t} x={xOf(f as number) + 3} y={H - 4} className="geq-label">{t}</text>)}
        <path d={path} className="geq-line" />
      </svg>
      <div className="geq-grid-controls">
        {EQ_PARAMS.map((p, i) => {
          const v = vals[i]
          const toPos = (x: number) => (p.log ? Math.log(x / p.min) / Math.log(p.max / p.min) : (x - p.min) / (p.max - p.min)) * 1000
          const fromPos = (t: number) => (p.log ? p.min * (p.max / p.min) ** (t / 1000) : p.min + (t / 1000) * (p.max - p.min))
          return (
            <label key={i} className="geq-ctl">
              <span>{p.label}</span>
              <input type="range" min={0} max={1000} value={Math.round(toPos(v))} disabled={busy}
                onChange={e => { const n = [...vals]; n[i] = Math.round(fromPos(Number(e.target.value)) / p.step) * p.step; setDraft(n) }}
                onPointerUp={() => draft && commit(i, draft[i])}
                onKeyUp={() => draft && commit(i, draft[i])} />
              <b className="small">{formatEq(p, v)}</b>
            </label>
          )
        })}
      </div>
      <p className="muted small">{tr('A curva é um desenho aproximado, com filtros de livro; o som é o da pedaleira. Cada valor é gravado ao soltar o controle e lido de volta.', 'The curve is an approximate drawing using textbook filters; the sound is the unit\'s own. Each value is written when you release the control and read back.')}</p>
      {err && <p className="err small">{err}</p>}
    </div>
  )
}
