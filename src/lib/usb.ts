// WebUSB transport for the HX Stomp's message interface (interface 0, two bulk endpoints).
// Port of HXtra's tools/hx_dfu_reboot.py (UsbLink, Stream) and the routed poll in
// tools/hx_ctl.py, so several streams (editor, librarian, notify) share one link.
//
// Transport header, 2 x u32 LE:  type<<28 | 2<<26 | len,  src | dst<<16
//   type 2 = SYN (then u32 mtu<<16), type 1 = everything else
// Stream header, 2 x u32 LE:     flags<<24 | seq<<8,  receive-window edge

import { tr } from '../i18n'

export const VID_LINE6 = 0x0e41
export const PID_HX_STOMP = 0x4246
export const PID_HX_STOMP_XL = 0x4253

const F_SYN = 0x01, F_FIN = 0x02, F_DATA = 0x04, F_WIN = 0x08, F_HB = 0x10, F_HBREQ = 0x20
const HB_INTERVAL_MS = 1000
/** Receive window offered on every stream. hx_mirror.py uses 0x40000 so a frame never waits. */
const RX_BUF = 0x40000

export class ProtocolError extends Error {}

const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms))

function concat(parts: Uint8Array[]): Uint8Array {
  const n = parts.reduce((s, p) => s + p.length, 0)
  const out = new Uint8Array(n)
  let o = 0
  for (const p of parts) { out.set(p, o); o += p.length }
  return out
}

function words(list: number[]): Uint8Array {
  const b = new Uint8Array(4 * list.length)
  const v = new DataView(b.buffer)
  list.forEach((w, i) => v.setUint32(4 * i, w >>> 0, true))
  return b
}

function pad4(b: Uint8Array) {
  return b.length % 4 ? concat([b, new Uint8Array(4 - (b.length % 4))]) : b
}

interface Msg {
  type: number; src: number; dst: number
  flags: number | null; seq?: number; window?: number; mtu?: number; data?: Uint8Array
}

export class UsbLink {
  streams: Stream[] = []
  closed = false
  private carry: Uint8Array = new Uint8Array(0)
  private discardUntil = 0
  private outChain: Promise<unknown> = Promise.resolve()
  private clock?: { stop(): void }
  /** Longest time between two heartbeat checks (ms): above ~4000 the unit drops the streams. */
  maxTickGap = 0
  private lastTick = 0
  onDisconnect?: (why: string) => void

  private constructor(public dev: USBDevice, private epIn: number, private epOut: number, public mtu: number) {}

  static async request(): Promise<UsbLink> {
    if (!('usb' in navigator)) throw new ProtocolError(tr('Este navegador não tem WebUSB. Use Chrome ou Edge no desktop.', 'This browser has no WebUSB. Use Chrome or Edge on desktop.'))
    const dev = await navigator.usb.requestDevice({
      filters: [{ vendorId: VID_LINE6, productId: PID_HX_STOMP }, { vendorId: VID_LINE6, productId: PID_HX_STOMP_XL }],
    })
    return UsbLink.open(dev)
  }

  /** A unit this site was already allowed to use (Chrome remembers it): no device chooser. */
  static async paired(): Promise<USBDevice | null> {
    if (!('usb' in navigator)) return null
    const list = await navigator.usb.getDevices()
    return list.find(d => d.vendorId === VID_LINE6 && (d.productId === PID_HX_STOMP || d.productId === PID_HX_STOMP_XL)) ?? null
  }

  static async open(dev: USBDevice): Promise<UsbLink> {
    await dev.open()
    if (!dev.configuration) await dev.selectConfiguration(1)
    const intf = dev.configuration!.interfaces.find(i => i.interfaceNumber === 0)
    const alt = intf && (intf.alternate || intf.alternates[0])
    const bulk = alt ? alt.endpoints.filter(e => e.type === 'bulk') : []
    if (!alt || alt.interfaceClass !== 0xff || bulk.length !== 2) {
      await dev.close().catch(() => {})
      throw new ProtocolError(tr('A interface 0 não é a interface de mensagens da HX Stomp.', 'Interface 0 is not the HX Stomp message interface.'))
    }
    try {
      await dev.claimInterface(0)
    } catch (e) {
      await dev.close().catch(() => {})
      throw new ProtocolError(tr('A HX Stomp já está em uso por outro programa ou aba. Feche o HX Edit ou a outra aba do StompDesk e tente de novo.', 'The HX Stomp is already in use by another program or tab. Close HX Edit or the other StompDesk tab and try again.'))
    }
    const epIn = bulk.find(e => e.direction === 'in')!
    const epOut = bulk.find(e => e.direction === 'out')!
    const link = new UsbLink(dev, epIn.endpointNumber, epOut.endpointNumber, epIn.packetSize)
    link.discardUntil = Date.now() + 500           // Line 6 Updater drops what was queued first
    link.readLoop()
    await sleep(520)
    link.clock = tickClock(250, () => link.heartbeats())
    return link
  }

  private async readLoop() {
    while (!this.closed) {
      let r: USBInTransferResult
      try {
        r = await this.dev.transferIn(this.epIn, 0x4000)
      } catch (e) {
        if (!this.closed) this.fail(tr('USB desconectado: ', 'USB disconnected: ') + (e as Error).message)
        return
      }
      if (!r.data || !r.data.byteLength || Date.now() < this.discardUntil) continue
      const chunk = new Uint8Array(r.data.buffer, r.data.byteOffset, r.data.byteLength).slice()
      this.carry = this.carry.length ? concat([this.carry, chunk]) : chunk
      this.parse()
    }
  }

  private parse() {
    const buf = this.carry
    const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
    let off = 0
    while (off + 8 <= buf.length) {
      const w0 = v.getUint32(off, true), w1 = v.getUint32(off + 4, true)
      const type = w0 >>> 28, len = w0 & 0xffff
      const total = (8 + len + 3) & ~3
      if (off + 8 + len > buf.length) break      // rest arrives in the next transfer
      const m: Msg = { type, src: w1 & 0xffff, dst: w1 >>> 16, flags: null }
      let p = off + 8
      if (type === 2) { m.mtu = v.getUint32(p, true) >>> 16; p += 4 }
      if (off + 8 + len - p >= 8) {
        const s0 = v.getUint32(p, true)
        m.flags = s0 >>> 24
        m.seq = (s0 >>> 8) & 0xff
        m.window = v.getUint32(p + 4, true)
        m.data = buf.slice(p + 8, off + 8 + len)
      }
      this.route(m)
      off = Math.min(off + total, buf.length)
    }
    this.carry = buf.slice(off)
  }

  private route(m: Msg) {
    if (m.flags === null) return
    const s = this.streams.find(s => (m.src & 0xff) === (s.remote & 0xff) && m.dst === s.local)
    if (!s) return
    try { s.handle(m) } catch (e) { s.error = e as Error; s.wake() }
  }

  private heartbeats() {
    const now = Date.now()
    if (this.lastTick) this.maxTickGap = Math.max(this.maxTickGap, now - this.lastTick)
    this.lastTick = now
    for (const s of this.streams) {
      if (s.connected && !s.finished && now - s.lastTx >= HB_INTERVAL_MS) s.send(F_HB).catch(() => {})
    }
  }

  write(msg: Uint8Array): Promise<void> {
    const job = this.outChain.then(async () => {
      if (this.closed) throw new ProtocolError(tr('link fechado', 'link closed'))
      const r = await this.dev.transferOut(this.epOut, msg as BufferSource)
      if (r.status !== 'ok') throw new ProtocolError('bulk OUT ' + r.status)
    })
    this.outChain = job.catch(() => {})
    return job
  }

  private fail(why: string) {
    this.closed = true
    this.clock?.stop()
    for (const s of this.streams) { s.error = new ProtocolError(why); s.wake() }
    this.onDisconnect?.(why)
  }

  async close() {
    for (const s of [...this.streams]) await s.fin().catch(() => {})
    await sleep(150)
    this.closed = true
    this.clock?.stop()
    try { await this.dev.releaseInterface(0) } catch { /* already gone */ }
    try { await this.dev.close() } catch { /* already gone */ }
  }
}

/**
 * A steady tick even when the tab is hidden. Chrome slows timers of a hidden page (to once a second,
 * and after 5 minutes hidden to about once a minute), while the unit drops a stream after ~4 s
 * without a heartbeat. A dedicated worker's timers are not slowed that way, so the tick comes from
 * one; its message then runs the heartbeat here. Falls back to setInterval without workers.
 */
function tickClock(ms: number, fn: () => void): { stop(): void } {
  try {
    const src = `setInterval(() => postMessage(0), ${ms})`
    const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }))
    const w = new Worker(url)
    URL.revokeObjectURL(url)
    w.onmessage = () => fn()
    return { stop: () => w.terminate() }
  } catch {
    const t = setInterval(fn, ms)
    return { stop: () => clearInterval(t) }
  }
}

export class Stream {
  txSeq = 1
  rxSeq: number | null = null
  consumed = 0
  sent = 0
  peerWindow = 0
  peerMtu = 0
  rx: Uint8Array = new Uint8Array(0)
  lastTx = Date.now()
  error: Error | null = null
  finished = false
  private waiters: (() => void)[] = []

  constructor(public link: UsbLink, public local: number, public remote: number) {
    link.streams.push(this)
  }

  get connected() { return this.rxSeq !== null }

  wake() { const w = this.waiters; this.waiters = []; w.forEach(f => f()) }

  private wait(ms: number) {
    return new Promise<void>(res => {
      const t = setTimeout(res, ms)
      this.waiters.push(() => { clearTimeout(t); res() })
    })
  }

  private async until(cond: () => boolean, ms: number, what: string) {
    const end = Date.now() + ms
    while (!cond()) {
      if (this.error) throw this.error
      if (Date.now() > end) throw new ProtocolError(tr(`sem resposta da HX Stomp (${what})`, `no reply from the HX Stomp (${what})`))
      await this.wait(Math.max(1, Math.min(100, end - Date.now())))
    }
    if (this.error) throw this.error
  }

  send(flags: number, data: Uint8Array = new Uint8Array(0)) {
    const sh = words([((flags & 0xff) << 24) | ((this.txSeq & 0xff) << 8), RX_BUF + this.consumed])
    let body: Uint8Array, type: number
    if (flags & F_SYN) { body = concat([words([(this.link.mtu & 0xffff) << 16]), sh, data]); type = 2 }
    else { body = concat([sh, data]); type = 1 }
    const hdr = words([(type << 28) | (2 << 26) | body.length, (this.local & 0xffff) | ((this.remote & 0x3ff) << 16)])
    this.txSeq = (this.txSeq + 1) & 0xff
    this.sent += data.length
    this.lastTx = Date.now()
    return this.link.write(pad4(concat([hdr, body])))
  }

  handle(m: Msg) {
    const f = m.flags!
    if (f & F_SYN) {
      if (this.rxSeq !== null) throw new ProtocolError(tr('SYN inesperado da HX Stomp', 'unexpected SYN from the HX Stomp'))
      this.rxSeq = m.seq!
      this.peerMtu = m.mtu ?? 0
      this.peerWindow = m.window!
      this.wake()
      return
    }
    if (this.rxSeq === null) return                 // a leftover from an earlier session
    if (((m.seq! - this.rxSeq) & 0xff) !== 1) throw new ProtocolError(tr(`salto de sequência: ${m.seq} depois de ${this.rxSeq}`, `sequence jump: ${m.seq} after ${this.rxSeq}`))
    this.rxSeq = m.seq!
    if (f & (F_DATA | F_WIN)) {
      this.peerWindow = m.window!
      if (f & F_DATA && m.data && m.data.length) this.rx = concat([this.rx, m.data])
    }
    if (f & F_FIN) { this.finished = true; throw new ProtocolError(tr('a HX Stomp fechou o stream (recusou o pedido)', 'the HX Stomp closed the stream (refused the request)')) }
    this.wake()
  }

  async connect(ms = 3000) {
    // The unit keeps an unclosed stream until its heartbeat timeout (~4 s) and ignores a new
    // SYN meanwhile, so retry a few times like hx_ctl.Channel does.
    for (let attempt = 0; ; attempt++) {
      this.txSeq = 1; this.rxSeq = null; this.error = null
      await this.send(F_SYN | F_HBREQ)
      try { await this.until(() => this.rxSeq !== null, ms, 'SYN'); return }
      catch (e) {
        if (attempt >= 3) {
          this.link.streams = this.link.streams.filter(x => x !== this)   // don't keep routing to a dead stream
          throw e
        }
      }
    }
  }

  async write(data: Uint8Array, ms = 5000) {
    await this.until(() => this.sent + data.length <= this.peerWindow, ms, tr('janela', 'window'))
    await this.send(F_DATA, data)
  }

  /** Has n bytes buffered. */
  has(n: number) { return this.rx.length >= n }

  async read(n: number, ms: number, what: string) {
    await this.until(() => this.rx.length >= n, ms, what)
    const out = this.rx.slice(0, n)
    this.rx = this.rx.slice(n)
    this.consumed += n
    return out
  }

  /** Wait up to ms for at least n bytes; false when they did not come. */
  async waitFor(n: number, ms: number) {
    try { await this.until(() => this.rx.length >= n, ms, ''); return true }
    catch (e) { if (this.error) throw e; return false }
  }

  windowUpdate() { return this.send(F_WIN) }

  async fin() {
    if (!this.connected || this.finished) return
    this.finished = true
    await this.send(F_FIN)
    this.link.streams = this.link.streams.filter(s => s !== this)
  }
}
