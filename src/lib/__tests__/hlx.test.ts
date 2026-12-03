// .hlx export against a small stand-in for HX Edit's files (the real ones are Line 6's and never in
// the repo). The rules checked here were read off presets that exist both ways on a unit; the full
// comparison against the user's HX Edit files runs outside the repo.
import { describe, expect, it } from 'vitest'
import { buildCatalog } from '../catalog'
import { makeBlob } from '../demo'
import { toHlx } from '../hlx'
import { fromHlx, HlxError } from '../hlxImport'
import { readBlocks, readControllers, readSnapshots } from '../preset'
import { F32, Str, type MP } from '../msgpack'
import { decodePreset } from '../preset'

function catalog() {
  const sym: { symbol: string; parameters: string[] }[] = Array.from({ length: 520 }, (_, i) => ({ symbol: `X_${i}`, parameters: [] }))
  sym[119] = { symbol: 'HD2_CompressorDeluxeCompMono', parameters: ['Threshold', 'Ratio', 'Attack', 'Release', 'Mix', 'Level', 'Knee'] }
  sym[39] = { symbol: 'HD2_AmpUSDeluxeNrm', parameters: ['Drive', 'Bass', 'Mid', 'Treble', 'Presence', 'ChVol', 'Master', 'Sag', 'Hum', 'Ripple', 'Bias', 'BiasX'] }
  sym[80] = { symbol: 'HD2_DelaySimpleDelayMono', parameters: ['Time', 'Feedback', 'Mix', 'Level', 'SyncSelect1', 'TempoSync1'] }
  sym[491] = { symbol: 'HD2_ReverbGlitzStereo', parameters: ['Decay', 'Predelay', 'LowCut', 'HighCut', 'Mix', 'Level', 'Delay', 'Rate', 'Depth', 'Xover', 'Mod Mix', 'TempoSync1', 'SyncSelect1'] }
  sym[257] = { symbol: 'HD2_AppDSPFlowSplitY', parameters: ['BalanceA', 'BalanceB', 'bypass'] }
  sym[151] = { symbol: 'HD2_AppDSPFlowJoin', parameters: ['A Level', 'A Pan', 'B Level', 'B Pan', 'B Polarity', 'Level'] }
  sym[516] = { symbol: 'HelixStomp_AppDSPFlowInput', parameters: ['noiseGate', 'threshold', 'decay', 'select', 'gain'] }
  sym[517] = { symbol: 'HelixStomp_AppDSPFlowOutputMain', parameters: ['pan', 'gain', 'select'] }
  sym[518] = { symbol: 'HelixStomp_AppDSPFlowOutputSend', parameters: ['pan', 'gain', 'Type', 'select'] }
  const models = (list: object[]) => JSON.stringify(list)
  const p = (id: string, def: number | boolean = 0) => ({ symbolicID: id, name: id, min: 0, max: 1, default: def })
  return buildCatalog({
    'Helix.sym': JSON.stringify(sym),
    'compressor.models': models([{ symbolicID: 'HD2_CompressorDeluxeComp', name: 'Deluxe Comp', mono: true, stereo: true, params: [] }]),
    'amp.models': models([{ symbolicID: 'HD2_AmpUSDeluxeNrm', name: 'US Deluxe Nrm', params: [] }]),
    'delay.models': models([{ symbolicID: 'HD2_DelaySimpleDelay', name: 'Simple Delay', mono: true, stereo: true, params: [p('Time'), p('Spread', 0.5)] }]),
    'reverb.models': models([{ symbolicID: 'HD2_ReverbGlitz', name: 'Glitz', stereo: true, params: [] }]),
    'io.models': models([
      { symbolicID: 'HelixStomp_AppDSPFlowInput', params: [p('noiseGate', false), p('threshold', -48), p('decay', 0.5), p('select', 1), p('gain', 0)] },
      { symbolicID: 'HD2_AppDSPFlowSplitY', params: [p('BalanceA', 0), p('BalanceB', 1), { ...p('bypass', false), valueType: 2 }] },
      { symbolicID: 'HD2_AppDSPFlowJoin', params: [p('A Level'), p('A Pan'), p('B Level'), p('B Pan', 1), { ...p('B Polarity', false), valueType: 2 }, p('Level')] },
      { symbolicID: 'HelixStomp_AppDSPFlowOutputMain', params: [p('pan', 0.5), p('gain', 0), p('select', 1)] },
      { symbolicID: 'HelixStomp_AppDSPFlowOutputSend', params: [p('pan', 0.5), p('gain', 0), p('Type', true), p('select', 0)] },
    ]),
  }, 'teste')
}

/** The demo preset (seed 1: comp, amp, delay off in snapshot 1, Glitz) with a switch and a controller. */
function preset() {
  const pr = decodePreset(makeBlob(1))
  // a unit's delay keeps one value past its named knobs (trails); the demo's doesn't
  const delay = (((pr.sections.get(0) as Map<MP, MP>).get(22) as MP[])[3] as Map<MP, MP>).get(20) as Map<MP, MP>
  const dv = delay.get(11) as Map<MP, MP>
  ;(dv.get(4) as MP[]).push(false); dv.set(2, 7); dv.set(3, 6)
  // FS1 bypasses the delay (slot 3); FS2 drives the Glitz Mix (slot 4, knob 4) between 0.2 and 0.4
  const fs = [
    [new Map<MP, MP>([[10, 0], [11, new Map<MP, MP>([[0, 1], [5, Str.of('Simple Delay\0')], [6, 1037], [7, true], [8, 3]])], [12, false], [13, true], [14, Str.of('DLY\0')], [15, false], [16, 0]])],
    [new Map<MP, MP>([[10, 0], [11, new Map<MP, MP>([[0, 2], [5, Str.of('Mix\0')], [6, 99], [7, false], [8, 4], [9, new Map<MP, MP>([[28, 0], [29, 4], [41, false]])]])], [12, true], [13, true], [14, Str.of('+VERB\0')], [15, true], [16, 7]])],
    null, null, null,
  ]
  pr.sections.set(3, new Map<MP, MP>([[7, 2], [8, fs]]))
  const ctl: MP[] = Array(10).fill(null)
  ctl[4] = [new Map<MP, MP>([[0, 0], [1, new Map<MP, MP>([[0, 4], [1, 4], [2, new F32(0.2)], [3, new F32(0.4)], [5, 4], [6, new Map<MP, MP>([[28, 0], [29, 4], [41, false]])], [13, false]])]])]
  pr.sections.set(4, ctl)
  return pr
}

describe('.hlx export', () => {
  it('writes blocks in chain order with HX Edit position, ids and flags', () => {
    const { doc, skipped } = toHlx(preset(), catalog(), 'Teste')
    expect(skipped).toEqual([])
    const tone = (doc.data as any).tone
    const d = tone.dsp0
    expect(Object.keys(d).filter(k => k.startsWith('block'))).toEqual(['block0', 'block1', 'block2', 'block3'])
    expect(d.block0).toMatchObject({ '@model': 'HD2_CompressorDeluxeComp', '@stereo': false, '@position': 0, '@path': 0, '@type': 0, Ratio: 3 })
    expect(d.block1).toMatchObject({ '@model': 'HD2_AmpUSDeluxeNrm', '@type': 1, '@position': 1, '@bypassvolume': 1 })
    expect(d.block1['@stereo']).toBeUndefined()                         // one variant only
    expect(d.block2).toMatchObject({ '@model': 'HD2_DelaySimpleDelay', '@type': 7, '@enabled': false, Spread: 0.5 })   // knob the variant doesn't store: default
    expect(d.block3).toMatchObject({ '@model': 'HD2_ReverbGlitz', '@position': 3, Mix: expect.closeTo(0.25, 5) })
    expect(d.inputB).toMatchObject({ '@model': 'HelixStomp_AppDSPFlowInput', noiseGate: false, threshold: -48, decay: 0.5 })
    expect(d.outputB).toMatchObject({ '@model': 'HelixStomp_AppDSPFlowOutputSend', pan: 0.5, gain: 0, Type: true })
    expect(tone.global['@topology0']).toBe('A')
  })

  it('writes snapshots, footswitches and controllers the way HX Edit does', () => {
    const tone = (toHlx(preset(), catalog(), 'Teste').doc.data as any).tone
    expect(tone.snapshot0).toMatchObject({ '@name': 'CLEAN', '@ledcolor': 8, '@custom_name': true, '@valid': true })
    expect(tone.snapshot0.blocks.dsp0).toEqual({ block0: true, block1: true, block2: false, block3: true })
    expect(tone.snapshot0.blocks.dsp0.split).toBeUndefined()            // listed only with path B in use
    expect(tone.footswitch.dsp0.block2).toEqual({ '@fs_index': 1, '@fs_enabled': true, '@fs_momentary': false, '@fs_primary': true, '@fs_ledcolor': 1037, '@fs_label': 'Simple Delay', '@fs_customlabel': 'DLY' })
    expect(tone.controller.dsp0.block3.Mix).toMatchObject({ '@controller': 4, '@min': expect.closeTo(0.2, 5), '@max': expect.closeTo(0.4, 5),
      '@snapshot_disable': false, '@fs_customlabel': '+VERB', '@fs_customcolor': 7, '@fs_momentary': true, '@fs_primary': true })
  })
})

describe('.hlx import', () => {
  it('turns an exported file back into the same blocks, knobs, snapshots and controllers', () => {
    const cat = catalog()
    const before = preset()
    // the demo preset has no endpoints; give it the ones every unit document has
    const list = before.sections.get(0) as Map<MP, MP>
    const slots = list.get(22) as MP[]
    slots[0] = new Map<MP, MP>([[19, 0], [20, new Map<MP, MP>([[5, 1], [7, new Map<MP, MP>([[2, 3], [3, 3], [4, [false, new F32(-48), new F32(0.5)]]])]])]])
    slots[9] = new Map<MP, MP>([[19, 1], [20, new Map<MP, MP>([[6, 1], [7, new Map<MP, MP>([[2, 2], [3, 2], [4, [new F32(0.5), new F32(0)]]])]])]])
    const file = toHlx(before, cat, 'Volta').doc
    const { doc, name, notes } = fromHlx(JSON.parse(JSON.stringify(file)), cat)
    expect([name, notes]).toEqual(['Volta', []])
    const after = decodePreset(doc)
    const strip = (p: typeof before) => readBlocks(p).filter(b => !b.empty).map(b => ({ i: b.index, m: b.modelId, on: b.enabled, v: b.params.map(x => (x instanceof F32 ? Math.fround(x.value) : x)) }))
    expect(strip(after)).toEqual(strip(before))
    expect(readSnapshots(after).map(s => [s.name, s.led, s.enabled.slice(1, 5)])).toEqual(readSnapshots(before).map(s => [s.name, s.led, s.enabled.slice(1, 5)]))
    expect(readControllers(after).map(c => [c.source, c.block, c.param])).toEqual([[4, 4, 4]])
  })

  it('refuses what it cannot build instead of guessing', () => {
    const cat = catalog()
    const file = JSON.parse(JSON.stringify(toHlx(preset(), cat, 'X').doc))
    file.data.tone.dsp0.block0['@model'] = 'HD2_NoSuchThing'
    expect(() => fromHlx(file, cat)).toThrow(HlxError)
    expect(() => fromHlx({ data: {} }, cat)).toThrow(/não é um arquivo .hlx/)
  })
})


describe('.hlx on a unit with HXtra', () => {
  it('exports the extra knobs a unit block holds, and no gaps for one without them', async () => {
    const { withHxtra } = await import('../hxtra')
    const cat = withHxtra(catalog())
    const bare = (toHlx(preset(), cat, 'Teste').doc.data as any).tone.dsp0.block0 as Record<string, unknown>  // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(bare['@model']).toBe('HD2_CompressorDeluxeComp')
    expect(Object.values(bare).some(v => v === undefined)).toBe(false)
    expect('GRThickness' in bare).toBe(false)
    // as a unit with HXtra keeps it: the comp's 7 values and the meter's 3 (Mtr Size L)
    const pr = preset()
    const comp = (((pr.sections.get(0) as Map<MP, MP>).get(22) as MP[])[readBlocks(pr).find(b => b.modelId === 119)!.index] as Map<MP, MP>).get(20) as Map<MP, MP>
    const cv = comp.get(11) as Map<MP, MP>
    ;(cv.get(4) as MP[]).push(0, 0, 3); cv.set(3, 10)
    const full = (toHlx(pr, cat, 'Teste').doc.data as any).tone.dsp0.block0 as Record<string, unknown>  // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(full.GRThickness).toBe(3)
    const back = readBlocks(decodePreset(fromHlx(JSON.parse(JSON.stringify(toHlx(pr, cat, 'Teste').doc)), cat).doc)).find(b => b.modelId === 119)!
    expect(back.params.slice(7)).toEqual([0, 0, 3])
  })
  it('imports a stock file with the extra knobs at their defaults', async () => {
    const { withHxtra } = await import('../hxtra')
    const cat = withHxtra(catalog())
    const out = toHlx(preset(), catalog(), 'Teste')
    const back = fromHlx(JSON.parse(JSON.stringify(out.doc)), cat)
    const comp = readBlocks(decodePreset(back.doc)).find(b => b.modelId === 119)!
    expect(comp.params).toHaveLength(10)
    expect(comp.params.slice(7)).toEqual([0, 0, 0])
  })
})

describe('.hls (HX Edit setlist)', () => {
  it('computes zlib\'s CRC-32', async () => {
    const { crc32 } = await import('../hls')
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926)
  })
  it('packs and unpacks a setlist, and turns it into a backup the restore writes', async () => {
    const { makeHls, readHls, setlistToBackup, newPresetData } = await import('../hls')
    const cat = catalog()
    const data = (toHlx(preset(), cat, 'Teste').doc as any).data  // eslint-disable-line @typescript-eslint/no-explicit-any
    const text = await makeHls('HX Stomp', [data, newPresetData(2162694, 0x03800000, 'v3.80')], 2162694, 0x03800000, 'v3.80')
    const f = JSON.parse(text)
    expect(f.schema).toBe('L6Setlist')
    expect(f.compression.type).toBe('zlib')
    const s = await readHls(text)
    expect(s.presets).toHaveLength(2)
    expect(s.presets[0].tone).toEqual(data.tone)
    const b = setlistToBackup(s, cat, 0x03800000, 'HX Stomp', 0, 126)
    expect(b.failed).toEqual([])
    expect(b.presets.map(p => [p.index, p.name])).toEqual([[0, 'Teste'], [1, 'New Preset']])
    const one = Uint8Array.from(atob(b.presets[0].l6helix), c => c.charCodeAt(0))
    expect(one).toEqual(fromHlx({ data: s.presets[0] } as never, cat).doc)          // the setlist's build, not the preset's
    expect(readBlocks(decodePreset(Uint8Array.from(atob(b.presets[1].l6helix), c => c.charCodeAt(0)))).filter(x => !x.empty)).toEqual([])
  })
  it('refuses a file whose CRC does not match', async () => {
    const { makeHls, readHls, HlsError } = await import('../hls')
    const f = JSON.parse(await makeHls('X', [], 2162694, 0, ''))
    f.compression.crc32 ^= 1
    await expect(readHls(JSON.stringify(f))).rejects.toBeInstanceOf(HlsError)
    await expect(readHls('{"schema":"L6Preset"}')).rejects.toBeInstanceOf(HlsError)
  })
})
