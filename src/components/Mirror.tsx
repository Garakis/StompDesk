import { useEffect, useRef, useState } from 'react'
import type { HxDevice } from '../lib/device'
import { decodeFrame, H, leds as readLeds, paint, W } from '../lib/mirror'
import { tr } from '../i18n'

/** The unit's LCD, live (HXtra screen mirror, command 0x52). */
export function Mirror({ dev, onLeds }: { dev: HxDevice; onLeds: (l: { rgb: string; mode: number }[]) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [on, setOn] = useState(true)
  const [fps, setFps] = useState(0)
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => {
    if (!on) return
    let stop = false
    let prev: Uint16Array | null = null
    const ctx = canvas.current!.getContext('2d')!
    const img = ctx.createImageData(W, H)
    const times: number[] = []
    ;(async () => {
      while (!stop) {
        const t0 = performance.now()
        try {
          const blob = await dev.screen()
          if (stop) break
          if (blob) {
            const f = decodeFrame(blob, prev)
            if (f) {
              prev = f
              paint(f, img.data)
              ctx.putImageData(img, 0, 0)
              const l = readLeds(blob)
              if (l) onLeds(l)
            } else {
              prev = null
              dev.screenFailed()
            }
          }
          setErr(null)
        } catch (e) {
          setErr((e as Error).message)
          await new Promise(r => setTimeout(r, 1000))
        }
        times.push(performance.now())
        while (times.length && times[0] < performance.now() - 1000) times.shift()
        setFps(times.length)
        // ~15 fps: each frame costs the unit ~25 ms of CPU (hx_mirror.py)
        const wait = 66 - (performance.now() - t0)
        if (wait > 0) await new Promise(r => setTimeout(r, wait))
      }
    })()
    return () => { stop = true }
  }, [dev, on, onLeds])

  return (
    <div className="mirror">
      <div className="mirror-screen">
        <canvas ref={canvas} width={W} height={H} />
        {!on && <div className="mirror-off">{tr('Espelho pausado', 'Mirror paused')}</div>}
      </div>
      <div className="mirror-bar">
        <button className="ghost" onClick={() => setOn(v => !v)}>{on ? tr('Pausar', 'Pause') : tr('Retomar', 'Resume')}</button>
        <span className="muted">{on ? `${fps} fps` : ''}</span>
        {err && <span className="err">{err}</span>}
      </div>
    </div>
  )
}
