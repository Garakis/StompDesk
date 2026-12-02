// Level meters from the HX Stomp's own USB audio: the unit is a class-compliant interface (8 channels
// to the computer at 48 kHz on this Mac), so the browser can open it as a "microphone" and measure it.
// The browser's voice processing (echo cancelling, noise suppression, automatic gain) is turned off,
// or it would change the very levels we read.
//
// Channels as the HX Stomp sends them to the computer (Line 6's routing; checked by ear on a unit
// where noted in the UI): 1/2 the main output, 3/4 and 5/6 the USB outputs a preset can route to,
// 7 the guitar input before any processing (the re-amp DI), 8 the other input. A browser that gives
// only two channels gives 1/2.

import { useSyncExternalStore } from 'react'

export interface ChannelLevel { peak: number; rms: number; hold: number; clip: boolean }
export interface MeterState {
  status: 'off' | 'starting' | 'on' | 'error'
  error?: string
  device?: string
  channels: number
  ch: ChannelLevel[]
}

const FLOOR = -90
const HOLD_MS = 1500
const FALL_DB_PER_S = 24          // how fast a released bar falls, about as a PPM's needle
const CLIP = 0.9995               // a sample this close to full scale counts as a clip

const toDb = (x: number) => (x > 0 ? Math.max(FLOOR, 20 * Math.log10(x)) : FLOOR)

let state: MeterState = { status: 'off', channels: 0, ch: [] }
const subs = new Set<() => void>()
const emit = (s: MeterState) => { state = s; subs.forEach(f => f()) }
export const useMeter = () => useSyncExternalStore(f => { subs.add(f); return () => subs.delete(f) }, () => state)
export const meterState = () => state

let ctx: AudioContext | null = null
let stream: MediaStream | null = null
let raf = 0
let clearClips = false

const SILENT: MediaTrackConstraints = { echoCancellation: false, noiseSuppression: false, autoGainControl: false }

/** The HX Stomp's audio input, asking for permission once if the browser hides device names until then. */
async function findStomp(): Promise<MediaDeviceInfo | null> {
  const look = async () => (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput')
  let list = await look()
  if (list.every(d => !d.label)) {
    const s = await navigator.mediaDevices.getUserMedia({ audio: SILENT })
    s.getTracks().forEach(t => t.stop())
    list = await look()
  }
  return list.find(d => /hx ?stomp|line ?6|helix/i.test(d.label)) ?? null
}

export async function startMeter() {
  if (state.status === 'on' || state.status === 'starting') return
  emit({ status: 'starting', channels: 0, ch: [] })
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('este navegador não dá acesso a entradas de áudio')
    const dev = await findStomp()
    if (!dev) throw new Error('a HX Stomp não aparece como entrada de áudio (o cabo USB está ligado?)')
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { ...SILENT, deviceId: { exact: dev.deviceId }, channelCount: { ideal: 8 }, sampleRate: { ideal: 48000 } },
    })
    const track = stream.getAudioTracks()[0]
    ctx = new AudioContext({ latencyHint: 'interactive' })
    const src = ctx.createMediaStreamSource(stream)
    const n = Math.max(1, Math.min(8, track.getSettings().channelCount ?? src.channelCount ?? 2))
    src.channelCountMode = 'explicit'
    src.channelInterpretation = 'discrete'
    src.channelCount = n
    const split = ctx.createChannelSplitter(n)
    src.connect(split)
    const analysers = Array.from({ length: n }, (_, i) => {
      const a = ctx!.createAnalyser()
      a.fftSize = 2048                           // ~43 ms at 48 kHz: longer than a frame, so no peak falls between reads
      split.connect(a, i)
      return a
    })
    const buf = new Float32Array(2048)
    const shown = analysers.map(() => ({ peak: FLOOR, rms: FLOOR, hold: FLOOR, holdAt: 0, clip: false }))
    let last = performance.now()
    const tick = () => {
      const now = performance.now(), dt = (now - last) / 1000
      last = now
      if (clearClips) { shown.forEach(s => { s.clip = false }); clearClips = false }
      analysers.forEach((a, i) => {
        a.getFloatTimeDomainData(buf)
        let pk = 0, sum = 0
        for (let k = 0; k < buf.length; k++) { const x = Math.abs(buf[k]); if (x > pk) pk = x; sum += x * x }
        const s = shown[i], p = toDb(pk)
        s.peak = Math.max(p, s.peak - FALL_DB_PER_S * dt)
        s.rms = toDb(Math.sqrt(sum / buf.length))
        if (p >= s.hold || now - s.holdAt > HOLD_MS) { s.hold = p; s.holdAt = now }
        if (pk >= CLIP) s.clip = true
      })
      emit({ status: 'on', device: dev.label, channels: n, ch: shown.map(({ peak, rms, hold, clip }) => ({ peak, rms, hold, clip })) })
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
  } catch (e) {
    stopMeter()
    const err = e as DOMException
    const msg = err?.name === 'NotAllowedError' ? 'o navegador não deixou abrir o áudio (permissão de microfone negada)' : err?.message || String(e)
    emit({ status: 'error', error: msg, channels: 0, ch: [] })
  }
}

export function stopMeter() {
  cancelAnimationFrame(raf)
  stream?.getTracks().forEach(t => t.stop())
  ctx?.close().catch(() => {})
  stream = null; ctx = null
  if (state.status !== 'error') emit({ status: 'off', channels: 0, ch: [] })
}

export function resetClips() { clearClips = true }

/** Which channels carry what, for this unit's channel count. */
export function channelMap(n: number) {
  return { out: n >= 2 ? [0, 1] : [0], dry: n >= 7 ? [6] : null }
}
