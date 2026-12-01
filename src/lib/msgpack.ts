// MessagePack codec tuned for the HX Stomp's editor protocol.
//
// The unit's maps use integer keys, mixes str and bin, and stores knob values as
// float32. A generic codec loses those distinctions (an integer-valued float would
// come back as an int, a str with raw bytes would be re-encoded as bin), so this
// one keeps them:
//   - maps decode to Map (keys stay numbers)
//   - str decodes to Str (bytes kept; .text for display)
//   - bin decodes to Uint8Array
//   - floats decode to F32 / F64 wrappers, ints to number (or bigint past 2^53)
// Ported from the behaviour of tools/hx_ctl.py in HXtra (GPL-3.0).

export class Str {
  constructor(public bytes: Uint8Array) {}
  static of(s: string) { return new Str(new TextEncoder().encode(s)) }
  get text() { return new TextDecoder('utf-8', { fatal: false }).decode(this.bytes) }
  toString() { return this.text }
}
export class F32 { constructor(public value: number) {} }
export class F64 { constructor(public value: number) {} }

export type MP =
  | null | boolean | number | bigint | Str | Uint8Array | F32 | F64
  | MP[] | Map<MP, MP>

export interface EncodeOptions {
  /** HX Edit sends L6Buffer values as str, not bin (msgpack use_bin_type=False). */
  binAsStr?: boolean
}

class Writer {
  buf = new Uint8Array(256)
  n = 0
  private dv = new DataView(this.buf.buffer)
  private room(k: number) {
    if (this.n + k <= this.buf.length) return
    let size = this.buf.length * 2
    while (size < this.n + k) size *= 2
    const b = new Uint8Array(size)
    b.set(this.buf.subarray(0, this.n))
    this.buf = b
    this.dv = new DataView(b.buffer)
  }
  u8(v: number) { this.room(1); this.buf[this.n++] = v }
  u16(v: number) { this.room(2); this.dv.setUint16(this.n, v); this.n += 2 }
  u32(v: number) { this.room(4); this.dv.setUint32(this.n, v); this.n += 4 }
  i8(v: number) { this.room(1); this.dv.setInt8(this.n, v); this.n += 1 }
  i16(v: number) { this.room(2); this.dv.setInt16(this.n, v); this.n += 2 }
  i32(v: number) { this.room(4); this.dv.setInt32(this.n, v); this.n += 4 }
  u64(v: bigint) { this.room(8); this.dv.setBigUint64(this.n, v); this.n += 8 }
  i64(v: bigint) { this.room(8); this.dv.setBigInt64(this.n, v); this.n += 8 }
  f32(v: number) { this.room(4); this.dv.setFloat32(this.n, v); this.n += 4 }
  f64(v: number) { this.room(8); this.dv.setFloat64(this.n, v); this.n += 8 }
  bytes(b: Uint8Array) { this.room(b.length); this.buf.set(b, this.n); this.n += b.length }
  out() { return this.buf.slice(0, this.n) }
}

function encInt(w: Writer, v: number | bigint) {
  if (typeof v === 'bigint') {
    if (v >= 0n) { w.u8(0xcf); w.u64(v) } else { w.u8(0xd3); w.i64(v) }
    return
  }
  if (v >= 0) {
    if (v < 0x80) w.u8(v)
    else if (v < 0x100) { w.u8(0xcc); w.u8(v) }
    else if (v < 0x10000) { w.u8(0xcd); w.u16(v) }
    else if (v < 0x100000000) { w.u8(0xce); w.u32(v) }
    else { w.u8(0xcf); w.u64(BigInt(v)) }
  } else {
    if (v >= -32) w.i8(v)
    else if (v >= -128) { w.u8(0xd0); w.i8(v) }
    else if (v >= -32768) { w.u8(0xd1); w.i16(v) }
    else if (v >= -2147483648) { w.u8(0xd2); w.i32(v) }
    else { w.u8(0xd3); w.i64(BigInt(v)) }
  }
}

function encStr(w: Writer, b: Uint8Array) {
  const n = b.length
  if (n < 32) w.u8(0xa0 | n)
  else if (n < 0x100) { w.u8(0xd9); w.u8(n) }
  else if (n < 0x10000) { w.u8(0xda); w.u16(n) }
  else { w.u8(0xdb); w.u32(n) }
  w.bytes(b)
}

function encBin(w: Writer, b: Uint8Array) {
  const n = b.length
  if (n < 0x100) { w.u8(0xc4); w.u8(n) }
  else if (n < 0x10000) { w.u8(0xc5); w.u16(n) }
  else { w.u8(0xc6); w.u32(n) }
  w.bytes(b)
}

function enc(w: Writer, v: MP, o: EncodeOptions) {
  if (v === null || v === undefined) w.u8(0xc0)
  else if (v === false) w.u8(0xc2)
  else if (v === true) w.u8(0xc3)
  else if (typeof v === 'number') {
    if (Number.isInteger(v)) encInt(w, v)
    else { w.u8(0xca); w.f32(v) }
  } else if (typeof v === 'bigint') encInt(w, v)
  else if (v instanceof F32) { w.u8(0xca); w.f32(v.value) }
  else if (v instanceof F64) { w.u8(0xcb); w.f64(v.value) }
  else if (v instanceof Str) encStr(w, v.bytes)
  else if (v instanceof Uint8Array) (o.binAsStr ? encStr : encBin)(w, v)
  else if (Array.isArray(v)) {
    const n = v.length
    if (n < 16) w.u8(0x90 | n)
    else if (n < 0x10000) { w.u8(0xdc); w.u16(n) }
    else { w.u8(0xdd); w.u32(n) }
    for (const x of v) enc(w, x, o)
  } else if (v instanceof Map) {
    const n = v.size
    if (n < 16) w.u8(0x80 | n)
    else if (n < 0x10000) { w.u8(0xde); w.u16(n) }
    else { w.u8(0xdf); w.u32(n) }
    for (const [k, x] of v) { enc(w, k, o); enc(w, x, o) }
  } else throw new Error('msgpack: cannot encode ' + String(v))
}

export function encode(v: MP, o: EncodeOptions = {}): Uint8Array {
  const w = new Writer()
  enc(w, v, o)
  return w.out()
}

export class Reader {
  pos = 0
  private dv: DataView
  constructor(public buf: Uint8Array) {
    this.dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  }
  get done() { return this.pos >= this.buf.length }
  private need(k: number) {
    if (this.pos + k > this.buf.length) throw new Error('msgpack: truncated')
  }
  private take(k: number) { this.need(k); const b = this.buf.slice(this.pos, this.pos + k); this.pos += k; return b }
  read(): MP {
    this.need(1)
    const t = this.buf[this.pos++]
    const dv = this.dv
    const adv = (k: number) => { this.need(k); const at = this.pos; this.pos += k; return at }
    if (t < 0x80) return t
    if (t >= 0xe0) return t - 0x100
    if ((t & 0xf0) === 0x80) return this.map(t & 0x0f)
    if ((t & 0xf0) === 0x90) return this.arr(t & 0x0f)
    if ((t & 0xe0) === 0xa0) return new Str(this.take(t & 0x1f))
    switch (t) {
      case 0xc0: return null
      case 0xc2: return false
      case 0xc3: return true
      case 0xc4: return this.take(dv.getUint8(adv(1)))
      case 0xc5: return this.take(dv.getUint16(adv(2)))
      case 0xc6: return this.take(dv.getUint32(adv(4)))
      case 0xca: return new F32(dv.getFloat32(adv(4)))
      case 0xcb: return new F64(dv.getFloat64(adv(8)))
      case 0xcc: return dv.getUint8(adv(1))
      case 0xcd: return dv.getUint16(adv(2))
      case 0xce: return dv.getUint32(adv(4))
      case 0xcf: { const v = dv.getBigUint64(adv(8)); return v <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(v) : v }
      case 0xd0: return dv.getInt8(adv(1))
      case 0xd1: return dv.getInt16(adv(2))
      case 0xd2: return dv.getInt32(adv(4))
      case 0xd3: { const v = dv.getBigInt64(adv(8)); return v >= BigInt(Number.MIN_SAFE_INTEGER) && v <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(v) : v }
      case 0xd9: return new Str(this.take(dv.getUint8(adv(1))))
      case 0xda: return new Str(this.take(dv.getUint16(adv(2))))
      case 0xdb: return new Str(this.take(dv.getUint32(adv(4))))
      case 0xdc: return this.arr(dv.getUint16(adv(2)))
      case 0xdd: return this.arr(dv.getUint32(adv(4)))
      case 0xde: return this.map(dv.getUint16(adv(2)))
      case 0xdf: return this.map(dv.getUint32(adv(4)))
    }
    throw new Error('msgpack: unsupported type 0x' + t.toString(16))
  }
  private arr(n: number): MP[] {
    const a: MP[] = []
    for (let i = 0; i < n; i++) a.push(this.read())
    return a
  }
  private map(n: number): Map<MP, MP> {
    const m = new Map<MP, MP>()
    for (let i = 0; i < n; i++) { const k = this.read(); m.set(k, this.read()) }
    return m
  }
}

export function decode(b: Uint8Array): MP {
  return new Reader(b).read()
}

// ---- helpers for reading decoded values

export function num(v: MP | undefined): number | undefined {
  if (typeof v === 'number') return v
  if (typeof v === 'bigint') return Number(v)
  if (v instanceof F32 || v instanceof F64) return v.value
  return undefined
}

export function get(m: MP | undefined, k: number): MP | undefined {
  return m instanceof Map ? m.get(k) : undefined
}

export function text(v: MP | undefined): string | undefined {
  if (v instanceof Str) return v.text
  if (v instanceof Uint8Array) return new TextDecoder().decode(v)
  return undefined
}

/** Structural equality, used to decide whether a section changed. */
export function same(a: MP, b: MP): boolean {
  if (a === b) return true
  if (a instanceof F32 && b instanceof F32) return Object.is(a.value, b.value)
  if (a instanceof F64 && b instanceof F64) return Object.is(a.value, b.value)
  if (a instanceof Str && b instanceof Str) return bytesEq(a.bytes, b.bytes)
  if (a instanceof Uint8Array && b instanceof Uint8Array) return bytesEq(a, b)
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => same(x, b[i]))
  if (a instanceof Map && b instanceof Map) {
    if (a.size !== b.size) return false
    for (const [k, v] of a) if (!b.has(k) || !same(v, b.get(k)!)) return false
    return true
  }
  return false
}

function bytesEq(a: Uint8Array, b: Uint8Array) {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

export function clone<T extends MP>(v: T): T {
  if (v instanceof Map) return new Map([...(v as Map<MP, MP>)].map(([k, x]) => [clone(k), clone(x)] as [MP, MP])) as T
  if (Array.isArray(v)) return v.map(clone) as T
  if (v instanceof F32) return new F32(v.value) as T
  if (v instanceof F64) return new F64(v.value) as T
  if (v instanceof Str) return new Str(v.bytes.slice()) as T
  if (v instanceof Uint8Array) return v.slice() as T
  return v
}
