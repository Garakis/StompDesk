// .hlx export against a small stand-in for HX Edit's files (the real ones are Line 6's and never in
// the repo). The rules checked here were read off presets that exist both ways on a unit; the full
// comparison against the user's HX Edit files runs outside the repo.
import { describe, expect, it } from 'vitest'
import { buildCatalog } from '../catalog'
import { makeBlob } from '../demo'
import { toHlx } from '../hlx'
import { F32, Str, type MP } from '../msgpack'
import { decodePreset } from '../preset'

function catalog() {
  const sym: { symbol: string; parameters: string[] }[] = Array.from({ length: 520 }, (_, i) => ({ symbol: `X_${i}`, parameters: [] }))
  sym[119] = { symbol: 'HD2_CompressorDeluxeCompMono', parameters: ['Threshold', 'Ratio', 'Attack', 'Release', 'Mix', 'Level', 'Knee'] }
  sym[39] = { symbol: 'HD2_AmpUSDeluxeNrm', parameters: ['Drive', 'Bass', 'Mid', 'Treble', 'Presence', 'ChVol', 'Master', 'Sag', 'Hum', 'Ripple', 'Bias', 'BiasX'] }
  sym[80] = { symbol: 'HD2_DelaySimpleDelayMono', parameters: ['Time', 'Feedback', 'Mix', 'Level', 'SyncSelect1', 'TempoSync1'] }
  sym[491] = { symbol: 'HD2_ReverbGlitzStereo', parameters: ['Decay', 'Predelay', 'LowCut', 'HighCut', 'Mix', 'Level', 'Delay', 'Rate', 'Depth', 'Xover', 'Mod Mix', 'TempoSync1', 'SyncSelect1'] }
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
      { symbolicID: 'HelixStomp_AppDSPFlowOutputSend', params: [p('pan', 0.5), p('gain', 0), p('Type', true), p('select', 0)] },
    ]),
  }, 'teste')
}

/** The demo preset (seed 1: comp, amp, delay off in snapshot 1, Glitz) with a switch and a controller. */
function preset() {
  const pr = decodePreset(makeBlob(1))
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
