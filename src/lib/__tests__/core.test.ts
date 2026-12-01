import { packValues, unpackValues } from '../favorites'
import { typedGlobal } from '../globals'
import { eqResponse, formatEq, EQ_PARAMS } from '../eq'
import { describe, expect, it } from 'vitest'
import { decode, encode, F32, Str, type MP } from '../msgpack'
import { decodePreset, encodePreset, readBlocks, setParam, setEnabled } from '../preset'
import { decodeFrame, PIXELS } from '../mirror'

function hex(s: string) { return Uint8Array.from(s.replace(/\s/g, '').match(/../g)!.map(h => parseInt(h, 16))) }

describe('msgpack', () => {
  it('keeps int keys, float32 and str/bin', () => {
    const v = new Map<MP, MP>([[0x66, 1], [0x64, 0x17], [0x65, new F32(1)], [3, Str.of('ab')], [4, new Uint8Array([1, 2])]])
    const b = encode(v)
    expect(b[0]).toBe(0x85)
    const back = decode(b) as Map<MP, MP>
    expect(back.get(0x64)).toBe(0x17)
    expect(back.get(0x65)).toBeInstanceOf(F32)
    expect((back.get(3) as Str).text).toBe('ab')
    expect(back.get(4)).toBeInstanceOf(Uint8Array)
  })
  it('sends IR-sized buffers as str16 when asked, as HX Edit does', () => {
    const e = encode(new Uint8Array(4096), { binAsStr: true })
    expect([...e.slice(0, 3)]).toEqual([0xda, 0x10, 0x00])
  })
  it('sends bin as str when asked (HX Edit style)', () => {
    expect(encode(new Uint8Array([9]), { binAsStr: true })).toEqual(hex('a109'))
    expect(encode(new Uint8Array([9]))).toEqual(hex('c40109'))
  })
})

describe('preset blob', () => {
  it('round-trips a unit-like blob byte for byte and keeps wide ints', () => {
    // section 2 written with a wide int (d1 00 05), as the unit does
    const magic = encode(Str.of('l6-helix\0'))
    const map = hex('82') // 2 sections
    const s0 = concat(encode(0), encode(new Map<MP, MP>([[22, Array.from({ length: 20 }, () => new Map<MP, MP>([[19, 8], [20, null]]))]])))
    const s2 = concat(encode(2), hex('d10005'))
    const body = concat(map, s0, s2)
    const head = concat(magic, hex('da0030'), new Uint8Array(48))
    const blob = concat(head, body)
    const p = decodePreset(blob)
    const out = encodePreset(p)
    expect(out.slice(head.length)).toEqual(body)
    expect(readBlocks(p).filter(b => !b.empty)).toHaveLength(0)
  })
  it('edits a knob keeping its type', () => {
    const blk = new Map<MP, MP>([[19, 6], [20, new Map<MP, MP>([[24, new Map<MP, MP>([[25, 7]])], [9, 3], [10, true], [11, new Map<MP, MP>([[2, 2], [3, 2], [4, [new F32(0.5), 3]]])]])]])
    const list: MP[] = Array.from({ length: 20 }, () => new Map<MP, MP>([[19, 8], [20, null]]))
    list[1] = blk
    const sec = new Map<MP, MP>([[0, new Map<MP, MP>([[22, list]])]])
    const p = { magic: Str.of('l6-helix\0'), sections: sec, raw: new Map() }
    const p2 = decodePreset(encodePreset(p))
    setParam(p2, 1, 0, 1)
    setParam(p2, 1, 1, 4.6)
    setEnabled(p2, 1, false)
    const b = readBlocks(decodePreset(encodePreset(p2)))[0]
    expect(b.params[0]).toBeInstanceOf(F32)
    expect((b.params[0] as F32).value).toBe(1)
    expect(b.params[1]).toBe(5)
    expect(b.enabled).toBe(false)
    expect(b.modelId).toBe(7)
  })
})

describe('mirror', () => {
  it('decodes runs, literals and skips', () => {
    const w = [0x8000 | 30000, 0x1234, 0x8000 | 30000, 0x1234, 0x8000 | (PIXELS - 60002), 0x1234, 2, 0xaaaa, 0xbbbb, 0, 0]
    const b = new Uint8Array(w.length * 2)
    w.forEach((x, i) => new DataView(b.buffer).setUint16(2 * i, x, true))
    const f = decodeFrame(b, null)!
    expect(f[0]).toBe(0x1234)
    expect(f[PIXELS - 1]).toBe(0xbbbb)
    const w2 = [0x4000 | 16000, 0x4000 | 16000, 0x4000 | 16000, 0x4000 | 16000, 0x4000 | (PIXELS - 64001), 1, 0x7777, 0]
    const b2 = new Uint8Array(w2.length * 2)
    w2.forEach((x, i) => new DataView(b2.buffer).setUint16(2 * i, x, true))
    const f2 = decodeFrame(b2, f)!
    expect(f2[0]).toBe(0x1234)
    expect(f2[PIXELS - 1]).toBe(0x7777)
    expect(decodeFrame(b2, null)).toBeNull()
  })
})

function concat(...p: Uint8Array[]) {
  const o = new Uint8Array(p.reduce((s, x) => s + x.length, 0)); let k = 0
  for (const x of p) { o.set(x, k); k += x.length }
  return o
}

import { parseWav, prepareIR } from '../wav'

function wav(rate: number, channels: number, bits: 16 | 24, frames: number[][]) {
  const bytes = bits / 8, n = frames.length
  const b = new ArrayBuffer(44 + n * channels * bytes)
  const v = new DataView(b)
  const s = (o: number, t: string) => [...t].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)))
  s(0, 'RIFF'); v.setUint32(4, 36 + n * channels * bytes, true); s(8, 'WAVE')
  s(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, channels, true)
  v.setUint32(24, rate, true); v.setUint32(28, rate * channels * bytes, true); v.setUint16(32, channels * bytes, true); v.setUint16(34, bits, true)
  s(36, 'data'); v.setUint32(40, n * channels * bytes, true)
  frames.forEach((f, i) => f.forEach((x, c) => {
    const o = 44 + (i * channels + c) * bytes
    if (bits === 16) v.setInt16(o, Math.round(x * 32767), true)
    else { const q = Math.round(x * 8388607); v.setUint8(o, q & 255); v.setUint8(o + 1, (q >> 8) & 255); v.setInt8(o + 2, q >> 16) }
  }))
  return b
}

describe('wav', () => {
  it('reads 16-bit mono and 24-bit stereo, keeping the first channel', () => {
    const m = parseWav(wav(48000, 1, 16, [[0.5], [-0.25]]))
    expect(m.rate).toBe(48000)
    expect(m.first[0]).toBeCloseTo(0.5, 3)
    expect(m.first[1]).toBeCloseTo(-0.25, 3)
    const st = parseWav(wav(44100, 2, 24, [[0.75, -1], [-0.5, 1]]))
    expect(st.channels).toBe(2)
    expect([...st.first].map(x => +x.toFixed(4))).toEqual([0.75, -0.5])
  })
  it('converts to 48 kHz and keeps at most 2048 samples', () => {
    const long = Array.from({ length: 6000 }, (_, i) => [i === 0 ? 1 : 0])
    const p = prepareIR(parseWav(wav(96000, 1, 16, long)))
    expect(p.resampled).toBe(true)
    expect(p.truncated).toBe(true)
    expect(p.samples.length).toBe(2048)
    const same = prepareIR(parseWav(wav(48000, 1, 16, [[1], [0], [0]])))
    expect(same.resampled).toBe(false)
    expect(same.samples.length).toBe(3)
  })
})

import { readControllers } from '../preset'

describe('controller table', () => {
  it('reads section 4: parameter in key 29, sub-address in 28, CC under MIDI', () => {
    const entry = (src: number, block: number, sub: number, param: number, k1: number) => new Map<MP, MP>([[0, 0], [1, new Map<MP, MP>([
      [0, src], [1, k1], [2, new F32(-6.5)], [3, new F32(6.5)], [5, block], [6, new Map<MP, MP>([[28, sub], [29, param], [41, false]])],
    ])]])
    const t: MP[] = Array.from({ length: 10 }, () => null)
    t[1] = [entry(1, 1, 0, 3, 4)]
    t[8] = [entry(8, 2, 1, 0, 42)]
    const p = { magic: Str.of('l6-helix\0'), sections: new Map<MP, MP>([[4, t]]), raw: new Map() }
    const c = readControllers(p as never)
    expect(c).toHaveLength(2)
    expect(c[0]).toMatchObject({ source: 1, block: 1, sub: 0, param: 3, cc: undefined })
    expect(c[1]).toMatchObject({ source: 8, block: 2, sub: 1, param: 0, cc: 42 })
  })
})

it('global settings keep the type the unit holds', () => {
  expect(typedGlobal(true, 0)).toBe(false)
  expect(typedGlobal(3, 2.6)).toBe(3)
  const f = typedGlobal(new F32(440), 441)
  expect(f).toBeInstanceOf(F32)
  expect((f as F32).value).toBe(441)
})

it('favorite knobs keep their MessagePack types', () => {
  const v: MP[] = [new F32(0.55), 3, true, new F32(-6.5)]
  const back = unpackValues(packValues(v))
  expect(back[0]).toBeInstanceOf(F32)
  expect((back[0] as F32).value).toBeCloseTo(0.55, 5)
  expect(back.slice(1, 3)).toEqual([3, true])
  expect(encode(back)).toEqual(encode(v))
})

describe('global EQ curve', () => {
  const flat = [110, 0.707, 0, 2000, 0.707, 0, 8000, 0.707, 0, 20, 20100]
  it('is flat when every gain is 0 and the cuts are off', () => {
    for (const f of [30, 200, 1000, 5000, 15000]) expect(Math.abs(eqResponse(flat, f))).toBeLessThan(0.01)
  })
  it('peaks at a band\'s frequency by its gain, and the cuts cut', () => {
    const v = [...flat]; v[5] = 6
    expect(eqResponse(v, 2000)).toBeCloseTo(6, 1)
    const c = [...flat]; c[9] = 200; c[10] = 5000
    expect(eqResponse(c, 50)).toBeLessThan(-15)
    expect(eqResponse(c, 18000)).toBeLessThan(-10)
  })
  it('shows the cuts at their ends as Off', () => {
    expect(formatEq(EQ_PARAMS[9], 20)).toBe('Off')
    expect(formatEq(EQ_PARAMS[10], 20100)).toBe('Off')
    expect(formatEq(EQ_PARAMS[3], 2500)).toBe('2.50 kHz')
  })
})
