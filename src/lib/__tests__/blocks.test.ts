// .hlx import of the block kinds that are not plain effects or amps: the standalone cab of the new
// engine, the FX Loop, the looper, the legacy and the dual cabs. The layouts were read off a unit
// (docs/hx-edit-protocol.md); the catalog here is a small stand-in for HX Edit's files.
import { describe, expect, it } from 'vitest'
import { buildCatalog } from '../catalog'
import { fromHlx, HlxError } from '../hlxImport'
import { toHlx } from '../hlx'
import { decodePreset, blockList, readBlocks, setParam, setEnabled } from '../preset'
import { F32, type MP } from '../msgpack'

function catalog() {
  const sym: { symbol: string; parameters: string[] }[] = Array.from({ length: 720 }, (_, i) => ({ symbol: `X_${i}`, parameters: [] }))
  sym[141] = { symbol: 'HD2_FXLoopMono1', parameters: ['Send', 'Return', 'Mix'] }
  sym[15] = { symbol: 'HD2_AmpBritPlexiBrt', parameters: ['Drive', 'Bass', 'Mid', 'Treble', 'Presence', 'ChVol', 'Master', 'Sag', 'Hum', 'Ripple', 'Bias', 'BiasX'] }
  const looper = ['Playback', 'Overdub', 'lowCut', 'highCut', 'Slow', 'Reverse', 'OverdubEnable', 'Once', 'Undo', 'PendingState']
  sym[504] = { symbol: 'HD2_LooperOneSwitchMono', parameters: looper }
  sym[505] = { symbol: 'HD2_LooperOneSwitchStereo', parameters: looper }
  sym[66] = { symbol: 'HD2_Cab4x12Greenback25', parameters: ['Distance', 'LowCut', 'HighCut', 'EarlyReflections', 'Level'] }
  sym[694] = { symbol: 'HD2_CabMicIr_4x12Mandarin', parameters: ['Mic', 'Position', 'Distance', 'Angle', 'LowCut', 'HighCut', 'Level'] }
  sym[700] = { symbol: 'HD2_CabMicIr_4x12MandarinWithPan', parameters: ['Mic', 'Position', 'Distance', 'Angle', 'LowCut', 'HighCut', 'Level', 'Pan', 'Delay'] }
  sym[257] = { symbol: 'HD2_AppDSPFlowSplitY', parameters: ['BalanceA', 'BalanceB', 'bypass'] }
  sym[151] = { symbol: 'HD2_AppDSPFlowJoin', parameters: ['A Level', 'A Pan', 'B Level', 'B Pan', 'B Polarity', 'Level'] }
  sym[516] = { symbol: 'HelixStomp_AppDSPFlowInput', parameters: ['noiseGate', 'threshold', 'decay', 'select', 'gain'] }
  sym[517] = { symbol: 'HelixStomp_AppDSPFlowOutputMain', parameters: ['pan', 'gain', 'select'] }
  sym[518] = { symbol: 'HelixStomp_AppDSPFlowOutputSend', parameters: ['pan', 'gain', 'Type', 'select'] }
  const p = (id: string, def: number | boolean = 0, valueType = 1) => ({ symbolicID: id, name: id, min: 0, max: 1, default: def, valueType })
  const cab = ['Mic', 'Position', 'Distance', 'Angle', 'LowCut', 'HighCut', 'Level'].map((id, i) => p(id, 0, i === 0 ? 0 : 1))
  return buildCatalog({
    'Helix.sym': JSON.stringify(sym),
    'amp.models': JSON.stringify([{ symbolicID: 'HD2_AmpBritPlexiBrt', name: 'Brit Plexi Brt', params: ['Drive', 'Bass', 'Mid', 'Treble', 'Presence', 'ChVol', 'Master', 'Sag', 'Hum', 'Ripple', 'Bias', 'BiasX'].map(id => p(id, 0.5)) }]),
    'fixed.models': JSON.stringify([{ symbolicID: 'HD2_LooperOneSwitch', name: '1 Switch Looper', mono: true, stereo: true, params: [p('Playback'), p('Overdub'), p('lowCut', 20), p('highCut', 20000)] }]),
    'sendreturn.models': JSON.stringify([{ symbolicID: 'HD2_FXLoopMono1', name: 'FX Loop 1', mono: true, params: [p('Send'), p('Return'), p('Mix', 1)] }]),
    'cab.models': JSON.stringify([{ symbolicID: 'HD2_Cab4x12Greenback25', name: '4x12 Greenback 25', params: [p('Distance'), p('LowCut'), p('HighCut'), p('EarlyReflections'), p('Level')] }]),
    'cabmicirs.models': JSON.stringify([{ symbolicID: 'HD2_CabMicIr_4x12Mandarin', name: '4x12 Mandarin EM', params: cab }]),
    'cabmicirswithpan.models': JSON.stringify([{ symbolicID: 'HD2_CabMicIr_4x12MandarinWithPan', name: '4x12 Mandarin EM', params: [...cab, p('Pan', 0.5), p('Delay')] }]),
    'io.models': JSON.stringify([
      { symbolicID: 'HelixStomp_AppDSPFlowInput', params: [p('noiseGate', false, 2), p('threshold', -48), p('decay', 0.5), p('select', 1, 0), p('gain', 0)] },
      { symbolicID: 'HD2_AppDSPFlowSplitY', params: [p('BalanceA', 0), p('BalanceB', 1), p('bypass', false, 2)] },
      { symbolicID: 'HD2_AppDSPFlowJoin', params: [p('A Level'), p('A Pan'), p('B Level'), p('B Pan', 1), p('B Polarity', false, 2), p('Level')] },
      { symbolicID: 'HelixStomp_AppDSPFlowOutputMain', params: [p('pan', 0.5), p('gain', 0), p('select', 1, 0)] },
      { symbolicID: 'HelixStomp_AppDSPFlowOutputSend', params: [p('pan', 0.5), p('gain', 0), p('Type', true, 2), p('select', 0, 0)] },
    ]),
  }, 'teste')
}

/** A one-block .hlx the way HX Edit writes it. */
function file(block: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  return { data: { meta: { name: 'Bloco' }, tone: { dsp0: { block0: { '@path': 0, '@position': 0, '@enabled': true, '@no_snapshot_bypass': false, ...block }, ...extra } } } }
}

const slot = (doc: Uint8Array, i = 1) => (blockList(decodePreset(doc))[i] as Map<MP, MP>).get(20) as Map<MP, MP>
const plain = (v: MP) => (v instanceof F32 ? Math.fround(v.value) : v)
const vals = (m: MP) => {
  const x = m as Map<MP, MP>
  return { n: x.get(2), last: x.get(3), v: (x.get(4) as MP[]).map(plain) }
}

describe('.hlx import: FX Loop', () => {
  // as preset 109 of the test unit keeps it: class 9, the three knobs and the trails, key 3 one less
  const fx = { '@model': 'HD2_FXLoopMono1', '@type': 7, '@trails': false, Send: -8.4409, Return: 4.4989, Mix: 1 }
  it('is class 9 with the trails after the knobs, not a delay', () => {
    const b = slot(fromHlx(file(fx), catalog()).doc)
    expect(b.get(9)).toBe(9)
    expect(vals(b.get(11)!)).toEqual({ n: 4, last: 3, v: [Math.fround(-8.4409), Math.fround(4.4989), 1, false] })
    expect(vals(b.get(12)!)).toEqual({ n: 0, last: 0, v: [] })
  })
  it('exports back to @type 7 with @trails', () => {
    const cat = catalog()
    const node = (toHlx(decodePreset(fromHlx(file({ ...fx, '@trails': true }), cat).doc), cat, 'X').doc.data as any).tone.dsp0.block0  // eslint-disable-line @typescript-eslint/no-explicit-any
    expect([node['@type'], node['@trails'], node['@model']]).toEqual([7, true, 'HD2_FXLoopMono1'])
  })
})

describe('.hlx import: standalone cab of the new engine', () => {
  it('is class 31 with its seven knobs and no second cab', () => {
    const b = slot(fromHlx(file({ '@model': 'HD2_CabMicIr_4x12Mandarin', '@type': 2, Mic: 6, Position: 0.35, Distance: 6.25, Angle: 45, LowCut: 40, HighCut: 14000, Level: 0 }), catalog()).doc)
    expect(b.get(9)).toBe(31)
    expect(vals(b.get(11)!)).toEqual({ n: 7, last: 7, v: [6, Math.fround(0.35), 6.25, 45, 40, 14000, 0] })
    expect(vals(b.get(12)!).n).toBe(0)
  })
})

describe('.hlx import: legacy cabs', () => {
  // as the unit keeps a 4x12 Greenback built with 0x28: the five knobs, then @mic, key 3 one less
  const cab = { '@model': 'HD2_Cab4x12Greenback25', Distance: 2, LowCut: 88, HighCut: 13200, EarlyReflections: 0, Level: 0, '@mic': 5 }
  it('takes a legacy cab alone as class 15 with the mic after the knobs', () => {
    const b = slot(fromHlx(file({ ...cab, '@type': 2 }), catalog()).doc)
    expect(b.get(9)).toBe(15)
    expect(vals(b.get(11)!)).toEqual({ n: 6, last: 5, v: [2, 88, 13200, 0, 0, 5] })
    expect(vals(b.get(12)!).n).toBe(0)
  })
  it('takes an amp with a legacy cab as class 18, the cab with its mic in key 12', () => {
    const { '@model': _m, ...knobs } = cab
    const b = slot(fromHlx(file({ '@model': 'HD2_AmpBritPlexiBrt', '@type': 3, '@cab': 'cab0', Drive: 1 }, { cab0: { '@model': 'HD2_Cab4x12Greenback25', '@enabled': true, ...knobs, '@mic': 13 } }), catalog()).doc)
    expect([b.get(9), [...(b.get(24) as Map<MP, MP>)]]).toEqual([18, [[23, true], [25, 15], [26, 66]]])
    expect(vals(b.get(11)!).n).toBe(12)
    expect(vals(b.get(12)!)).toEqual({ n: 6, last: 5, v: [2, 88, 13200, 0, 0, 13] })
  })
  it('exports both back with @mic', () => {
    const cat = catalog()
    const alone = (toHlx(decodePreset(fromHlx(file({ ...cab, '@type': 2, '@mic': 7 }), cat).doc), cat, 'X').doc.data as any).tone.dsp0.block0  // eslint-disable-line @typescript-eslint/no-explicit-any
    expect([alone['@type'], alone['@mic'], alone.HighCut]).toEqual([2, 7, 13200])
    const { '@model': _m, ...knobs } = cab
    const tone = (toHlx(decodePreset(fromHlx(file({ '@model': 'HD2_AmpBritPlexiBrt', '@type': 3, '@cab': 'cab0' }, { cab0: { '@model': 'HD2_Cab4x12Greenback25', ...knobs, '@mic': 13 } }), cat).doc), cat, 'X').doc.data as any).tone  // eslint-disable-line @typescript-eslint/no-explicit-any
    expect([tone.dsp0.block0['@type'], tone.dsp0.cab0['@mic']]).toEqual([3, 13])
  })
})

describe('.hlx import: dual cab', () => {
  const half = (mic: number, pan: number) => ({ '@model': 'HD2_CabMicIr_4x12MandarinWithPan', Mic: mic, Position: 0.16, Distance: 1, Angle: 0, LowCut: 80, HighCut: 12000, Level: 0, Pan: pan, Delay: 0 })
  it('is class 32 with both halves and their nine knobs', () => {
    const b = slot(fromHlx(file({ ...half(10, 0.375), '@type': 4, '@cab': 'cab0' }, { cab0: { ...half(9, 0.625), '@enabled': true } }), catalog()).doc)
    expect([b.get(9), [...(b.get(24) as Map<MP, MP>)]]).toEqual([32, [[23, true], [25, 700], [26, 700]]])
    expect(vals(b.get(11)!).v).toEqual([10, Math.fround(0.16), 1, 0, 80, 12000, 0, 0.375, 0])
    expect(vals(b.get(12)!).v).toEqual([9, Math.fround(0.16), 1, 0, 80, 12000, 0, 0.625, 0])
  })
  it('exports back to @type 4 with the second cab', () => {
    const cat = catalog()
    const tone = (toHlx(decodePreset(fromHlx(file({ ...half(10, 0.375), '@type': 4, '@cab': 'cab0' }, { cab0: half(9, 0.625) }), cat).doc), cat, 'X').doc.data as any).tone  // eslint-disable-line @typescript-eslint/no-explicit-any
    expect([tone.dsp0.block0['@type'], tone.dsp0.block0.Mic, tone.dsp0.cab0.Mic, tone.dsp0.cab0.Pan]).toEqual([4, 10, 9, 0.625])
  })
  it('refuses two legacy cabs, whose layout was not seen on a unit', () => {
    const legacy = { '@model': 'HD2_Cab4x12Greenback25', Distance: 1 }
    expect(() => fromHlx(file({ ...legacy, '@type': 4, '@cab': 'cab0' }, { cab0: legacy }), catalog())).toThrow(/cabs antigos/)
    expect(() => fromHlx(file({ ...half(1, 0.5), '@type': 4 }), catalog())).toThrow(HlxError)
  })
})

describe('.hlx import: looper', () => {
  const lp = { '@model': 'HD2_LooperOneSwitch', '@type': 6, '@stereo': false, Playback: 0, Overdub: 0.5, lowCut: 20, highCut: 20000, '@enabled': false }
  it('is a slot of its own kind with the four knobs the unit keeps', () => {
    const e = blockList(decodePreset(fromHlx(file(lp), catalog()).doc))[1] as Map<MP, MP>
    const body = e.get(20) as Map<MP, MP>
    expect([e.get(19), body.get(8), body.get(9), body.get(10)]).toEqual([7, 504, 22, false])
    expect(vals(body.get(7)!)).toEqual({ n: 4, last: 4, v: [0, 0.5, 20, 20000] })
  })
  it('exports back to @type 6 and keeps its footswitch', () => {
    const cat = catalog()
    const f = file({ ...lp, '@stereo': true }) as any  // eslint-disable-line @typescript-eslint/no-explicit-any
    f.data.tone.footswitch = { dsp0: { block0: { '@fs_index': 3, '@fs_label': '1 Switch Looper', '@fs_enabled': false, '@fs_ledcolor': 0, '@fs_momentary': false, '@fs_primary': true } } }
    const tone = (toHlx(decodePreset(fromHlx(f, cat).doc), cat, 'X').doc.data as any).tone  // eslint-disable-line @typescript-eslint/no-explicit-any
    expect([tone.dsp0.block0['@type'], tone.dsp0.block0['@model'], tone.dsp0.block0['@stereo'], tone.dsp0.block0.Overdub]).toEqual([6, 'HD2_LooperOneSwitch', true, 0.5])
    expect(tone.footswitch.dsp0.block0['@fs_index']).toBe(3)
  })
})

describe('editor: looper', () => {
  const lp = { '@model': 'HD2_LooperOneSwitch', '@type': 6, '@stereo': false, Playback: 0, Overdub: 0.5, lowCut: 20, highCut: 20000, '@enabled': false }
  it('reads the model from key 8 and the four knobs from key 7', () => {
    const cat = catalog()
    const b = readBlocks(decodePreset(fromHlx(file(lp), cat).doc)).find(x => !x.empty)!
    expect([b.looper, b.modelId, b.kind, b.enabled, b.path, b.slot]).toEqual([true, 504, 22, false, 0, 0])
    expect(b.params.map(plain)).toEqual([0, 0.5, 20, 20000])
    const m = cat.models[b.modelId!]
    expect(m.name).toBe('1 Switch Looper')
    expect(m.params.slice(0, b.params.length).map(d => d.id)).toEqual(['Playback', 'Overdub', 'lowCut', 'highCut'])
  })
  it('reads the stereo model and the on flag', () => {
    const b = readBlocks(decodePreset(fromHlx(file({ ...lp, '@stereo': true, '@enabled': true }), catalog()).doc)).find(x => !x.empty)!
    expect([b.looper, b.modelId, b.enabled]).toEqual([true, 505, true])
  })
  it('turns on and off in the preset, and refuses knob edits (not checked on a unit)', () => {
    const p = decodePreset(fromHlx(file(lp), catalog()).doc)
    setEnabled(p, 1, true)
    expect(readBlocks(p)[0].enabled).toBe(true)
    expect(() => setParam(p, 1, 1, 0.2)).toThrow()
    expect(readBlocks(p)[0].params.map(plain)).toEqual([0, 0.5, 20, 20000])
  })
  it('leaves ordinary blocks unmarked', () => {
    const fx = { '@model': 'HD2_FXLoopMono1', '@type': 7, '@trails': false, Send: 0, Return: 0, Mix: 1 }
    const b = readBlocks(decodePreset(fromHlx(file(fx), catalog()).doc)).find(x => !x.empty)!
    expect([b.looper, b.modelId]).toEqual([undefined, 141])
  })
})
