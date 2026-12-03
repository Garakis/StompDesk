import { describe, expect, it } from 'vitest'
import { makeBlob } from '../demo'
import { decodePreset, encodePreset, readJunctions, setSplitModel } from '../preset'
import { F32, type MP } from '../msgpack'

describe('split type', () => {
  it('swaps the model and puts the new knobs at their defaults, in the junction\'s own form', () => {
    const p = decodePreset(makeBlob(1))
    const list = (p.sections.get(0) as Map<MP, MP>).get(22) as MP[]
    list[10] = new Map<MP, MP>([[20, new Map<MP, MP>([[15, new Map<MP, MP>([
      [8, 257], [13, 3], [10, true], [7, new Map<MP, MP>([[2, 3], [3, 3], [4, [new F32(0.5), new F32(0.5), false]]])],
    ])]])]])
    expect(readJunctions(p).split?.model).toBe(257)
    setSplitModel(p, { num: 258, params: [{ def: 500, valueType: 1 }, { def: false, valueType: 2 }, { def: false, valueType: 2 }] })
    const back = readJunctions(decodePreset(encodePreset(p))).split!
    expect(back.model).toBe(258)
    expect(back.attach).toBe(3)                 // where B leaves stays where it was
    expect(back.values.map(v => (v instanceof F32 ? v.value : v))).toEqual([500, false, false])
    const raw = (((list[10] as Map<MP, MP>).get(20) as Map<MP, MP>).get(15) as Map<MP, MP>).get(7) as Map<MP, MP>
    expect([raw.get(2), raw.get(3)]).toEqual([3, 3])
  })
})

describe('input, output and snapshot bypass', async () => {
  const { readEndpoint, setEndpointParam, inSnapshots, setInSnapshots } = await import('../preset')
  it('edits the input gate and the output level in their stored types', () => {
    const p = decodePreset(makeBlob(1))
    const list = (p.sections.get(0) as Map<MP, MP>).get(22) as MP[]
    list[0] = new Map<MP, MP>([[19, 0], [20, new Map<MP, MP>([[5, 1], [7, new Map<MP, MP>([[2, 3], [3, 3], [4, [false, new F32(-48), new F32(0.5)]]])]])]])
    list[9] = new Map<MP, MP>([[19, 1], [20, new Map<MP, MP>([[6, 1], [7, new Map<MP, MP>([[2, 2], [3, 2], [4, [new F32(0.5), new F32(0)]]])]])]])
    setEndpointParam(p, 'input', 0, true)
    setEndpointParam(p, 'input', 1, -60)
    setEndpointParam(p, 'output', 1, -3.5)
    const back = decodePreset(encodePreset(p))
    const i = readEndpoint(back, 'input')!, o = readEndpoint(back, 'output')!
    expect(i.route).toBe(1)
    expect(i.values.map(v => (v instanceof F32 ? v.value : v))).toEqual([true, -60, 0.5])
    expect(o.values[1]).toBeInstanceOf(F32)
    expect((o.values[1] as F32).value).toBe(-3.5)
  })
  it('takes a block out of the snapshots\' bypass and back', () => {
    const p = decodePreset(makeBlob(1))
    const s10 = p.sections.get(10) as Map<MP, MP>
    s10.set(13, Array(20).fill(true))
    setInSnapshots(p, 3, false)
    const back = decodePreset(encodePreset(p))
    expect(inSnapshots(back, 3)).toBe(false)
    expect(inSnapshots(back, 4)).toBe(true)
    s10.delete(13)
    expect(inSnapshots(p, 3)).toBeUndefined()
  })
})
