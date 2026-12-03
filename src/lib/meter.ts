// Level meters from the HX Stomp's own USB audio. The unit is a class-compliant interface with 8
// channels to the computer, at 48 kHz. Two ways to read them:
//
//   helper   helper/stomp-meter, a small macOS program that opens all 8 channels through Core Audio
//            and sends each one's peak and RMS over a WebSocket on 127.0.0.1:7425. Used when it runs.
//   browser  getUserMedia. Chrome gives only 2 channels of an input (checked: channelCount max 2,
//            asking for 8 is an OverconstrainedError), so only USB 1/2, the main output. The
//            browser's voice processing (echo cancelling, noise suppression, automatic gain) is
//            turned off, or it would change the very levels we read.
//
// Channels as the HX Stomp sends them (measured on the user's unit, 2026-12-02, strumming with the
// helper running): 1/2 the main output; 5/6 the guitar input before any processing, the same signal on
// both, following each strum (-62 dBFS idle, -12 at the attack); 3/4 digital silence and 7/8 a flat
// -89 dBFS with this preset. Chrome gives only 1/2.

import { useSyncExternalStore } from 'react'
import { tr } from '../i18n'

export interface ChannelLevel { peak: number; rms: number; hold: number; clip: boolean }
export type MeterSource = 'helper' | 'browser'
export interface MeterState {
  status: 'off' | 'starting' | 'waiting' | 'on' | 'error'
  source?: MeterSource
  error?: string
  device?: string
  channels: number
  ch: ChannelLevel[]
}

export const HELPER_URL = 'ws://127.0.0.1:7425'
const FLOOR = -90
const HOLD_MS = 1500
const FALL_DB_PER_S = 24          // how fast a released bar falls, about as a PPM's needle
const CLIP = 0.9995               // a sample this close to full scale counts as a clip

export const toDb = (x: number) => (x > 0 ? Math.max(FLOOR, 20 * Math.log10(x)) : FLOOR)

/**
 * What the bars show from raw readings: the peak jumps up and falls at a fixed rate, the held peak
 * stays for 1.5 s, a clip stays lit until cleared. Readings come at any rate (the browser's 60 a
 * second, the helper's about 10); frames between readings only let the bars fall.
 */
export class Ballistics {
  private shown: { peak: number; rms: number; hold: number; holdAt: number; clip: boolean }[] = []
  private pending: { peak: number; rms: number }[] | null = null
  private last = 0

  /** A reading: linear peak and RMS per channel since the last one. */
  feed(peak: number[], rms: number[]) {
    if (this.shown.length !== peak.length) this.shown = peak.map(() => ({ peak: FLOOR, rms: FLOOR, hold: FLOOR, holdAt: 0, clip: false }))
    this.pending = peak.map((p, i) => ({ peak: Math.max(p, this.pending?.[i]?.peak ?? 0), rms: rms[i] ?? 0 }))
  }

  clearClips() { this.shown.forEach(s => { s.clip = false }) }

  /** The bars at time `now` (ms). */
  frame(now: number): ChannelLevel[] {
    const dt = this.last ? Math.min(0.25, (now - this.last) / 1000) : 0
    this.last = now
    const got = this.pending
    this.pending = null
    this.shown.forEach((s, i) => {
      s.peak -= FALL_DB_PER_S * dt
      const r = got?.[i]
      if (r) {
        const p = toDb(r.peak)
        s.peak = Math.max(p, s.peak)
        s.rms = toDb(r.rms)
        if (p >= s.hold || now - s.holdAt > HOLD_MS) { s.hold = p; s.holdAt = now }
        if (r.peak >= CLIP) s.clip = true
      } else if (now - s.holdAt > HOLD_MS) {
        s.hold = Math.max(FLOOR, s.peak)
      }
      s.peak = Math.max(FLOOR, s.peak)
    })
    return this.shown.map(({ peak, rms, hold, clip }) => ({ peak, rms, hold, clip }))
  }
}

let state: MeterState = { status: 'off', channels: 0, ch: [] }
const subs = new Set<() => void>()
const emit = (s: MeterState) => { state = s; subs.forEach(f => f()) }
export const useMeter = () => useSyncExternalStore(f => { subs.add(f); return () => subs.delete(f) }, () => state)
export const meterState = () => state

let ctx: AudioContext | null = null
let stream: MediaStream | null = null
let socket: WebSocket | null = null
let raf = 0
let bal = new Ballistics()
let running = false

const SILENT: MediaTrackConstraints = { echoCancellation: false, noiseSuppression: false, autoGainControl: false }

function loop(pull?: () => void) {
  cancelAnimationFrame(raf)
  const tick = () => {
    pull?.()
    if (state.status === 'on') emit({ ...state, ch: bal.frame(performance.now()) })
    raf = requestAnimationFrame(tick)
  }
  raf = requestAnimationFrame(tick)
}

/** The helper, if it answers within `ms`: resolves to the open socket, or null. */
function tryHelper(ms = 600): Promise<WebSocket | null> {
  return new Promise(resolve => {
    let ws: WebSocket
    try { ws = new WebSocket(HELPER_URL) } catch { resolve(null); return }
    const t = setTimeout(() => { ws.close(); resolve(null) }, ms)
    ws.onopen = () => { clearTimeout(t); resolve(ws) }
    ws.onerror = () => { clearTimeout(t); resolve(null) }
  })
}

function openHelper(ws: WebSocket) {
  socket = ws
  bal = new Ballistics()
  emit({ status: 'waiting', source: 'helper', channels: 0, ch: [] })
  ws.onmessage = e => {
    let m: { t: string; device?: string; channels?: number; peak?: number[]; rms?: number[] }
    try { m = JSON.parse(String(e.data)) } catch { return }
    if (m.t === 'hello') {
      bal = new Ballistics()
      emit({ status: 'on', source: 'helper', device: m.device, channels: m.channels ?? 0, ch: [] })
    } else if (m.t === 'waiting') {
      emit({ status: 'waiting', source: 'helper', device: m.device, channels: 0, ch: [] })
    } else if (m.t === 'levels' && m.peak && m.rms) {
      bal.feed(m.peak, m.rms)
    }
  }
  ws.onclose = () => {
    if (socket !== ws) return
    socket = null
    // the helper was closed: carry on with what the browser can open
    if (running) { emit({ status: 'starting', channels: 0, ch: [] }); openBrowser().catch(fail) }
  }
  loop()
}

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

async function openBrowser() {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error(tr('este navegador não dá acesso a entradas de áudio', 'this browser gives no access to audio inputs'))
  const dev = await findStomp()
  if (!dev) throw new Error(tr('a HX Stomp não aparece como entrada de áudio (o cabo USB está ligado?)', 'the HX Stomp does not show up as an audio input (is the USB cable connected?)'))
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
  bal = new Ballistics()
  emit({ status: 'on', source: 'browser', device: dev.label, channels: n, ch: [] })
  loop(() => {
    const peak: number[] = [], rms: number[] = []
    for (const a of analysers) {
      a.getFloatTimeDomainData(buf)
      let pk = 0, sum = 0
      for (let k = 0; k < buf.length; k++) { const x = Math.abs(buf[k]); if (x > pk) pk = x; sum += x * x }
      peak.push(pk); rms.push(Math.sqrt(sum / buf.length))
    }
    bal.feed(peak, rms)
  })
}

function fail(e: unknown) {
  stopMeter()
  const err = e as DOMException
  const msg = err?.name === 'NotAllowedError' ? tr('o navegador não deixou abrir o áudio (permissão de microfone negada)', 'the browser did not allow opening the audio (microphone permission denied)') : err?.message || String(e)
  emit({ status: 'error', error: msg, channels: 0, ch: [] })
}

export async function startMeter() {
  if (running) return
  running = true
  emit({ status: 'starting', channels: 0, ch: [] })
  const ws = await tryHelper()
  if (!running) { ws?.close(); return }
  if (ws) { openHelper(ws); return }
  try { await openBrowser() } catch (e) { fail(e) }
}

export function stopMeter() {
  running = false
  cancelAnimationFrame(raf)
  const ws = socket
  socket = null
  ws?.close()
  stream?.getTracks().forEach(t => t.stop())
  ctx?.close().catch(() => {})
  stream = null; ctx = null
  emit({ status: 'off', channels: 0, ch: [] })
}

export function resetClips() { bal.clearClips() }

/** Which channels carry what, for this unit's channel count. */
export function channelMap(n: number) {
  return { out: n >= 2 ? [0, 1] : [0], dry: n >= 6 ? [4] : null }
}
