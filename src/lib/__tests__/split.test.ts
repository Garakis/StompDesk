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
