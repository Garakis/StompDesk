import { describe, expect, it } from 'vitest'
import { atCapture, captureTrim, HXTRA_GLOBALS, parseCapture, withHxtra, zoneOf, NAM_MODEL, METRONOME_MODEL } from '../hxtra'
import { formatValue, namInputDb, type Catalog, type ModelDef } from '../catalog'

// The first words of User IR slot 3 on the user's unit ("03 Amalgam 1964 Edge NAM"), as librarian 0x0b returned them
const SLOT3 = [0, 0, 0, 63, 0, 0, 0, 191, 0, 0, 64, 64, 0, 0, 128, 63, 0, 224, 233, 63, 135, 24, 54, 62, 178, 85, 205, 62, 0, 0, 0, 0]
const floats = (bytes: number[]) => new Float32Array(new Uint8Array(bytes).buffer)

describe('NAM captures', () => {
  it('reads the calibration and loudness of a capture from its header', () => {
    const c = parseCapture(floats(SLOT3))!
    expect(c.inputDbu).toBeCloseTo(15, 3)
    expect(c.loudness).toBeCloseTo(-10.06, 1)
    expect(captureTrim(c)).toBeCloseTo(-3.5, 3)
  })
  it('takes an ordinary IR for what it is', () => {
    const ir = new Float32Array(2048).map((_, i) => Math.exp(-i / 100) * Math.sin(i))
    expect(parseCapture(ir)).toBeNull()
  })
  it('places a peak on the capture scale and in a zone', () => {
    const c = parseCapture(floats(SLOT3))!
    expect(atCapture(-12, 0, c)).toBeCloseTo(-15.5, 3)     // -12 at the input, -3.5 of trim
    expect(zoneOf(-15.5)).toBe('good')
    expect(zoneOf(-3)).toBe('hot')
    expect(zoneOf(0.5)).toBe('over')
    expect(zoneOf(-40)).toBe('low')
  })
  it('reads the Input knob in 0.4 dB steps around 5.0', () => {
    expect(namInputDb(0.5)).toBe(0)
    expect(namInputDb(1)).toBe(20)
    expect(namInputDb(0)).toBe(-20)
    expect(namInputDb(0.62)).toBeCloseTo(4.8, 6)
  })
})

describe('the catalog as HXtra changes it', () => {
  const p = (id: string) => ({ id, name: id, min: 0, max: 1 })
  const m = (num: number, symbol: string, params: string[]): ModelDef => ({ num, symbol, name: symbol, stereo: false, params: params.map(p) })
  const cat: Catalog = {
    source: 'test', categories: {},
    models: {
      [NAM_MODEL]: m(NAM_MODEL, 'HD2_DistXenomorphFuzzMono', ['Gain', 'Tone', 'Level', 'Clipping', 'OscLevel', 'OscTone', 'MinFreq', 'MaxFreq', 'WaveShape', 'Sensitivity']),
      119: m(119, 'HD2_CompressorDeluxeCompMono', ['Threshold', 'Ratio', 'Attack', 'Release', 'Mix', 'Level', 'Knee']),
      141: m(141, 'HD2_FXLoopMono1', ['Send', 'Return', 'Mix']),
      123: m(123, 'HD2_GateNoiseGateMono', ['Threshold', 'Decay', 'Level']),
    },
  }
  const hx = withHxtra(cat)
  it('makes 555 NAM A2 Lite with its ten knobs', () => {
    expect(hx.models[NAM_MODEL].name).toBe('NAM A2 Lite')
    expect(hx.models[NAM_MODEL].params.map(x => x.name)).toEqual(['Input', 'Treble', 'Output', 'Polarity', 'Bass', 'Mid', 'Model', 'Mid Freq', 'Q', 'High Cut'])
    expect(formatValue(hx.models[NAM_MODEL].params[2], 0.5)).toBe('0.0 dB')
    expect(formatValue(hx.models[NAM_MODEL].params[2], 1)).toBe('+12.0 dB')
    expect(formatValue(hx.models[NAM_MODEL].params[8], 1)).toBe('1.4')
  })
  it('adds the knobs after each model\'s own, once', () => {
    expect(hx.models[119].params.slice(7).map(x => x.id)).toEqual(['GRPosition', 'GRDirection', 'GRThickness'])
    expect(hx.models[141].params.slice(3).map(x => x.id)).toEqual(['NoiseGate', 'GateThreshold', 'GateDecay'])
    expect(hx.models[123].params.slice(3).map(x => x.id)).toEqual(['InputSidechain'])
    expect(withHxtra(hx).models[119].params).toHaveLength(10)
    expect(hx.models[METRONOME_MODEL].name).toBe('Metronome')
    expect(cat.models[119].params).toHaveLength(7)     // HX Edit's own catalog is left as it is
  })
  it('lists each virtual setting once, as tools/setting_ids.py numbers them', () => {
    const ids = HXTRA_GLOBALS.map(g => g.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids).not.toContain(209)
    expect(Math.min(...ids)).toBe(204)
    expect(Math.max(...ids)).toBe(229)
  })
})
