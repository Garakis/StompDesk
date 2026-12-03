// A .hlx (HX Edit's preset file) turned into the unit's own document, the reverse of hlx.ts.
//
// Built field by field the way the unit stores what HX Edit sends when it imports the same file: the
// rules were checked against presets that exist both ways (the .hlx and the document the unit kept
// after HX Edit imported it). Anything the rules don't cover (a standalone cab, the looper, an FX
// loop, a second DSP) is refused rather than guessed: a wrong document can wedge the unit.

import type { Catalog, ModelDef, ParamDef } from './catalog'
import { F32, Str, type MP } from './msgpack'
import { encodePreset, PATH_A_SLOTS, PATH_B_SLOTS } from './preset'
import { tr } from '../i18n'

type Json = null | boolean | number | string | Json[] | { [k: string]: Json }
type Obj = { [k: string]: Json }

export class HlxError extends Error {}

const M = (...kv: [MP, MP][]) => new Map<MP, MP>(kv)
const isObj = (v: Json | undefined): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)
const values = (vals: MP[]) => M([2, vals.length], [3, vals.length], [4, vals])

/** A value in the type the unit keeps for that knob: valueType 0 int, 1 float32, 2 bool. */
function typed(p: ParamDef | undefined, v: Json | undefined): MP {
  const def = p?.def as Json | undefined
  const x = v ?? def ?? 0
  if (p?.valueType === 2 || typeof x === 'boolean') return typeof x === 'boolean' ? x : x !== 0
  if (p?.valueType === 0) return Math.round(Number(x))
  return f32(Number(x))
}

const f32 = (x: number) => new F32(Number.isFinite(x) ? x : 0)

function bySymbol(cat: Catalog) {
  const map = new Map<string, ModelDef>()
  for (const m of Object.values(cat.models)) {
    map.set(m.symbol, m)
    if (m.base && !map.has(m.base)) map.set(m.base, m)
  }
  return map
}

/** The firmware model for a file's @model and @stereo. */
function modelFor(cat: Catalog, sym: Map<string, ModelDef>, node: Obj): ModelDef {
  const id = String(node['@model'] ?? '')
  const exact = sym.get(id)
  if (exact && exact.symbol === id && !exact.variants) return exact
  const want = node['@stereo'] === true ? 'Stereo' : 'Mono'
  const m = sym.get(id + want) ?? sym.get(id + (want === 'Mono' ? 'Stereo' : 'Mono')) ?? exact
  if (!m) throw new HlxError(tr(`modelo desconhecido: ${id}`, `unknown model: ${id}`))
  return m
}

/**
 * HX Edit's @type to the unit's engine class (body key 9), for the kinds checked on a unit: 1 effect,
 * 8 delay and reverb, 9 FX Loop, 15 legacy cab, 17 amp, 18 amp with a legacy cab, 19 and 20 IR,
 * 31 cab, 32 dual cab, 33 amp with a cab. The looper is a slot of its own (see looperSlot).
 */
function engineFor(node: Obj, m: ModelDef, cab?: ModelDef): number {
  const t = node['@type']
  const refuse = (pt: string, en: string) => new HlxError(tr(`${m.name}: ${pt}`, `${m.name}: ${en}`))
  // dual cab (@type 4): the block is cab A, its @cab node cab B. Built on a unit with 0x28 (23 true,
  // 25 and 26 the two cabs): class 32, each half's nine knobs. Two legacy cabs (in HX Stomp factory presets)
  // were refused by 0x28 (-306), so their layout is unknown and they stay refused.
  if (t === 4) {
    if (!cab) throw refuse('cab duplo sem o segundo cab (@cab)', 'dual cab without its second cab (@cab)')
    if (isLegacyCab(m) || isLegacyCab(cab)) throw refuse('cab duplo de cabs antigos (Legacy) ainda não é importado: a pedaleira recusou montar esse bloco pelo editor (erro -306) e o formato dele não foi conferido', 'a dual cab of legacy cabs cannot be imported yet: the unit refused to build it from the editor (error -306) and its layout has not been checked')
    return 32
  }
  if (cab && !isLegacyCab(cab) && isDualHalf(cab)) throw refuse('amp com cab duplo ainda não é importado (o formato na pedaleira não foi conferido)', 'an amp with a dual cab cannot be imported yet (its layout on the unit has not been checked)')
  if (t === 3 || (t === 1 && cab)) return cab && isLegacyCab(cab) ? 18 : 33
  if (t === 1) return 17
  // FX Loop: @type 7 with @trails like a delay, but class 9 on the unit (checked: presets 109, 110, 116, 118)
  if (t === 7) return m.group === 'Send/Return' ? 9 : 8
  if (t === 5) return /2048/.test(m.symbol) ? 20 : 19
  if (t === 0 && m.group !== 'Cab' && m.group !== 'Send/Return') return 1
  if (t === 2 && !cab && isLegacyCab(m)) return 15
  // a single cab of the new engine (3.50 on): class 31, its seven knobs, no second cab. Checked on a
  // unit against the same presets in HX Edit's .hls (1x15 Ampeg B-15, 4x12 Mandarin EM).
  if (t === 2 && !cab && /^HD2_CabMicIr_/.test(m.symbol) && !isDualHalf(m)) return 31
  throw new HlxError(tr(`${m.name}: esse tipo de bloco (@type ${String(t)}) ainda não é importado`, `${m.name}: this block type (@type ${String(t)}) cannot be imported yet`))
}

/** A cab of the engine before 3.50 (HD2_Cab*, no mic IR). */
const isLegacyCab = (m: ModelDef) => /^HD2_Cab(?!MicIr)/.test(m.symbol)
/** A half of a dual cab: the mic-IR cabs with Pan and Delay. */
const isDualHalf = (m: ModelDef) => /^HD2_CabMicIr_/.test(m.symbol) && m.params.some(p => p.id === 'Pan')

/** The four knobs a unit keeps for a looper (Helix.sym lists six more it does not store). */
const LOOPER_KNOBS = ['Playback', 'Overdub', 'lowCut', 'highCut']
const isLooper = (m: ModelDef) => /^HD2_Looper/.test(m.symbol)

/**
 * The knobs plus one value the unit keeps after them, with key 3 one less than the count: the trails
 * of a delay, reverb or FX Loop, the @mic of a legacy cab (checked on a unit: 0x28 built a 4x12
 * Greenback 20 alone, class 15, and with a Brit Plexi, class 18, the cab's in key 12, same layout).
 */
function withTail(vals: MP[], tail: MP) {
  const all = [...vals, tail]
  return M([2, all.length], [3, all.length - 1], [4, all])
}
const legacyCabValues = (cab: ModelDef, n: Obj) => withTail(knobValues(cab, n), Math.round(Number(n['@mic'] ?? 5)))

/** Knob values in the order the unit stores them. */
function knobValues(m: ModelDef, node: Obj, skip: (id: string) => boolean = () => false) {
  return m.params.filter(p => p.id !== 'IrData' && !skip(p.id)).map(p => typed(p, node[p.id]))
}

export interface ImportResult { doc: Uint8Array; name: string; notes: string[] }

/** `firmware` is the unit's own version (section 7 key 35): it keeps its own, not the file's. */
export function fromHlx(file: Obj, cat: Catalog, firmware = 0x03800000): ImportResult {
  const notes: string[] = []
  const data = file.data
  if (!isObj(data) || !isObj(data.tone)) throw new HlxError(tr('não é um arquivo .hlx (falta data.tone)', 'not a .hlx file (data.tone is missing)'))
  const tone = data.tone
  const dsp0 = isObj(tone.dsp0) ? tone.dsp0 : {}
  if (isObj(tone.dsp1) && Object.keys(tone.dsp1).length) throw new HlxError(tr('preset de duas DSPs (Helix): a HX Stomp tem uma só', 'two-DSP preset (Helix): the HX Stomp has only one'))
  const name = String(isObj(data.meta) ? data.meta.name ?? '' : '').trim().slice(0, 16) || 'Imported'
  const sym = bySymbol(cat)
  const endpoint = (s: string) => { const m = sym.get(s); if (!m) throw new HlxError(tr(`o catálogo não tem ${s}`, `the catalog has no ${s}`)); return m }

  // Slots: 0 input, 1..8 path A, 9 output, 10 split (+ input B), 11..18 path B, 19 join (+ output B).
  const slots: MP[] = Array.from({ length: 20 }, () => M([19, 8], [20, null]))
  const slotOf = new Map<string, number>()             // blockN / cabN / endpoint -> slot
  const modelAt = new Map<number, { m: ModelDef; cab?: ModelDef }>()
  const blocks = Object.entries(dsp0).filter(([k, v]) => /^block\d+$/.test(k) && isObj(v)) as [string, Obj][]
  for (const [key, node] of blocks) {
    const path = node['@path'] === 1 ? 1 : 0
    const pos = Number(node['@position'] ?? -1)
    if (!(pos >= 0 && pos < 8)) throw new HlxError(tr(`${key}: posição ${String(node['@position'])} fora do caminho`, `${key}: position ${String(node['@position'])} is outside the path`))
    const slot = (path ? PATH_B_SLOTS : PATH_A_SLOTS)[pos]
    if (slotOf.has(key) || [...slotOf.values()].includes(slot)) throw new HlxError(tr(`dois blocos na posição ${pos + 1} do caminho ${path ? 'B' : 'A'}`, `two blocks at position ${pos + 1} of path ${path ? 'B' : 'A'}`))
    const m = modelFor(cat, sym, node)
    const cabKey = typeof node['@cab'] === 'string' ? node['@cab'] : undefined
    const cabNode = cabKey && isObj(dsp0[cabKey]) ? dsp0[cabKey] as Obj : undefined
    const cab = cabNode ? modelFor(cat, sym, cabNode) : undefined
    if (isLooper(m)) {
      // the looper is a slot of its own kind (key 19 = 7), like a junction: {8 model, 9 22, 10 on, 7 knobs}.
      // Built on a unit with 0x28 (1 Switch Looper): Playback, Overdub, lowCut, highCut.
      if (node['@type'] !== 6) throw new HlxError(tr(`${m.name}: @type ${String(node['@type'])} inesperado para um looper`, `${m.name}: unexpected @type ${String(node['@type'])} for a looper`))
      const lp = LOOPER_KNOBS.map(id => typed(m.params.find(p => p.id === id), node[id]))
      slots[slot] = M([19, 7], [20, M([8, m.num], [9, 22], [10, node['@enabled'] !== false], [7, values(lp)])])
      slotOf.set(key, slot)
      modelAt.set(slot, { m })
      continue
    }
    const engine = engineFor(node, m, cab)
    const vals = knobValues(m, node)
    const trails = engine === 8 || engine === 9
    const knobs = trails ? withTail(vals, node['@trails'] === true) : engine === 15 ? legacyCabValues(m, node) : values(vals)
    const body = M(
      [24, M([23, !!cab], [25, m.num], [26, cab ? cab.num : -1])],
      [9, engine], [10, node['@enabled'] !== false],
      [11, knobs],
    )
    if (engine === 19 || engine === 20) body.set(27, Str.of(String(node['@uuid'] ?? '')))
    else body.set(12, cab && cabNode ? (engine === 18 ? legacyCabValues(cab, cabNode) : values(knobValues(cab, cabNode))) : values([]))
    slots[slot] = M([19, 6], [20, body])
    slotOf.set(key, slot)
    if (cabKey) slotOf.set(cabKey, slot)
    modelAt.set(slot, { m, cab })
  }

  const pathB = PATH_B_SLOTS.some(s => modelAt.has(s))
  const node = (k: string) => (isObj(dsp0[k]) ? dsp0[k] as Obj : {})
  const inputM = endpoint('HelixStomp_AppDSPFlowInput')
  const main = endpoint('HelixStomp_AppDSPFlowOutputMain')
  const pick = (m: ModelDef, n: Obj, ids: string[]) => ids.map(id => typed(m.params.find(p => p.id === id), n[id]))
  slots[0] = M([19, 0], [20, M([5, Number(node('inputA')['@input'] ?? 1)], [7, values(pick(inputM, node('inputA'), ['noiseGate', 'threshold', 'decay']))])])
  slots[9] = M([19, 1], [20, M([6, Number(node('outputA')['@output'] ?? 1)], [7, values(pick(main, node('outputA'), ['pan', 'gain']))])])
  const junction = (k: 'split' | 'join', fallback: string) => {
    const n = node(k)
    const m = sym.get(String(n['@model'] ?? fallback)) ?? endpoint(fallback)
    return M([8, m.num], [13, Number(n['@position'] ?? (k === 'split' ? 0 : 8)) + 1], [10, n['@enabled'] !== false], [7, values(knobValues(m, n))])
  }
  slots[10] = M([19, 2], [20, M([14, M([5, Number(node('inputB')['@input'] ?? 0)], [7, values([])])], [15, junction('split', 'HD2_AppDSPFlowSplitY')], [18, pathB])])
  slots[19] = M([19, 3], [20, M([16, M([6, Number(node('outputB')['@output'] ?? 0)], [7, values([])])], [17, junction('join', 'HD2_AppDSPFlowJoin')], [18, pathB])])
  slotOf.set('inputA', 0); slotOf.set('outputA', 9); slotOf.set('split', 10); slotOf.set('join', 19)

  // Which knob a file's (node, parameter id) is: the slot, the sub-address (1 = the amp's cab) and its index.
  const where = (nodeKey: string, id: string): { slot: number; sub: number; param: number } | null => {
    const slot = slotOf.get(nodeKey)
    if (slot === undefined) return null
    const sub = nodeKey.startsWith('cab') ? 1 : 0
    const at = modelAt.get(slot)
    const m = sub ? at?.cab : at?.m ?? (slot === 0 ? inputM : slot === 9 ? main : sym.get(String(node(nodeKey)['@model'] ?? '')))
    const param = m?.params.findIndex(p => p.id === id) ?? -1
    return param >= 0 ? { slot, sub, param } : null
  }

  // Controllers, numbered by source and then chain order; the snapshots keep their values by that number.
  const ctlBySource: (MP[] | null)[] = Array(10).fill(null)
  const ctlSlot = new Map<string, number>()
  const fsParams: { fs: number; entry: Map<MP, MP>; primary: boolean }[] = []
  let nctl = 0
  const ctl = isObj(tone.controller) && isObj(tone.controller.dsp0) ? tone.controller.dsp0 : {}
  const found: { nodeKey: string; id: string; c: Obj; w: { slot: number; sub: number; param: number }; source: number }[] = []
  for (const [nodeKey, perParam] of Object.entries(ctl)) {
    if (!isObj(perParam)) continue
    for (const [id, c] of Object.entries(perParam)) {
      if (!isObj(c)) continue
      const w = where(nodeKey, id)
      const source = Number(c['@controller'] ?? 0)
      if (!w || !(source >= 1 && source <= 9)) { notes.push(tr(`controlador de ${nodeKey}.${id} ignorado`, `controller of ${nodeKey}.${id} ignored`)); continue }
      found.push({ nodeKey, id, c, w, source })
    }
  }
  found.sort((a, b) => a.source - b.source || a.w.slot - b.w.slot || a.w.sub - b.w.sub || a.w.param - b.w.param)
  {
    for (const { nodeKey, id, c, w, source } of found) {
      const at = modelAt.get(w.slot)
      const pdef = (w.sub ? at?.cab : at?.m)?.params[w.param]
      const slotNo = nctl++
      const a = M([0, source], [1, source === 8 ? Number(c['@cc'] ?? 0) : 4], [2, typed(pdef, c['@min'])], [3, typed(pdef, c['@max'])],
        [4, 0], [5, w.slot], [6, M([28, w.sub], [29, w.param], [41, false])], [7, 0], [13, c['@snapshot_disable'] === true])
      ;(ctlBySource[source] ??= []).push(M([0, slotNo], [1, a]))
      ctlSlot.set(`${nodeKey}\0${id}`, slotNo)
      if (source >= 3 && source <= 7) fsParams.push({ fs: source - 3, primary: c['@fs_primary'] === true, entry: fsEntry(c, M([0, 2], [5, Str.of(String(c['@fs_label'] ?? id) + '\0')], [6, Number(c['@fs_ledcolor'] ?? 0)], [7, c['@fs_enabled'] === true], [8, w.slot], [2, 0], [9, M([28, w.sub], [29, w.param], [41, false])])) })
    }
  }

  // Footswitches: a block's bypass from "footswitch", a parameter's from its controller entry.
  const perSwitch: { primary: boolean; entry: Map<MP, MP> }[][] = [[], [], [], [], []]
  const fsNodes = isObj(tone.footswitch) && isObj(tone.footswitch.dsp0) ? tone.footswitch.dsp0 : {}
  for (const [nodeKey, f] of Object.entries(fsNodes)) {
    if (!isObj(f)) continue
    const slot = slotOf.get(nodeKey)
    const fs = Number(f['@fs_index'] ?? 0) - 1
    if (slot === undefined || !(fs >= 0 && fs < 5)) { notes.push(tr(`footswitch de ${nodeKey} ignorado`, `footswitch of ${nodeKey} ignored`)); continue }
    perSwitch[fs].push({ primary: f['@fs_primary'] === true, entry: fsEntry(f, M([0, 1], [5, Str.of(String(f['@fs_label'] ?? '') + '\0')], [6, Number(f['@fs_ledcolor'] ?? 0)], [7, f['@fs_enabled'] === true], [8, slot], [2, 0])) })
  }
  for (const p of fsParams) perSwitch[p.fs].push(p)
  const fsList: MP[] = perSwitch.map(list => {
    if (!list.length) return null
    const sorted = [...list.filter(x => x.primary), ...list.filter(x => !x.primary)]
    return sorted.map((x, i) => { x.entry.set(10, i); return reorder(x.entry, [10, 11, 12, 13, 14, 15, 16]) })
  })

  // Snapshots (the HX Stomp keeps three).
  const flags = Array.from({ length: 20 }, (_, i) => {
    const key = [...slotOf.entries()].find(([k, s]) => s === i && !k.startsWith('cab'))?.[0]
    return !(key && node(key)['@no_snapshot_bypass'] === true)
  })
  const recs: MP[] = []
  for (let i = 0; i < 3; i++) {
    const s = isObj(tone[`snapshot${i}`]) ? tone[`snapshot${i}`] as Obj : {}
    const on = isObj(s.blocks) && isObj(s.blocks.dsp0) ? s.blocks.dsp0 : {}
    const states = Array.from({ length: 20 }, (_, slot): MP => {
      const key = [...slotOf.entries()].find(([k, v]) => v === slot && /^block/.test(k))?.[0]
      if (key) return [null, on[key] !== undefined ? on[key] === true : node(key)['@enabled'] !== false]
      if (slot === 10) return [null, on.split !== undefined ? on.split === true : true]
      return [null, !(slot === 0 || slot === 9 || slot === 19)]
    })
    const vals: MP[] = []
    const cv = isObj(s.controllers) && isObj(s.controllers.dsp0) ? s.controllers.dsp0 : {}
    for (const [nodeKey, perParam] of Object.entries(cv)) {
      if (!isObj(perParam)) continue
      for (const [id, v] of Object.entries(perParam)) {
        const n = ctlSlot.get(`${nodeKey}\0${id}`)
        if (n === undefined || !isObj(v)) continue
        const w = where(nodeKey, id)!
        const at = modelAt.get(w.slot)
        vals[n] = [v['@fs_enabled'] === true, n, typed((w.sub ? at?.cab : at?.m)?.params[w.param], v['@value'])]
      }
    }
    for (let k = 0; k < 64; k++) if (!vals[k]) vals[k] = k < nctl ? [false, k, null] : [false, 64, null]
    recs.push(M(
      [0, s['@valid'] !== false], [1, Array.from({ length: 13 }, () => [13, false, [0, 0, 0, 0, 0, 0, 0]])], [2, vals], [3, states],
      [4, Str.of(String(s['@name'] ?? `SNAPSHOT ${i + 1}`) + '\0')], [5, f32(Number(s['@tempo'] ?? 120))],
      [12, Number(s['@ledcolor'] ?? 0)], [14, s['@custom_name'] === true],
    ))
  }

  const g = isObj(tone.global) ? tone.global : {}
  const vx = isObj(tone.variax) ? tone.variax : {}
  const num = (v: Json | undefined, d: number) => (typeof v === 'number' ? v : typeof v === 'boolean' ? Number(v) : d)
  const cursor = String(g['@cursor_group'] ?? '')
  const s5 = M(
    [16, f32(num(g['@tempo'], 120))],
    [45, num(vx['@variax_model'], 0)], [46, new F32(num(vx['@variax_toneknob'], -0.1))], [47, new F32(num(vx['@variax_volumeknob'], -0.1))],
    [48, num(vx['@variax_lockctrls'], 0)], [49, vx['@variax_customtuning'] !== false],
    ...[1, 2, 3, 4, 5, 6].map(n => [49 + n, num(vx[`@variax_str${n}tuning`], 0)] as [MP, MP]),
    [56, vx['@variax_magmode'] === true], [30, num(g['@guitarinputZ'], 0)],
    ...[1, 2, 3, 4, 5, 6].map(n => [110 + n, new F32(num(vx[`@variax_str${n}level`], 1))] as [MP, MP]),
    [380, num(g['@PowercabSelect'], 2)], [381, num(g['@DtSelect'], 2)], [252, num(g['@PowercabMode'], 0)], [253, num(g['@PowercabVoicing'], 0)],
    [134, num(g['@guitarpad'], 0)],
  )

  const sections = new Map<MP, MP>([
    [7, M([36, Str.of('P33\0')], [35, firmware], [37, Str.of(String(isObj(data.meta) ? data.meta.build_sha ?? '' : '') + '\0')])],
    [0, M([21, pathB ? 1 : 0], [22, slots])],
    [1, null],
    [3, M([7, num(g['@pedalstate'], 2)], [8, fsList])],
    [4, ctlBySource],
    [2, M([0, Array(13).fill(0)], [1, Array.from({ length: 13 }, () => Array(7).fill(0))])],
    [5, s5],
    [6, M([98, slotOf.get(cursor) ?? 1], [26, 0])],
    [10, M([6, num(g['@current_snapshot'], 0)], [7, 0], [8, nctl], [9, 20], [10, recs], [13, flags])],
  ])
  const irs = tone.irUuidTable
  if (isObj(irs)) sections.set(12, Array.from({ length: 128 }, (_, i) => Str.of(String(irs[String(i).padStart(3, '0')] ?? '') + '\0')))

  // Section 2 is all zeros, which the unit writes wider than MessagePack needs; keep its exact bytes.
  const raw = new Map([[2 as MP, { value: sections.get(2)!, bytes: SECTION_2 }]])
  return { doc: encodePreset({ magic: Str.of('l6-helix\0'), sections, raw }), name, notes }
}

const SECTION_2 = (() => {
  const zeros = (n: number, z: number[]) => Array.from({ length: n }, () => z).flat()
  // key 0: 13 int16 zeros; key 1: 13 arrays of 7 uint8 zeros (cc 00)
  return new Uint8Array([0x82, 0x00, 0x9d, ...zeros(13, [0xd1, 0, 0]), 0x01, 0x9d, ...Array.from({ length: 13 }, () => [0x97, ...zeros(7, [0xcc, 0])]).flat()])
})()

/** The switch fields a .hlx carries for a footswitch entry, around the entry's own key 11. */
function fsEntry(f: Obj, target: Map<MP, MP>) {
  const label = String(f['@fs_customlabel'] ?? '')
  const color = f['@fs_customcolor']
  return M([10, 0], [11, target], [12, f['@fs_momentary'] === true], [13, label !== ''], [14, Str.of(label + '\0')],
    [15, typeof color === 'number'], [16, typeof color === 'number' ? color : 0])
}

function reorder(m: Map<MP, MP>, keys: number[]) {
  return new Map<MP, MP>(keys.filter(k => m.has(k)).map(k => [k, m.get(k)!]))
}
