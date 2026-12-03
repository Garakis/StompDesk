// The l6-helix preset blob: fixstr magic, a str16 table of 12 u32 LE offsets, then one
// MessagePack map of sections. Port of decode_preset / raw_sections / encode_preset in
// HXtra's tools/hx_ctl.py (GPL-3.0). Unchanged sections are copied byte for byte, because
// the unit writes some ints wider than MessagePack needs.

import { Reader, Str, encode, same, clone, get, num, F32, F64, type MP } from './msgpack'
import { tr } from '../i18n'

const SECTION_ORDER = [0, 1, 3, 4, 2, 5, 6, 7, 10]
export const PATH_A_SLOTS = [1, 2, 3, 4, 5, 6, 7, 8]
export const PATH_B_SLOTS = [11, 12, 13, 14, 15, 16, 17, 18]
export const EMPTY_TYPE = 8
export const BLOCK_TYPE = 6
/** The looper: a slot of its own kind, {8 model, 9 22, 10 on, 7 {2 4, 3 4, 4 knobs}}, with no key 24 (checked on a unit). */
export const LOOPER_TYPE = 7

export interface Preset {
  magic: MP
  sections: Map<MP, MP>
  raw: Map<MP, { value: MP; bytes: Uint8Array }>
}

export function decodePreset(blob: Uint8Array): Preset {
  const r = new Reader(blob)
  const magic = r.read()
  r.read()                                   // offset table: recomputed on encode
  const at = r.pos
  if ((blob[at] & 0xf0) !== 0x80) throw new Error(tr('mapa do preset não é um fixmap', 'preset map is not a fixmap'))
  const n = blob[at] & 0x0f
  r.pos = at + 1
  const sections = new Map<MP, MP>()
  const raw = new Map<MP, { value: MP; bytes: Uint8Array }>()
  for (let i = 0; i < n; i++) {
    const k = r.read()
    const a = r.pos
    const v = r.read()
    sections.set(k, v)
    raw.set(k, { value: clone(v), bytes: blob.slice(a, r.pos) })
  }
  if (!(magic instanceof Str) || !magic.text.startsWith('l6-helix')) throw new Error(tr('não é um preset l6-helix', 'not an l6-helix preset'))
  if (r.pos !== blob.length) throw new Error(tr('bytes sobrando depois do mapa do preset', 'leftover bytes after the preset map'))
  return { magic, sections, raw }
}

export function encodePreset(p: Preset): Uint8Array {
  const head = encode(p.magic)
  const tableLen = 48
  const tableHdr = new Uint8Array([0xda, 0, tableLen])     // str16, as the unit writes it
  const mapOff = head.length + tableHdr.length + tableLen
  if (p.sections.size > 15) throw new Error(tr('seções demais', 'too many sections'))
  const parts: Uint8Array[] = [new Uint8Array([0x80 | p.sections.size])]
  let len = 1
  const offs = new Map<number, number>()
  for (const [k, v] of p.sections) {
    offs.set(num(k)!, mapOff + len)
    const r = p.raw.get(k)
    const vb = r && same(r.value, v) ? r.bytes : encode(v)
    const kb = encode(k)
    parts.push(kb, vb)
    len += kb.length + vb.length
  }
  const end = mapOff + len
  const wordsList = [mapOff, ...SECTION_ORDER.map(k => offs.get(k) ?? end), end, end]
  const table = new Uint8Array(48)
  const dv = new DataView(table.buffer)
  wordsList.forEach((w, i) => dv.setUint32(4 * i, w, true))
  const out = new Uint8Array(mapOff + len)
  out.set(head, 0); out.set(tableHdr, head.length); out.set(table, head.length + 3)
  let o = mapOff
  for (const b of parts) { out.set(b, o); o += b.length }
  return out
}

export function blockList(p: Preset): MP[] {
  const s0 = p.sections.get(0)
  const list = s0 instanceof Map ? s0.get(22) : undefined
  if (!Array.isArray(list)) throw new Error(tr('preset sem lista de blocos (seção 0, chave 22)', 'preset without a block list (section 0, key 22)'))
  return list
}

export type ParamValue = number | boolean | F32 | F64

export interface Block {
  index: number            // position in preset[0][22]
  path: 0 | 1
  slot: number             // 0..7
  empty: boolean
  modelId?: number
  cabId?: number
  /** Amp+cab in one block (descriptor key 23): the cab's knobs are in body[12]. */
  paired?: boolean
  /** A looper slot (key 19 = 7): model in body[8], knobs in body[7]. Editing it on the unit is not checked yet. */
  looper?: boolean
  kind?: number
  enabled?: boolean
  params: MP[]
  cabParams: MP[]
}

export function readBlocks(p: Preset): Block[] {
  const list = blockList(p)
  const out: Block[] = []
  for (const [path, idxs] of [[0, PATH_A_SLOTS], [1, PATH_B_SLOTS]] as const) {
    idxs.forEach((i, slot) => {
      const e = list[i]
      const type = get(e, 19)
      const body = get(e, 20)
      if (type === EMPTY_TYPE || !(body instanceof Map)) {
        out.push({ index: i, path, slot, empty: true, params: [], cabParams: [] })
        return
      }
      if (type === LOOPER_TYPE) {
        const vals = get(body.get(7) ?? null, 4)
        out.push({
          index: i, path, slot, empty: false, looper: true,
          modelId: num(body.get(8)),
          kind: num(body.get(9)),
          enabled: body.get(10) === true,
          params: Array.isArray(vals) ? vals : [],
          cabParams: [],
        })
        return
      }
      const m = body.get(24)
      const vals = get(body.get(11) ?? null, 4)
      const cabVals = get(body.get(12) ?? null, 4)
      out.push({
        index: i, path, slot, empty: false,
        modelId: num(get(m, 25)),
        cabId: num(get(m, 26)),
        paired: get(m, 23) === true,
        kind: num(body.get(9)),
        enabled: body.get(10) === true,
        params: Array.isArray(vals) ? vals : [],
        cabParams: Array.isArray(cabVals) ? cabVals : [],
      })
    })
  }
  return out
}

/** Whether path B is in use: any block there. */
export function hasPathB(blocks: Block[]) {
  return blocks.some(b => b.path === 1 && !b.empty)
}

function body(p: Preset, index: number): Map<MP, MP> {
  const e = blockList(p)[index]
  const b = get(e, 20)
  if (!(b instanceof Map)) throw new Error(tr('slot vazio', 'empty slot'))
  return b
}

export function setEnabled(p: Preset, index: number, on: boolean) {
  body(p, index).set(10, on)
}

/** Set one knob, keeping the value's MessagePack type: the unit drops a block whose knob changes type. */
export function setParam(p: Preset, index: number, k: number, value: number | boolean, sub: 0 | 1 = 0) {
  const vals = get(body(p, index).get(sub === 1 ? 12 : 11) ?? null, 4)
  if (!Array.isArray(vals) || k >= vals.length) throw new Error(tr('parâmetro inexistente', 'nonexistent parameter'))
  vals[k] = typedParam(vals[k], value)
}

export function clearSlot(p: Preset, index: number) {
  blockList(p)[index] = new Map<MP, MP>([[19, EMPTY_TYPE], [20, null]])
}

/** Copy a block into an empty slot (same path or the other). The HX Stomp's two paths share 8 positions. */
export function copyBlock(p: Preset, from: number, to: number) {
  const list = blockList(p)
  list[to] = clone(list[from])
}

export function slotFree(blocks: Block[], path: 0 | 1, slot: number) {
  const other = blocks.find(b => b.path !== path && b.slot === slot)
  return !other || other.empty
}

export function paramKind(v: MP): 'float' | 'int' | 'bool' | 'other' {
  if (v instanceof F32 || v instanceof F64) return 'float'
  if (typeof v === 'boolean') return 'bool'
  if (typeof v === 'number' || typeof v === 'bigint') return 'int'
  return 'other'
}

export function paramNumber(v: MP): number {
  if (v instanceof F32 || v instanceof F64) return v.value
  if (typeof v === 'boolean') return v ? 1 : 0
  return num(v) ?? 0
}

/** A knob's new value with the MessagePack type the unit already stores for it. */
export function typedParam(old: MP, value: number | boolean): MP {
  if (old instanceof F32) return new F32(Number(value))
  if (old instanceof F64) return new F64(Number(value))
  if (typeof old === 'boolean') return Boolean(value)
  return Math.round(Number(value))
}

/** Put a slot entry ({19, 20}) the unit answered with into the preset. */
export function putEntry(p: Preset, index: number, entry: MP) {
  blockList(p)[index] = entry
}

/** Controller sources on an HX Stomp, by the ordinal the preset and command 0x25 use (tonepush, checked here). */
export const CONTROL_SOURCES: readonly string[] = ['Nenhum', 'EXP 1', 'EXP 2', 'FS1', 'FS2', 'FS3', 'FS4', 'FS5', 'MIDI CC', 'Snapshots']
// source 0 reads in the current language whenever it is used
Object.defineProperty(CONTROL_SOURCES, 0, { get: () => tr('Nenhum', 'None'), enumerable: true })
export const SRC_MIDI = 8

export interface ControllerAssignment {
  source: number
  block: number
  sub: number          // 0 the model, 1 the cab of an amp+cab block
  param: number
  min: MP
  max: MP
  cc?: number          // under MIDI CC, key 1 is the CC number
  setting: boolean     // key 41: a model setting (a cab's Mic), not a parameter
  slot: number         // key 0: the controller's slot; snapshots keep their values by it
}

/**
 * The parameter assignments: top-level section 4 is an array indexed by source, each a list of
 * {0: place, 1: {0 source, 1 kind or CC, 2 min, 3 max, 5 block, 6 {28 sub, 29 parameter, 41 setting}}}.
 * Inside 6 the parameter is key 29 and the sub-address 28, the other way round from the request.
 * Bypasses an expression pedal drives (key 6 absent) are left out.
 */
export function readControllers(p: Preset): ControllerAssignment[] {
  const t = p.sections.get(4)
  const out: ControllerAssignment[] = []
  if (!Array.isArray(t)) return out
  t.forEach((list, source) => {
    if (!Array.isArray(list)) return
    for (const it of list) {
      const a = get(it, 1)
      const tgt = get(a ?? null, 6)
      if (!(a instanceof Map) || !(tgt instanceof Map)) continue
      out.push({
        source, block: num(a.get(5)) ?? -1, sub: num(tgt.get(28)) ?? 0, param: num(tgt.get(29)) ?? 0,
        min: a.get(2) ?? null, max: a.get(3) ?? null,
        cc: source === SRC_MIDI ? num(a.get(1)) : undefined, setting: tgt.get(41) === true,
        slot: num(get(it, 0)) ?? -1,
      })
    }
  })
  return out
}

export const SRC_SNAPSHOTS = 9

/**
 * A block's bypass under a controller (section 4, an entry without a parameter target): what HX Edit
 * writes with 0x25 {0x62 block, 0x5f 5, 0x60 300, 0x4a source, 0x47 CC} (checked on a unit, 2026-12-02:
 * the entry reads {0 source, 1 CC, 4 2, 5 block, 9 5, 10 300, 11 true}). HXtra's virtual footswitches
 * FS6..FS10 are this with MIDI CC 20..24.
 */
export interface BypassController { block: number; source: number; cc?: number }
export function readBypassControllers(p: Preset): BypassController[] {
  const t = p.sections.get(4)
  const out: BypassController[] = []
  if (!Array.isArray(t)) return out
  t.forEach((list, source) => {
    if (!Array.isArray(list)) return
    for (const it of list) {
      const a = get(it, 1)
      if (!(a instanceof Map) || a.get(6) instanceof Map || a.get(10) !== 300) continue
      out.push({ block: num(a.get(5)) ?? -1, source, cc: source === SRC_MIDI ? num(a.get(1)) : undefined })
    }
  })
  return out
}
/** HXtra's FS6..FS10 as MIDI CC 20..24: footswitch index 5..9 <-> CC. */
export const VIRTUAL_FS_CC = (fs: number) => fs + 15
export const ccToVirtualFs = (cc?: number) => (cc !== undefined && cc >= 20 && cc <= 24 ? cc - 15 : undefined)

/**
 * One snapshot as the preset keeps it, section 10 key 10 (checked on a unit's preset):
 * 4 name, 12 LED colour, 5 tempo, 3 [20 x [?, on]] each block position's bypass,
 * 2 [[?, controller slot, value]] the values of controlled parameters (slot = section 4's key 0).
 */
export interface SnapshotInfo {
  index: number
  name: string
  led: number
  tempo: number | null
  /** Indexed like preset[0][22]; null where the snapshot has no entry. */
  enabled: (boolean | null)[]
  /** Controller slot -> value in this snapshot. */
  values: Map<number, MP>
}

export function readSnapshots(p: Preset): SnapshotInfo[] {
  const recs = get(p.sections.get(10) ?? null, 10)
  if (!Array.isArray(recs)) return []
  return recs.map((r, index) => {
    const name = get(r, 4)
    const tempo = get(r, 5)
    const by = get(r, 3)
    const vals = get(r, 2)
    const values = new Map<number, MP>()
    if (Array.isArray(vals)) for (const v of vals) if (Array.isArray(v) && typeof v[1] === 'number' && v[1] !== 64) values.set(v[1], v[2] ?? null)
    return {
      index,
      name: (name instanceof Str ? new TextDecoder().decode(name.bytes) : typeof name === 'string' ? name : '').replace(/\0.*$/s, ''),
      led: num(get(r, 12)) ?? 0,
      tempo: tempo instanceof F32 || tempo instanceof F64 ? tempo.value : typeof tempo === 'number' ? tempo : null,
      enabled: Array.isArray(by) ? by.map(e => (Array.isArray(e) && typeof e[1] === 'boolean' ? e[1] : null)) : [],
      values,
    }
  })
}

/**
 * Where path B leaves and comes back, and the split / join settings. Slot 10 holds the split
 * (body key 15) and slot 19 the join (key 17): {8 model, 13 attach, 10 enabled, 7 {4 values}}.
 * `attach` is the slot the junction sits before, 1..9 (9 = before the output); as a position on
 * the row that is attach - 1, so path B's blocks sit at positions split..join-1. Checked on a unit:
 * moving a block from A to B makes the unit set them itself, and writing them through the edit
 * buffer is taken as written.
 */
export interface Junction { which: 'split' | 'join'; attach: number; model?: number; enabled: boolean; values: MP[] }

function junctionBody(p: Preset, which: 'split' | 'join'): Map<MP, MP> | undefined {
  const e = blockList(p)[which === 'split' ? 10 : 19]
  const b = get(get(e, 20), which === 'split' ? 15 : 17)
  return b instanceof Map ? b : undefined
}

export function readJunctions(p: Preset): { split?: Junction; join?: Junction } {
  const one = (which: 'split' | 'join'): Junction | undefined => {
    const b = junctionBody(p, which)
    if (!b) return undefined
    const vals = get(b.get(7), 4)
    return { which, attach: num(b.get(13)) ?? 0, model: num(b.get(8)), enabled: b.get(10) !== false, values: Array.isArray(vals) ? vals : [] }
  }
  return { split: one('split'), join: one('join') }
}

export function setJunctionAttach(p: Preset, which: 'split' | 'join', attach: number) {
  junctionBody(p, which)?.set(13, attach)
}

/**
 * Another kind of split (Y, A/B, crossover, dynamic): the split's model and its knobs at the new
 * model's defaults, in the form the junction keeps them ({2 count, 3 count, 4 values}, as .hlx import
 * writes them and the unit's own presets hold). Written through the edit buffer like the other
 * junction edits.
 */
export function setSplitModel(p: Preset, model: { num: number; params: { def?: number | boolean; valueType?: number }[] }) {
  const b = junctionBody(p, 'split')
  if (!b) return
  const vals: MP[] = model.params.map(q => q.valueType === 2 ? Boolean(q.def) : q.valueType === 0 ? Math.round(Number(q.def ?? 0)) : new F32(Number(q.def ?? 0)))
  b.set(8, model.num)
  b.set(7, new Map<MP, MP>([[2, vals.length], [3, vals.length], [4, vals]]))
}

export function setJunctionParam(p: Preset, which: 'split' | 'join', k: number, value: number | boolean) {
  const vals = get(junctionBody(p, which)?.get(7), 4)
  if (Array.isArray(vals) && k < vals.length) vals[k] = typedParam(vals[k], value)
}

/**
 * The input and output of path A: slot 0 holds the input ({5 source, 7 {4 [Input Gate, Threshold,
 * Decay]}}) and slot 9 the output ({6 destination, 7 {4 [Pan, Level]}}), in the order of the
 * catalog's HelixStomp_AppDSPFlowInput and ..OutputMain (as the .hlx import writes them, checked
 * byte for byte against presets HX Edit wrote). Path B's ends (inside the split and the join) keep no
 * values on the unit, so there is nothing to edit there.
 */
export type EndpointWhich = 'input' | 'output'
export interface Endpoint { which: EndpointWhich; route?: number; values: MP[] }

function endpointBody(p: Preset, which: EndpointWhich): Map<MP, MP> | undefined {
  const b = get(blockList(p)[which === 'input' ? 0 : 9], 20)
  return b instanceof Map ? b : undefined
}

export function readEndpoint(p: Preset, which: EndpointWhich): Endpoint | undefined {
  const b = endpointBody(p, which)
  if (!b) return undefined
  const vals = get(b.get(7), 4)
  return { which, route: num(b.get(which === 'input' ? 5 : 6)), values: Array.isArray(vals) ? vals : [] }
}

export function setEndpointParam(p: Preset, which: EndpointWhich, k: number, value: number | boolean) {
  const vals = get(endpointBody(p, which)?.get(7), 4)
  if (Array.isArray(vals) && k < vals.length) vals[k] = typedParam(vals[k], value)
}

/**
 * Whether a block's bypass follows the snapshots: section 10 key 13 has one flag per slot, false
 * where the block is left out (HX Edit's "Snapshot Bypass" off, the .hlx @no_snapshot_bypass).
 * undefined when the preset has no such list.
 */
export function inSnapshots(p: Preset, index: number): boolean | undefined {
  const l = get(p.sections.get(10) ?? null, 13)
  return Array.isArray(l) && typeof l[index] === 'boolean' ? l[index] as boolean : undefined
}

export function setInSnapshots(p: Preset, index: number, on: boolean) {
  const l = get(p.sections.get(10) ?? null, 13)
  if (Array.isArray(l) && typeof l[index] === 'boolean') l[index] = on
}
