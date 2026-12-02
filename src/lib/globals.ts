// Global Settings of the HX Stomp.
//
// The unit keeps them in a flat numbered store: editor command 0x18 {0x76 id} reads one
// ({0x76 id, 0x77 value}) and 0x19 {0x76 id, 0x77 value} writes one (tonepush, crmne/tonepush, MIT).
// The value must keep the type the unit holds (bool, int or float32), or it answers -3.
// Names: the firmware's own label table ('Page\nName' char[27] per ID at 0x28e26498 in 3.80,
// located by HXtra's tools/patch_menu.py), read from a stock 3.80 image. 137..149 answer -3; 192..203
// are the Global EQ and 204 on HXtra's virtual settings (docs/hx-edit-protocol.md).
// Value labels are not in that table; only the ones we are sure of get labels here, the rest
// show the raw value with an editor of its type.

import { F32, type MP } from './msgpack'
import { tr } from '../i18n'

export type GlobalKind =
  | { t: 'bool'; off?: string; on?: string }
  | { t: 'int'; min?: number; max?: number }
  | { t: 'float'; min?: number; max?: number; step?: number; unit?: string }
  | { t: 'enum'; options: string[] }
  | { t: 'midiChannel' }

export interface GlobalDef { id: number; name: string; group: string; kind?: GlobalKind; note?: string }

const ROUTE = ['Off', 'MIDI', 'USB', 'MIDI + USB']

export const GLOBAL_GROUPS = ['Global EQ', 'Ins/Outs', 'MIDI/Tempo', 'Footswitches', 'EXP Pedals', 'Preferences', 'Displays', 'Variax'] as const

export const GLOBALS: GlobalDef[] = [
  // Ins/Outs
  { id: 0, name: '1/4" Outputs', group: 'Ins/Outs' },
  { id: 1, name: 'XLR Outputs', group: 'Ins/Outs' },
  { id: 2, name: 'Send/Return L', group: 'Ins/Outs' },
  { id: 3, name: 'Send/Return R', group: 'Ins/Outs' },
  { id: 6, name: 'Digital Output', group: 'Ins/Outs' },
  { id: 7, name: 'Sample Rate', group: 'Ins/Outs' },
  { id: 30, name: 'In-Z', group: 'Ins/Outs' },
  { id: 127, name: 'In-Z Auto', group: 'Ins/Outs' },
  { id: 31, name: 'Gtr In Pad', group: 'Ins/Outs' },
  { id: 134, name: 'Guitar Pad', group: 'Ins/Outs' },
  { id: 80, name: 'Input Level', group: 'Ins/Outs' },
  { id: 94, name: 'Output Level', group: 'Ins/Outs' },
  { id: 118, name: 'Amp Out Source', group: 'Ins/Outs' },
  { id: 119, name: 'Main Out Level', group: 'Ins/Outs' },
  { id: 133, name: 'Trails', group: 'Ins/Outs' },
  { id: 136, name: 'Link Dual Cabs', group: 'Ins/Outs' },
  { id: 81, name: 'Bypass Type', group: 'Ins/Outs' },
  // MIDI/Tempo
  { id: 9, name: 'MIDI Base Channel', group: 'MIDI/Tempo', kind: { t: 'midiChannel' } },
  { id: 10, name: 'MIDI Thru', group: 'MIDI/Tempo', kind: { t: 'bool' } },
  { id: 11, name: 'MIDI Over USB', group: 'MIDI/Tempo', kind: { t: 'bool' } },
  { id: 12, name: 'MIDI PC Rx', group: 'MIDI/Tempo', kind: { t: 'enum', options: ROUTE } },
  { id: 77, name: 'MIDI PC Tx', group: 'MIDI/Tempo', kind: { t: 'enum', options: ROUTE } },
  { id: 13, name: 'Receive MIDI Clock', group: 'MIDI/Tempo', kind: { t: 'enum', options: ROUTE } },
  { id: 76, name: 'Send MIDI Clock', group: 'MIDI/Tempo', kind: { t: 'enum', options: ROUTE } },
  { id: 135, name: 'Snapshot CC Send', group: 'MIDI/Tempo' },
  { id: 14, name: 'Tempo Select', group: 'MIDI/Tempo' },
  { id: 15, name: 'Global BPM', group: 'MIDI/Tempo', kind: { t: 'float', min: 30, max: 240, step: 0.1, unit: 'BPM' } },
  { id: 16, name: 'Preset BPM', group: 'MIDI/Tempo', kind: { t: 'float', min: 30, max: 240, step: 0.1, unit: 'BPM' }, get note() { return tr('o BPM do preset carregado', 'the BPM of the loaded preset') } },
  { id: 64, name: 'Clock Source', group: 'MIDI/Tempo' },
  { id: 65, name: 'Tap Tempo Pitch', group: 'MIDI/Tempo' },
  { id: 86, name: 'Tuner Reference', group: 'MIDI/Tempo', kind: { t: 'float', min: 425, max: 455, step: 1, unit: 'Hz' }, get note() { return tr('sem nome na tabela do firmware; 440 Hz no padrão', 'no name in the firmware table; 440 Hz by default') } },
  // Footswitches
  { id: 17, name: 'Stomp Select', group: 'Footswitches' },
  { id: 18, name: 'Preset Mode Switches', group: 'Footswitches' },
  { id: 19, name: 'Stomp Mode Switches', group: 'Footswitches' },
  { id: 67, name: 'Snapshot Mode Switches', group: 'Footswitches' },
  { id: 20, name: 'Up/Down Switches', group: 'Footswitches' },
  { id: 117, name: 'Up/Down Swap', group: 'Footswitches' },
  { id: 73, name: 'Snapshot Edits', group: 'Footswitches' },
  { id: 84, name: 'Snapshot Lock', group: 'Footswitches' },
  { id: 103, name: 'Reselect Snapshot', group: 'Footswitches' },
  { id: 97, name: 'FS3 Function', group: 'Footswitches' },
  { id: 98, name: 'FS4 Function', group: 'Footswitches' },
  { id: 99, name: 'FS5 Function', group: 'Footswitches' },
  { id: 129, name: 'TAP Function', group: 'Footswitches' },
  { id: 124, name: 'Stomp BlockSel', group: 'Footswitches' },
  // EXP Pedals
  { id: 95, name: 'EXP/FS Tip', group: 'EXP Pedals' },
  { id: 96, name: 'EXP/FS Ring', group: 'EXP Pedals' },
  { id: 68, name: 'Tip Polarity', group: 'EXP Pedals' },
  { id: 69, name: 'Ring Polarity', group: 'EXP Pedals' },
  { id: 66, name: 'EXP 1 Pedal Position', group: 'EXP Pedals' },
  { id: 71, name: 'EXP 2 Pedal Position', group: 'EXP Pedals' },
  { id: 82, name: 'EXP1 Jack', group: 'EXP Pedals' },
  { id: 83, name: 'EXP2 Jack', group: 'EXP Pedals' },
  { id: 75, name: 'EXP 2/EXT AMP', group: 'EXP Pedals' },
  // Preferences
  { id: 27, name: 'Preset Numbering', group: 'Preferences' },
  { id: 26, name: 'Tap Tempo LED', group: 'Preferences', kind: { t: 'bool' } },
  { id: 25, name: 'LED Ring Brightness', group: 'Preferences' },
  // Displays
  { id: 22, name: 'Main LCD Brightness', group: 'Displays' },
  { id: 23, name: 'Scribble LCD Select', group: 'Displays' },
  { id: 24, name: 'Scribble LCD Contrast', group: 'Displays' },
  // Variax
  { id: 33, name: 'Variax Settings', group: 'Variax', kind: { t: 'bool', off: 'Per Preset', on: 'Global' } },
  { id: 34, name: 'Global Model', group: 'Variax' },
  { id: 35, name: 'Global Volume Knob', group: 'Variax' },
  { id: 36, name: 'Global Tone Knob', group: 'Variax' },
  { id: 37, name: 'Global Lock Control', group: 'Variax' },
  { id: 38, name: 'Global Tuning', group: 'Variax' },
]

/** The value to send for v, keeping the MessagePack type of what the unit holds (prev). */
export function typedGlobal(prev: MP, v: number | boolean): MP {
  if (typeof prev === 'boolean') return !!v
  if (prev instanceof F32) return new F32(Number(v))
  return Math.round(Number(v))
}

export function globalNumber(v: MP): number | boolean | null {
  if (typeof v === 'boolean' || typeof v === 'number') return v
  if (v instanceof F32) return v.value
  return null
}
