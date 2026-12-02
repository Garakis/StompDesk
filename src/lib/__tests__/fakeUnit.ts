// A pretend HX Stomp at the WebUSB level, for testing the whole service (usb.ts + device.ts)
// without hardware. It speaks the transport as the unit does (frames, SYN, sequence numbers,
// receive window, the service select) and answers each command in the shapes seen on a real
// unit (docs/hx-edit-protocol.md). It keeps a log of every request for contract checks, and
// refuses what the unit refuses (a float knob sent as an int, an unknown command, an unknown
// global, IR samples sent as bin).

import { clone, decode, encode, F32, get, num, Str, type MP } from '../msgpack'
import { emptyBlob, makeBlob } from '../demo'
import { decodePreset, encodePreset, blockList, BLOCK_TYPE } from '../preset'

const F_SYN = 0x01, F_FIN = 0x02, F_DATA = 0x04, F_HB = 0x10
const PORTS: Record<number, { svc: number; name: Service }> = {
  0x3ed: { svc: 6, name: 'editor' }, 0x3ef: { svc: 2, name: 'librarian' }, 0x3f0: { svc: 4, name: 'notify' },
}
export type Service = 'editor' | 'librarian' | 'notify'

export interface Req { svc: Service; cmd: number; params: MP; at: number }
export interface Reply { status?: 0 | 1 | 255; result?: MP; err?: number; final?: Reply; finalDelay?: number }

interface StreamState { hostPort: number; unitPort: number; tx: number; rx: Uint8Array; selected: boolean; svc: number; name: Service }

const words = (list: number[]) => {
  const b = new Uint8Array(4 * list.length); const v = new DataView(b.buffer)
  list.forEach((w, i) => v.setUint32(4 * i, w >>> 0, true)); return b
}
const cat = (...p: Uint8Array[]) => { const o = new Uint8Array(p.reduce((s, x) => s + x.length, 0)); let k = 0; for (const x of p) { o.set(x, k); k += x.length } return o }
const appHdr = (svc: number, len: number) => { const b = new Uint8Array(8); const v = new DataView(b.buffer); v.setUint16(0, 1, true); v.setUint16(2, svc, true); v.setUint32(4, len, true); return b }
const nul = (s: string) => Str.of(s + '\0')
const strOf = (v: MP | undefined) => (v instanceof Str ? new TextDecoder().decode(v.bytes) : '')

export interface FakeOptions { hxtra?: boolean; xl?: boolean; presets?: number }

export class FakeUnit {
  // ---- what a USBDevice shows
  productId: number
  productName: string
  vendorId = 0x0e41
  opened = false
  claimed = false
  configuration: unknown = {
    interfaces: [{
      interfaceNumber: 0,
      alternate: { interfaceClass: 0xff, endpoints: [
        { endpointNumber: 1, direction: 'in', type: 'bulk', packetSize: 512 },
        { endpointNumber: 1, direction: 'out', type: 'bulk', packetSize: 512 },
      ] },
      alternates: [],
    }],
  }

  // ---- the unit's state
  log: Req[] = []
  frames: { flags: number; port: number }[] = []
  hxtra: boolean
  setlist = 0
  names: string[]
  slots: (Uint8Array | null)[]          // null: cleared by 0x10, which leaves no document (as on a unit)
  preset = 0
  buf: Uint8Array
  modified = false
  snapshot = 0
  irs: { slot: number; name: string; md5: string }[] = [{ slot: 0, name: 'Celestion V30', md5: '0123abcd' }]
  static EQ_DEFAULT = [110, 0.707, 0, 2000, 0.707, 0, 8000, 0.707, 0, 20, 20100]
  globals = new Map<number, MP>([[9, 0], [11, true], [12, 3], [15, new F32(120)], [16, new F32(120)], [86, new F32(440)], [97, 0],
    ...FakeUnit.EQ_DEFAULT.map((v, i) => [190 + i, new F32(v)] as [number, MP]), [203, false]])
  fs = Array.from({ length: 5 }, () => ({ name: null as string | null, color: 0, momentary: false, bypass: [] as number[] }))
  /** Answer a command differently (or not at all: return undefined to fall through). */
  override?: (r: Req) => Reply | undefined
  /** Split every unit-to-host frame into transfers this long (0: one frame per transfer). */
  splitTransfers = 0

  private streams = new Map<number, StreamState>()
  private out: Uint8Array[] = []
  private waiting: ((d: Uint8Array | null) => void)[] = []
  private gone = false

  constructor(o: FakeOptions = {}) {
    this.hxtra = o.hxtra ?? true
    this.productId = o.xl ? 0x4253 : 0x4246
    this.productName = o.xl ? 'HX Stomp XL' : 'HX Stomp'
    const n = o.presets ?? 16
    this.names = Array.from({ length: n }, (_, i) => (i < 4 ? ['AC30 TREM', 'AC30 MAIN', 'AC30 Swell', 'Lead'][i] : 'New Preset'))
    this.slots = this.names.map((_, i) => makeBlob(i))
    this.buf = this.slots[0]!.slice()
  }

  // ---- USBDevice API used by UsbLink
  async open() { this.opened = true }
  async selectConfiguration() {}
  async claimInterface() { this.claimed = true }
  async releaseInterface() { this.claimed = false }
  async close() { this.opened = false }

  async transferOut(_ep: number, data: BufferSource) {
    if (this.gone) throw new Error('device gone')
    const b = data instanceof Uint8Array ? data : new Uint8Array(data as ArrayBuffer)
    this.receive(b)
    return { status: 'ok' as const, bytesWritten: b.length }
  }

  transferIn(): Promise<{ status: 'ok'; data: DataView }> {
    const take = (d: Uint8Array | null) => {
      if (!d) throw new Error('device gone')
      return { status: 'ok' as const, data: new DataView(d.buffer, d.byteOffset, d.byteLength) }
    }
    if (this.out.length) return Promise.resolve(take(this.out.shift()!))
    if (this.gone) return Promise.reject(new Error('device gone'))
    return new Promise((res, rej) => this.waiting.push(d => { try { res(take(d)) } catch (e) { rej(e) } }))
  }

  /** Pull the cable. */
  unplug() { this.gone = true; this.waiting.splice(0).forEach(w => w(null)) }

  /** Send a notification on the notify service, as the unit does after a change on the unit. */
  notify(type: number, data: MP = null) {
    const s = [...this.streams.values()].find(x => x.name === 'notify' && x.selected)
    if (!s) throw new Error('notify not open')
    const body = encode(new Map<MP, MP>([[105, type], [106, data]]), { binAsStr: true })
    this.sendData(s, cat(appHdr(4, body.length), body))
  }

  requests(cmd: number, svc: Service = 'editor') { return this.log.filter(r => r.cmd === cmd && r.svc === svc) }

  // ---- transport
  private push(frame: Uint8Array) {
    const parts: Uint8Array[] = []
    if (this.splitTransfers > 0) for (let i = 0; i < frame.length; i += this.splitTransfers) parts.push(frame.slice(i, i + this.splitTransfers))
    else parts.push(frame)
    for (const p of parts) {
      const w = this.waiting.shift()
      if (w) w(p); else this.out.push(p)
    }
  }

  private frame(s: StreamState, flags: number, data = new Uint8Array(0)) {
    const sh = words([((flags & 0xff) << 24) | ((s.tx & 0xff) << 8), 0x7fffffff])
    s.tx = (s.tx + 1) & 0xff
    const syn = flags & F_SYN
    const body = syn ? cat(words([512 << 16]), sh, data) : cat(sh, data)
    const hdr = words([((syn ? 2 : 1) << 28) | (2 << 26) | body.length, (s.unitPort & 0xffff) | ((s.hostPort & 0xffff) << 16)])
    const f = cat(hdr, body)
    this.push(f.length % 4 ? cat(f, new Uint8Array(4 - (f.length % 4))) : f)
  }

  private sendData(s: StreamState, bytes: Uint8Array) {
    for (let i = 0; i < bytes.length; i += 0x3f0) this.frame(s, F_DATA, bytes.slice(i, i + 0x3f0))
  }

  private receive(b: Uint8Array) {
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength)
    let off = 0
    while (off + 8 <= b.length) {
      const w0 = v.getUint32(off, true), w1 = v.getUint32(off + 4, true)
      const type = w0 >>> 28, len = w0 & 0xffff
      const hostPort = w1 & 0xffff, unitPort = (w1 >>> 16) & 0x3ff
      let p = off + 8
      if (type === 2) p += 4
      const flags = v.getUint32(p, true) >>> 24
      const data = b.slice(p + 8, off + 8 + len)
      off += (8 + len + 3) & ~3
      this.frames.push({ flags, port: unitPort })
      const spec = PORTS[unitPort]
      if (!spec) continue
      if (flags & F_SYN) {
        const s: StreamState = { hostPort, unitPort, tx: 0, rx: new Uint8Array(0), selected: false, svc: spec.svc, name: spec.name }
        this.streams.set(unitPort, s)
        this.frame(s, F_SYN)
        continue
      }
      const s = this.streams.get(unitPort)
      if (!s || flags & (F_HB | F_FIN) && !data.length) continue
      if (flags & F_DATA && data.length) { s.rx = cat(s.rx, data); this.drain(s) }
    }
  }

  private drain(s: StreamState) {
    while (s.rx.length >= 8) {
      const v = new DataView(s.rx.buffer, s.rx.byteOffset, s.rx.byteLength)
      const len = v.getUint32(4, true)
      if (s.rx.length < 8 + len) return
      const body = s.rx.slice(8, 8 + len)
      s.rx = s.rx.slice(8 + len)
      if (!s.selected) {
        // service select: {1, svc, 1} + svc; the unit echoes it
        s.selected = true
        this.sendData(s, cat(appHdr(s.svc, 1), Uint8Array.of(s.svc)))
        continue
      }
      const m = decode(body)
      const seq = num(get(m, 0x66)) ?? 0
      const req: Req = { svc: s.name, cmd: num(get(m, 0x64)) ?? -1, params: get(m, 0x65) ?? null, at: Date.now() }
      this.log.push(req)
      let r: Reply
      try { r = this.override?.(req) ?? this.answer(req) } catch (e) { r = { status: 255, err: typeof e === 'number' ? e : -3 } }
      this.reply(s, seq, r)
    }
  }

  private reply(s: StreamState, seq: number, r: Reply) {
    const status = r.status ?? 0
    const result: MP = status === 255 ? new Map<MP, MP>([[0x6f, r.err ?? -3]]) : r.result ?? null
    const body = encode(new Map<MP, MP>([[0x66, seq], [0x67, status], [0x68, result]]), { binAsStr: true })
    this.sendData(s, cat(appHdr(s.svc, body.length), body))
    if (status === 1 && r.final) setTimeout(() => this.reply(s, seq, r.final!), r.finalDelay ?? 30)
  }

  // ---- the commands
  private answer(r: Req): Reply {
    const p = r.params
    const k = (key: number) => get(p, key)
    if (r.svc === 'librarian') return this.library(r)
    switch (r.cmd) {
      case 0x17: return { result: new Map<MP, MP>([[0x6b, this.setlist], [0x6c, this.preset], [0x6d, nul(this.names[this.preset])], [0x75, this.modified], [0x5c, this.snapshot]]) }
      case 0x14: {
        const i = num(k(0x6c))!
        if (i < 0 || i >= this.slots.length) throw -3
        this.preset = i; this.buf = (this.slots[i] ?? emptyBlob()).slice(); this.modified = false; this.snapshot = 0
        return {}
      }
      case 0x16: return { result: new Str(this.buf.slice()) }
      case 0x15: {
        const b = k(0x6e)
        this.buf = b instanceof Str ? b.bytes.slice() : (b as Uint8Array).slice(); this.modified = true
        return {}
      }
      case 0x2b: {
        const from = num(k(0x4b))!, to = num(k(0x4c))!
        const pr = decodePreset(this.buf), list = blockList(pr)
        if (get(list[from], 19) !== BLOCK_TYPE || get(list[to], 19) === BLOCK_TYPE) throw -3
        ;[list[from], list[to]] = [list[to], list[from]]
        this.buf = encodePreset(pr); this.modified = true
        return {}
      }
      case 0x58: {
        const i = num(k(0x5c))!
        if (i < 0 || i > 2) throw -3
        this.snapshot = i; return {}
      }
      case 0x47: {
        const i = num(k(0x6c))!
        this.slots[i] = this.buf.slice()
        // a name overwrites in place: without its NUL, a short one keeps the old tail
        const raw = strOf(k(0x6d))
        const name = raw.includes('\0') ? raw.slice(0, raw.indexOf('\0')) : raw + this.names[i].slice(raw.length)
        this.names[i] = name; this.modified = false
        return { status: 1, final: {} }
      }
      case 0x28: return this.setModel(r)
      case 0x29: {
        const e = blockList(decodePreset(this.buf))[num(k(0x62))!]
        if (get(e, 19) !== BLOCK_TYPE) throw -3
        return this.editBlock(num(k(0x62))!, b => b.set(10, k(0x3b) === true))
      }
      case 0x1e: {
        const sub = num(k(0x1a))!, idx = num(k(0x1c))!, val = k(0x77)!
        if (k(0x1d) !== true || (sub !== 0 && sub !== 1)) throw -3
        return this.editBlock(num(k(0x62))!, b => {
          const vals = get(b.get(sub ? 12 : 11), 4) as MP[]
          if (!Array.isArray(vals) || idx >= vals.length) throw -3
          const was = vals[idx]
          if ((was instanceof F32) !== (val instanceof F32) || typeof was === 'boolean' && typeof val !== 'boolean') throw -3
          vals[idx] = val
        })
      }
      case 0x2d: return { result: new Map<MP, MP>([[13, k(0x62) ?? null], [24, blockList(decodePreset(this.buf))[num(k(0x62))!]]]) }
      case 0x21: {
        const i = num(k(0x66))! - 1
        if (i < 0 || i > 4) throw -3
        const f = this.fs[i]
        return { result: new Map<MP, MP>([[0x6d, f.name === null ? null : nul(f.name)], [66, f.color], [65, f.momentary],
          [67, f.bypass.map(b => new Map<MP, MP>([[68, 1], [69, new Map<MP, MP>([[0x62, b], [0x1a, 0], [0x1c, 0], [0x6d, nul('Block')]])]]))]]) }
      }
      case 0x38: case 0x39: {
        const f = this.fs[num(k(0x66))!], b = num(k(0x62))!
        f.bypass = f.bypass.filter(x => x !== b)
        if (r.cmd === 0x38) { this.fs.forEach(x => { x.bypass = x.bypass.filter(y => y !== b) }); f.bypass.push(b) }
        this.modified = true; return {}
      }
      case 0x3a: this.fs[num(k(0x66))!].momentary = k(0x41) === true; this.modified = true; return {}
      case 0x3b: this.fs[num(k(0x66))!].name = strOf(k(0x6d)).replace(/\0.*$/s, ''); this.modified = true; return {}
      case 0x3c: this.fs[num(k(0x66))!].name = null; this.modified = true; return {}
      case 0x3d: this.fs[num(k(0x66))!].color = num(k(0x42))!; this.modified = true; return {}
      case 0x3e: this.fs[num(k(0x66))!].color = 0; this.modified = true; return {}
      case 0x18: {
        const id = num(k(0x76))!
        if (!this.globals.has(id)) throw -3
        return { result: new Map<MP, MP>([[0x76, id], [0x77, this.globals.get(id)!]]) }
      }
      case 0x19: {
        const id = num(k(0x76))!, v = k(0x77)!
        const was = this.globals.get(id)
        if (was === undefined || typeof was !== typeof v || (was instanceof F32) !== (v instanceof F32)) throw -3
        this.globals.set(id, v); return {}
      }
      case 0x4d: FakeUnit.EQ_DEFAULT.forEach((v, i) => this.globals.set(190 + i, new F32(v))); this.globals.set(203, false)
      // falls through: answers the new state
      case 0x4c: return { result: new Map<MP, MP>([[63, this.globals.get(203)!], [55, Array.from({ length: 11 }, (_, i) => this.globals.get(190 + i)!)]]) }
      case 0x25: case 0x40: case 0x41: case 0x42: this.modified = true; return {}
      case 0x59: return this.snap(num(k(0x5c))!, r => r.set(4, nul(strOf(k(0x6d)).replace(/\0.*$/s, ''))))
      case 0x62: return this.snap(num(k(0x5c))!, r => r.set(12, num(k(0x42))!))
      case 0x5a: this.snapClip = clone(this.snapRecs()[this.snapshot]); return {}
      case 0x5b: {
        if (!this.snapClip) throw -3
        const clip = clone(this.snapClip) as Map<MP, MP>
        return this.snap(this.snapshot, r => { for (const [key, v] of clip) if (key !== 4) r.set(key, v) })
      }
      case 0x52: if (!this.hxtra) throw -45; return { result: new Str(new Uint8Array(16)) }
      case 0x51: if (!this.hxtra) throw -45; return {}
      default: throw -45
    }
  }

  private snapClip: MP = null
  private snapRecs(buf = this.buf) { return get(decodePreset(buf).sections.get(10) ?? null, 10) as MP[] }
  private snap(i: number, fn: (rec: Map<MP, MP>) => void): Reply {
    const p = decodePreset(this.buf)
    const recs = get(p.sections.get(10) ?? null, 10)
    if (!Array.isArray(recs) || !(recs[i] instanceof Map)) throw -3
    fn(recs[i] as Map<MP, MP>)
    this.buf = encodePreset(p); this.modified = true
    return {}
  }

  private editBlock(index: number, fn: (body: Map<MP, MP>) => void): Reply {
    const p = decodePreset(this.buf)
    const body = get(blockList(p)[index], 20)
    if (!(body instanceof Map)) throw -3
    fn(body)
    this.buf = encodePreset(p); this.modified = true
    return {}
  }

  private setModel(r: Req): Reply {
    const index = num(get(r.params, 0x62))!, d = get(r.params, 0x64)
    const model = num(get(d, 25))!, paired = get(d, 23) === true, cab = num(get(d, 26)) ?? -1
    if (index < 1 || index > 18 || index === 9 || index === 10) throw -3
    const knobs = (n: number) => Array.from({ length: n }, (_, i) => new F32(i / 10))
    const entry = new Map<MP, MP>([[19, BLOCK_TYPE], [20, new Map<MP, MP>([
      [24, new Map<MP, MP>([[23, paired], [25, model], [26, paired ? cab : -1]])],
      [9, paired ? 33 : 3], [10, true],
      [11, new Map<MP, MP>([[2, 5], [3, 5], [4, knobs(5)]])],
      [12, new Map<MP, MP>([[2, paired ? 4 : 0], [3, paired ? 4 : 0], [4, paired ? knobs(4) : []]])],
    ])]])
    const p = decodePreset(this.buf)
    blockList(p)[index] = entry
    this.buf = encodePreset(p); this.modified = true
    return { result: new Map<MP, MP>([[24, entry]]) }
  }

  private library(r: Req): Reply {
    const k = (key: number) => get(r.params, key)
    switch (r.cmd) {
      case 0x01:
        // position = slot; the inner key is some other number (on a unit slot 0 had key 7)
        return { result: this.names.map((n, i) => new Map<MP, MP>([[(i * 7 + 7) % 251, new Map<MP, MP>([[0x6d, nul(n)]])]])) }
      case 0x04: {
        const i = num(k(0x6c))!
        if (i < 0 || i >= this.slots.length) throw -3
        const doc = this.slots[i]
        return doc ? { result: new Str(doc.slice()) } : {}
      }
      case 0x08: {
        const i = num(k(0x6c))!, b = k(0x6e)
        if (k(123) !== false || k(124) !== false || k(125) !== 0) throw -3
        this.slots[i] = b instanceof Str ? b.bytes.slice() : (b as Uint8Array).slice()
        this.names[i] = strOf(k(0x6d)).replace(/\0.*$/s, '')
        return { status: 1, final: {} }
      }
      case 0x06: {
        const i = num(k(0x6c))!
        if (i < 0 || i >= this.slots.length) throw -3
        this.names[i] = strOf(k(0x6d)).replace(/\0.*$/s, ''); return { status: 1, final: {} }
      }
      case 0x10: {
        const i = num(k(0x6c))!
        if (i < 0 || i >= this.slots.length) throw -3
        this.slots[i] = null; this.names[i] = 'New Preset'; return { status: 1, final: {} }
      }
      case 0xfe: case 0xff: case 0x00: case 0x70: return {}
      case 0x0d: return { result: this.irs.map(i => new Map<MP, MP>([[0x70, i.slot], [0x6d, nul(i.name)], [0x68, nul(i.md5)]])) }
      case 0x09: {
        const data = k(0x6e)
        if (!(data instanceof Str)) throw -3                      // bin16 is refused; HX Edit sends str16
        const bytes = data.bytes, dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
        let sum = 0
        for (let i = 0; i < bytes.length; i += 4) sum = (sum + dv.getUint32(i, true)) >>> 0
        const declared = 256 * num(k(0x72))! * 2 ** num(k(0x73))!
        if (sum !== num(k(0x71)) || bytes.length / 4 > declared) throw -3
        const slot = num(k(0x70))!, name = strOf(k(0x6d)).replace(/\0.*$/s, '')
        this.irs = [...this.irs.filter(i => i.slot !== slot), { slot, name, md5: sum.toString(16) }].sort((a, b) => a.slot - b.slot)
        return { status: 1, final: {} }
      }
      case 0x0a: {
        const ir = this.irs.find(i => i.slot === num(k(0x70)))
        if (!ir) throw -3
        ir.name = strOf(k(0x6d)).replace(/\0.*$/s, ''); return {}
      }
      case 0x0f: this.irs = this.irs.filter(i => i.slot !== num(k(0x70))); return {}
      default: throw -45
    }
  }
}
