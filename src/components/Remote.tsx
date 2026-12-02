import { useMemo, useState } from 'react'
import type { HxDevice } from '../lib/device'
import { Controls, type Control } from '../lib/input'
import { tr } from '../i18n'

type Led = { rgb: string; mode: number }

/** The unit's footswitches, knobs and buttons, pressed from here (HXtra USB input, command 0x51). */
export function Remote({ dev, xl, leds }: { dev: HxDevice; xl: boolean; leds: Led[] }) {
  const c = useMemo(() => new Controls(dev), [dev])
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)

  const run = (what: string, fn: () => Promise<void>) => async () => {
    setBusy(what); setErr(null)
    try { await fn() } catch (e) { setErr((e as Error).message) } finally { setBusy(null) }
  }

  const fs: Control[] = xl ? ['fs1', 'fs2', 'fs3', 'fs4', 'fs5'] : ['fs1', 'fs2', 'fs3']

  return (
    <div className="remote">
      <div className="knobs">
        {([1, 2, 3, 4, 5] as const).map(k => (
          <div key={k} className="knob">
            <button className="round" title={tr('girar anti-horário', 'turn counterclockwise')} onClick={run(`k${k}-`, () => c.turn(k, -1))}>−</button>
            <button className="knob-cap" title={tr('apertar o knob', 'press the knob')} onClick={run(`k${k}`, () => c.press(`knob${k}` as Control))}>{k}</button>
            <button className="round" title={tr('girar horário', 'turn clockwise')} onClick={run(`k${k}+`, () => c.turn(k, 1))}>+</button>
          </div>
        ))}
      </div>
      <div className="buttons">
        <button onClick={run('pl', () => c.press('page_left'))}>◀ Page</button>
        <button onClick={run('view', () => c.press('view'))}>View</button>
        <button onClick={run('action', () => c.press('action'))}>Action</button>
        <button onClick={run('pr', () => c.press('page_right'))}>Page ▶</button>
      </div>
      <div className="footswitches">
        {fs.map((f, i) => {
          const led = leds[i]
          const lit = led && led.mode !== 0
          return (
            <div key={f} className="fs">
              <span className={'ring' + (led?.mode === 2 ? ' blink' : '')}
                style={{ background: lit ? led.rgb : 'transparent', boxShadow: lit ? `0 0 10px ${led.rgb}` : 'none' }} />
              <button className={'fs-btn' + (busy === f ? ' pressed' : '')}
                onClick={run(f, () => c.press(f))}
                onContextMenu={e => { e.preventDefault(); run(f + 'h', () => c.hold([f]))() }}>
                FS{i + 1}
              </button>
            </div>
          )
        })}
      </div>
      <p className="hint">{tr('Clique = toque. Botão direito = segurar (1,5 s).', 'Click = press. Right-click = hold (1.5 s).')}</p>
      <button className="ghost small" onClick={run('save', () => c.press('view', 'action'))}>
        {tr('Abrir a tela de salvar na pedaleira (View + Action)', 'Open the save screen on the unit (View + Action)')}
      </button>
      {err && <p className="err">{err}</p>}
    </div>
  )
}
