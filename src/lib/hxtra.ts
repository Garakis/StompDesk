// What HXtra (github.com/wisemandenny/hxtra, GPL-3.0) adds to the HX Stomp, as the editor needs to know it.
// Facts from the HXtra sources (tools/setting_ids.py, tools/features/*.py, tools/patch_*.py,
// tools/effects.py, tools/sharc/nam_lite.py), checked on the user's unit where noted.
//
//   Blocks   NAM A2 Lite takes Xenomorph Fuzz Mono's model number (555) and its ten values, each with
//            a new meaning; the Metronome is model 181 (a number no stock block uses in a preset).
//   Knobs    six compressors get the gain-reduction meter's three knobs, the FX Loop and Return blocks
//            a noise gate (three knobs), the Noise Gate an Input Sidechain switch: each after the
//            model's own values.
//   Settings virtual Global Settings 204..229 (0xcc..0xe5), read with 0x18 like any other (checked on
//            the unit: a stock unit answers -3). Writes are refused on the unit (2026-12-02): 0x19 on a
//            virtual ID answers -3 and on its container (109) -21, nothing changes. So they are read-only.
//   Captures a NAM capture is a User IR whose first samples are a header (nam_lite.ir_samples):
//            0.5, -0.5, 3.0, 2^e, 1871/1024, input level word, loudness word, 0.

import type { Catalog, ModelDef, ParamDef } from './catalog'
import type { GlobalDef } from './globals'
import realNames from './realNames.json'
import { tr } from '../i18n'

export const NAM_MODEL = 555
export const METRONOME_MODEL = 181
/** The dBu the HX Stomp's input reaches at 0 dBFS, as HXtra's kernel assumes (STOMP_DBU). */
export const STOMP_DBU = 11.5
/** HXtra brings each capture's output to this loudness when the capture gives its own (LOUD_TARGET). */
export const LOUD_TARGET = -18

const COMPRESSORS = ['DeluxeComp', 'LAStudioComp', 'KinkyComp', 'OptoComp', 'RochesterComp', 'RedSqueeze']
  .flatMap(n => ['Mono', 'Stereo'].map(s => `HD2_Compressor${n}${s}`))
const FX_LOOPS = [
  ...['FXLoop', 'Return'].flatMap(k => [1, 2, 3, 4].map(i => `HD2_${k}Mono${i}`)),
  ...['FXLoop', 'Return'].flatMap(k => ['1_2', '3_4'].map(i => `HD2_${k}Stereo${i}`)),
]
const GATES = ['HD2_GateNoiseGateMono', 'HD2_GateNoiseGateStereo']

const hx = (p: Omit<ParamDef, 'hxtra'>): ParamDef => ({ ...p, hxtra: true })

const GR_KNOBS: ParamDef[] = [
  hx({ id: 'GRPosition', name: 'Mtr Position', min: 0, max: 4, def: 0, valueType: 0, options: ['Middle', 'Top', 'Left', 'Bottom', 'Right'] }),
  hx({ id: 'GRDirection', name: 'Mtr Direction', min: 0, max: 1, def: 0, valueType: 0, options: ['Normal', 'Reverse'] }),
  hx({ id: 'GRThickness', name: 'Mtr Size', min: 0, max: 4, def: 0, valueType: 0, options: ['Off', 'S', 'M', 'L', 'XL'] }),
]
// copies of the Input block's gate knobs (io.models: threshold -96..0 dB, decay 0.01..1 s)
const FX_GATE: ParamDef[] = [
  hx({ id: 'NoiseGate', name: 'Gate', min: 0, max: 1, def: 0, valueType: 2 }),
  hx({ id: 'GateThreshold', name: 'Threshold', min: -96, max: 0, def: -48, valueType: 1, display: 'volume' }),
  hx({ id: 'GateDecay', name: 'Decay', min: 0.01, max: 1, def: 0.5, valueType: 1, display: 'time_ms_input' }),
]
const SIDECHAIN = hx({ id: 'InputSidechain', name: 'Input Sidechain', min: 0, max: 1, def: 0, valueType: 2 })

// The ten values of Xenomorph Fuzz Mono, in the order a preset keeps them, as NAM A2 Lite uses them (tools/effects.py PARAMS)
const NAM_PARAMS: ParamDef[] = [
  hx({ id: 'Gain', name: 'Input', min: 0, max: 1, def: 0.5, valueType: 1, display: 'hx_nam_input' }),
  hx({ id: 'Tone', name: 'Treble', min: 0, max: 1, def: 0.5, valueType: 1, display: 'hx_nam_tone' }),
  hx({ id: 'Level', name: 'Output', min: 0, max: 1, def: 0.5, valueType: 1, display: 'hx_nam_output' }),
  hx({ id: 'Clipping', name: 'Polarity', min: 0, max: 1, def: 0, valueType: 0, options: ['Normal', 'Inverted'] }),
  hx({ id: 'OscLevel', name: 'Bass', min: 0, max: 1, def: 0.5, valueType: 1, display: 'hx_nam_tone' }),
  hx({ id: 'OscTone', name: 'Mid', min: 0, max: 1, def: 0.5, valueType: 1, display: 'hx_nam_tone' }),
  hx({ id: 'MinFreq', name: 'Model', min: 1, max: 128, def: 1, valueType: 1, display: 'hx_ir_slot' }),
  hx({ id: 'MaxFreq', name: 'Mid Freq', min: 150, max: 3000, def: 650, valueType: 1, display: 'frequency' }),
  hx({ id: 'WaveShape', name: 'Q', min: 0, max: 2, def: 0, valueType: 0, options: ['0.7', '1.4', '2.8'] }),
  hx({ id: 'Sensitivity', name: 'High Cut', min: 0, max: 1, def: 1, valueType: 1, display: 'hx_nam_highcut' }),
]
export const NAM_KNOB = { input: 0, output: 2, model: 6 } as const

// tools/patch_click.py PARAMS, by slot: Time, Level, Accent, Thru, then Time's sync pair
const METRONOME_PARAMS: ParamDef[] = [
  hx({ id: 'Time', name: 'Time', min: 0, max: 8, def: 0.5, valueType: 1, display: 'time_ms_0_8000' }),
  hx({ id: 'Level', name: 'Level', min: -60, max: 6, def: -14, valueType: 1, display: 'volume' }),
  hx({ id: 'Accent', name: 'Accent', min: 1, max: 12, def: 1, valueType: 0, options: ['Off', ...Array.from({ length: 11 }, (_, i) => String(i + 2))] }),
  hx({ id: 'Thru', name: 'Thru', min: 0, max: 1, def: 1, valueType: 2 }),
  hx({ id: 'SyncSelect1', name: 'Sync', min: 1, max: 19, def: 6, valueType: 0 }),
  hx({ id: 'TempoSync1', name: 'Tempo Sync', min: 0, max: 1, def: 1, valueType: 2 }),
]

/** The catalog as a unit running HXtra sees it. The saved catalog stays HX Edit's own. */
export function withHxtra(cat: Catalog): Catalog {
  const models: Record<number, ModelDef> = { ...cat.models }
  const bySymbol = new Map(Object.values(models).map(m => [m.symbol, m]))
  const extend = (symbols: string[], knobs: ParamDef[]) => {
    for (const s of symbols) {
      const m = bySymbol.get(s)
      if (m && !m.params.some(p => p.hxtra)) models[m.num] = { ...m, params: [...m.params, ...knobs], hxtra: 'knobs' }
    }
  }
  extend(COMPRESSORS, GR_KNOBS)
  extend(FX_LOOPS, FX_GATE)
  extend(GATES, [SIDECHAIN])
  const xeno = models[NAM_MODEL]
  models[NAM_MODEL] = {
    ...(xeno ?? { stereo: false }), num: NAM_MODEL, symbol: 'HD2_DistXenomorphFuzzMono', name: 'NAM A2 Lite', group: 'Distortion',
    params: NAM_PARAMS, hxtra: 'nam', extra: [], base: undefined, variants: false,
  }
  models[METRONOME_MODEL] = {
    num: METRONOME_MODEL, symbol: 'HD2_ClickMetronomeMono', name: 'Metronome', group: 'Modulation', stereo: false,
    params: METRONOME_PARAMS, hxtra: 'metronome',
  }
  return { ...cat, models }
}

/** The real-world gear a block is based on, as HXtra's Real Block Names shows it (tools/features/real_names.py). */
export function realName(title: string): string | undefined {
  return (realNames as Record<string, string>)[title]
}

// ---------------------------------------------------------------- Global Settings
const COLORS10 = ['Red', 'DkOrange', 'LtOrange', 'Yellow', 'Green', 'Teal', 'Blue', 'Violet', 'Pink', 'White']
const HOLD = ['Off', 'Tuner', 'FS4', 'FS5', 'FS6', 'FS7', 'FS8', 'FS9', 'FS10']
const FS_FUNCTION = ['Tuner', 'Stomp', 'Bank Up', 'Bank Dn', 'PresetUp', 'PresetDn', 'SnpshtUp', 'SnpshtDn', 'FS Mode>', '<FS Mode', 'AllBypas', 'TogglEXP', 'GlobalEQ']
const enumOf = (...options: string[]) => ({ t: 'enum' as const, options })
const G = 'HXtra'

/** tools/setting_ids.py VIRTUAL, with each setting's values from its feature module. 209 (0xd1) is a removed one. */
export const HXTRA_GLOBALS: GlobalDef[] = [
  { id: 204, get name() { return tr('Tuner: ativação', 'Tuner: activation') }, group: G, kind: enumOf('Hold', 'Press'), get note() { return tr('Hold: segurar TAP abre o afinador; Press: um toque', 'Hold: holding TAP opens the tuner; Press: a single tap') } },
  { id: 205, get name() { return tr('Tuner: travar ajustes', 'Tuner: lock settings') }, group: G, kind: enumOf('Off', 'On') },
  { id: 206, get name() { return tr('BPM: tamanho', 'BPM: size') }, group: G, kind: enumOf('XL', 'L', 'M', 'S', 'Off') },
  { id: 207, get name() { return tr('BPM: cor', 'BPM: color') }, group: G, kind: enumOf('White', 'Gray', 'Red', 'Orange', 'Yellow', 'Green', 'Cyan', 'Blue', 'Purple', 'Tempo') },
  { id: 208, get name() { return tr('BPM: ponto', 'BPM: dot') }, group: G, kind: enumOf('Left', 'Right', 'Both', 'Off') },
  ...[1, 2, 3, 4, 5].map((n, i) => ({ id: 210 + i, name: `FS${n} Hold`, group: G, kind: enumOf(...HOLD) })),
  { id: 215, get name() { return tr('Breathing Line: cor', 'Breathing Line: color') }, group: G, kind: enumOf('White', 'Red', 'Green', 'Blue', 'Fire', 'Ice', 'Sunset', 'Ocean', 'Aurora', 'Neon', 'Rainbow') },
  { id: 216, get name() { return tr('Breathing Line: tipo', 'Breathing Line: type') }, group: G, kind: enumOf('Off', 'Steady', 'Breathe', 'Cylon', 'Comet', 'Heart', 'Sparkle') },
  { id: 217, get name() { return tr('Breathing Line: velocidade', 'Breathing Line: speed') }, group: G, kind: enumOf('1', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'Tempo') },
  ...[6, 7, 8, 9, 10].map((n, i) => ({ id: 218 + i, name: `FS${n} Function`, group: G, kind: enumOf(...FS_FUNCTION), get note() { return tr(`footswitch virtual, MIDI CC ${14 + n}`, `virtual footswitch, MIDI CC ${14 + n}`) } })),
  { id: 223, name: 'Tap LED Color', group: G, kind: enumOf(...COLORS10, 'Rainbow', 'Random', 'Off') },
  { id: 224, name: 'Path A Out', group: G, kind: enumOf('Main L/R', 'Send/USB', 'USB Only', 'Main+Snd'), get note() { return tr('Send/USB e Main+Snd mandam o caminho A para o USB 3/4', 'Send/USB and Main+Snd send Path A to USB 3/4') } },
  { id: 225, name: 'Preset LED Color', group: G, kind: enumOf(...COLORS10) },
  { id: 226, get name() { return tr('This Preset (cor)', 'This Preset (color)') }, group: G, kind: enumOf('None', ...COLORS10), get note() { return tr('a cor do preset carregado, salva com ele', 'the color of the loaded preset, saved with it') } },
  { id: 227, get name() { return tr('DSP: blocos no Edit', 'DSP: blocks in Edit') }, group: G, kind: enumOf('On', 'Off') },
  { id: 228, name: 'DSP: total', group: G, kind: enumOf('Small', 'Large', 'Off') },
  { id: 229, get name() { return tr('DSP: no Model Browser', 'DSP: in Model Browser') }, group: G, kind: enumOf('On', 'Off') },
]
export const HXTRA_PROBE_ID = 204

// ---------------------------------------------------------------- captures
export interface Capture {
  /** The dBu at which the capture's interface reached 0 dBFS (NAM's input_level_dbu), when the capture gives it. */
  inputDbu?: number
  /** The capture's own loudness (dB), when given: HXtra brings its output to -18 dB. */
  loudness?: number
}

/** A User IR's samples as a NAM capture's header, or null for an ordinary IR. */
export function parseCapture(s: Float32Array): Capture | null {
  if (s.length < 8) return null
  const near = (a: number, b: number) => Math.abs(a - b) < 1e-6
  if (!near(s[0], 0.5) || !near(s[1], -0.5) || !near(s[2], 3) || !near(s[4], 1871 / 1024)) return null
  const out: Capture = {}
  if (s[5] > 0) out.inputDbu = -20 * Math.log10(s[5])
  if (s[6] > 0) out.loudness = -18 - 20 * Math.log10(s[6])
  return out
}

/** The trim HXtra applies to a capture's input so the Stomp drives it as its own interface did. */
export const captureTrim = (c?: Capture) => (c?.inputDbu !== undefined ? STOMP_DBU - c.inputDbu : 0)

/**
 * Where a peak at the Stomp's input lands in the capture's own scale (dBFS of the interface it was
 * made with), after HXtra's trim and the block's Input knob. The capture was trained on a file
 * that never passes 0 dBFS: above that the model plays outside what it learned.
 */
export function atCapture(inputPeakDb: number, inputKnobDb: number, c?: Capture): number {
  return inputPeakDb + inputKnobDb + captureTrim(c)
}

export type Zone = 'low' | 'under' | 'good' | 'hot' | 'over'
/** Peaks in the capture's scale: a played guitar sits well inside -24..-6; past 0 it is outside the training range. */
export const ZONES: { zone: Zone; from: number; label: string }[] = [
  { zone: 'low', from: -Infinity, get label() { return tr('quase sem sinal', 'almost no signal') } },
  { zone: 'under', from: -36, get label() { return tr('baixo', 'low') } },
  { zone: 'good', from: -24, get label() { return tr('na faixa', 'in range') } },
  { zone: 'hot', from: -6, get label() { return tr('perto do limite', 'near the limit') } },
  { zone: 'over', from: 0, get label() { return tr('acima do que a captura aprendeu', 'beyond what the capture learned') } },
]
export const zoneOf = (db: number): Zone => [...ZONES].reverse().find(z => db >= z.from)!.zone
