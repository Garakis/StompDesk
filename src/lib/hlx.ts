// A preset as HX Edit's .hlx file: the symbolic JSON ("L6Preset", version 6) HX Edit imports and exports.
//
// Built from the unit's own document (section 0 key 22 the slots, 3 footswitches, 4 controllers,
// 5 tempo and Variax, 7 firmware, 10 snapshots), with model and knob names from the user's HX Edit
// (Helix.sym: the index is the model number, the parameter list is the order the unit stores values).
// The mapping was read off presets that exist both ways: HX Edit .hlx files the user imported and
// the same presets read back from the unit (see docs/hx-edit-protocol.md). tonepush (MIT) found the
// slot and position arithmetic first.

import type { Catalog, ModelDef } from './catalog'
import { F32, F64, get, num, Str, type MP } from './msgpack'
import { blockList, PATH_A_SLOTS, PATH_B_SLOTS, type Preset } from './preset'
import { tr } from '../i18n'

export const HX_STOMP_DEVICE = 2162694      // 0x00210006, the MIDI identity family and member
export const HX_STOMP_XL_DEVICE = 2162699

type Json = null | boolean | number | string | Json[] | { [k: string]: Json }
type Obj = { [k: string]: Json }

export interface HlxResult { doc: Obj; skipped: string[] }

const plain = (v: MP): Json => {
  if (v instanceof F32 || v instanceof F64) return v.value
  if (v instanceof Str) return v.text.replace(/\0.*$/s, '')
  if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'string' || v === null) return v
  if (typeof v === 'bigint') return Number(v)
  return null
}
const text = (v: MP | undefined) => (v === undefined ? '' : String(plain(v) ?? ''))
const valuesOf = (m: MP | undefined): MP[] => { const v = get(m ?? null, 4); return Array.isArray(v) ? v : [] }

/** The name HX Edit writes: one id for both variants, with @stereo saying which. */
export function hlxModelName(m: ModelDef) {
  return m.base ?? m.symbol
}

/** Delay and reverb (class 8) and the FX Loop (class 9 on a unit, model 141 to 146) keep the trails after their knobs. */
export const hasTrails = (engine: number | undefined, m: ModelDef) => engine === 8 || (engine === 9 && m.group === 'Send/Return')

/** HX Edit's @type, from the slot's engine class (body key 9, see the protocol notes). */
function blockType(engine: number | undefined, m: ModelDef) {
  if (engine === 33 || engine === 18) return 3   // amp with its cab (18: a legacy cab)
  if (engine === 32) return 4           // dual cab
  if (engine === 17 || m.group === 'Amp' || m.group === 'Preamp') return 1
  if (hasTrails(engine, m)) return 7   // delay, reverb (8) and FX Loop (9): the ones with trails
  if (m.symbol.startsWith('HD2_ImpulseResponse')) return 5
  if (m.group === 'Cab') return 2
  return 0
}

function bySymbol(cat: Catalog) {
  const map = new Map<string, ModelDef>()
  for (const m of Object.values(cat.models)) map.set(m.symbol, m)
  return map
}

/** Knob values keyed by parameter id; a value the symbol table doesn't name comes back apart. */
function params(m: ModelDef | undefined, vals: MP[], out: Obj) {
  const extra: MP[] = []
  vals.forEach((v, i) => {
    const p = m?.params[i]
    if (!p || p.id === 'IrData') { extra.push(v); return }
    out[p.id] = plain(v)
  })
  // Knobs past the stored values (a model that gained one in a later firmware): HX Edit writes the default.
  // Not HXtra's: a block without them stays as the stock HX Edit would write it.
  for (const p of m?.params.slice(vals.length) ?? []) if (p.id !== 'IrData' && !p.hxtra && p.def !== undefined && !(p.id in out)) out[p.id] = p.def as Json
  for (const p of m?.extra ?? []) if (!(p.id in out)) out[p.id] = p.def
  return extra
}

/** An endpoint or junction's knobs: the stored values, or the model's defaults where the unit stores none. */
function knobs(m: ModelDef | undefined, vals: MP[], out: Obj, input: boolean) {
  if (vals.length) { for (const [i, v] of vals.entries()) { const p = m?.params[i]; if (p) out[p.id] = plain(v) } return }
  for (const p of m?.params ?? []) if (p.def !== undefined && p.id !== 'select' && !/^guitarSense/.test(p.id) && !(input && p.id === 'gain')) out[p.id] = p.def as Json
}

export function toHlx(p: Preset, cat: Catalog, name: string, device = HX_STOMP_DEVICE): HlxResult {
  const skipped: string[] = []
  const sym = bySymbol(cat)
  const list = blockList(p)
  // Section 10 key 13, one flag per slot: false where the block's bypass is left out of snapshots.
  const inSnapshots = get(p.sections.get(10) ?? null, 13)
  const noSnap = (index: number) => Array.isArray(inSnapshots) && inSnapshots[index] === false
  const dsp0: Obj = {}
  const nodeOf = new Map<number, string>()          // slot index -> blockN
  const cabOf = new Map<number, string>()           // slot index -> cabN (amp+cab)
  let nb = 0, nc = 0

  for (const [path, slots] of [[0, PATH_A_SLOTS], [1, PATH_B_SLOTS]] as const) {
    slots.forEach((index, position) => {
      const e = list[index]
      const body = get(e, 20)
      if (get(e, 19) === 7 && body instanceof Map) {
        // the looper: a slot of its own kind, {8 model, 9 22, 10 on, 7 knobs}
        const m = cat.models[num(body.get(8)) ?? -1]
        if (!m) { skipped.push(tr(`posição ${index}: looper fora do catálogo`, `position ${index}: looper not in the catalog`)); return }
        const node: Obj = { '@model': hlxModelName(m), '@position': position, '@path': path, '@enabled': body.get(10) === true, '@type': 6, '@no_snapshot_bypass': noSnap(index), '@stereo': m.symbol.endsWith('Stereo') }
        params(m, valuesOf(body.get(7)), node)
        const key = `block${nb++}`
        nodeOf.set(index, key)
        dsp0[key] = node
        return
      }
      if (get(e, 19) !== 6 || !(body instanceof Map)) return
      const ref = body.get(24)
      const id = num(get(ref ?? null, 25))
      const m = id !== undefined ? cat.models[id] : undefined
      if (!m) { skipped.push(tr(`posição ${index}: modelo ${id} fora do catálogo`, `position ${index}: model ${id} not in the catalog`)); return }
      const engine = num(body.get(9))
      const enabled = body.get(10) === true
      const node: Obj = { '@model': hlxModelName(m), '@position': position, '@path': path, '@enabled': enabled, '@type': blockType(engine, m), '@no_snapshot_bypass': noSnap(index) }
      const ir = m.symbol.startsWith('HD2_ImpulseResponse')
      if (m.variants && !ir) node['@stereo'] = m.symbol.endsWith('Stereo')
      if (ir) node['@uuid'] = text(body.get(27))
      const extra = params(m, valuesOf(body.get(11)), node)
      if (hasTrails(engine, m) && extra.length) node['@trails'] = plain(extra.shift()!)
      if (engine === 15 && extra.length) node['@mic'] = plain(extra.shift()!)     // legacy cab: the mic after its knobs
      // The edit buffer pads some models with zeros the stored preset doesn't keep; anything else is reported.
      const named = extra.filter(v => plain(v) !== 0 && plain(v) !== false)
      if (named.length) skipped.push(tr(`${m.name}: ${named.length} valor(es) sem nome no HX Edit`, `${m.name}: ${named.length} ${named.length === 1 ? 'value' : 'values'} with no name in HX Edit`))
      if (node['@type'] === 1 || node['@type'] === 3) node['@bypassvolume'] = 1
      const key = `block${nb++}`
      nodeOf.set(index, key)
      const cabId = num(get(ref ?? null, 26))
      if (cabId !== undefined && cabId >= 0) {
        const cm = cat.models[cabId]
        if (!cm) skipped.push(tr(`cab ${cabId} fora do catálogo`, `cab ${cabId} not in the catalog`))
        else {
          const ck = `cab${nc++}`
          node['@cab'] = ck
          const cab: Obj = { '@model': hlxModelName(cm), '@enabled': true }
          const cabExtra = params(cm, valuesOf(body.get(12)), cab)
          if (engine === 18 && cabExtra.length) cab['@mic'] = plain(cabExtra[0])
          dsp0[ck] = cab
          cabOf.set(index, ck)
        }
      }
      dsp0[key] = node
    })
  }

  // Endpoints and the split/join pair. The unit keeps both junctions in every preset (slots 10 and
  // 19), and so does HX Edit's file, with or without anything on path B.
  const input = get(list[0], 20), output = get(list[9], 20), split = get(list[10], 20), join = get(list[19], 20)
  const ep = (symbol: string, key: 'in' | 'out', b: MP | undefined) => {
    const node: Obj = { '@model': symbol }
    node[key === 'in' ? '@input' : '@output'] = num(get(b ?? null, key === 'in' ? 5 : 6)) ?? 0
    knobs(sym.get(symbol), valuesOf(get(b ?? null, 7)), node, key === 'in')
    return node
  }
  dsp0.inputA = ep('HelixStomp_AppDSPFlowInput', 'in', input)
  dsp0.outputA = ep('HelixStomp_AppDSPFlowOutputMain', 'out', output)
  dsp0.inputB = ep('HelixStomp_AppDSPFlowInput', 'in', get(split, 14))
  dsp0.outputB = ep('HelixStomp_AppDSPFlowOutputSend', 'out', get(join, 16))
  const junction = (b: MP | undefined, fallback: string, index: number) => {
    const id = num(get(b ?? null, 8))
    const m = id !== undefined ? cat.models[id] : sym.get(fallback)
    const node: Obj = { '@model': m?.symbol ?? fallback, '@position': Math.max(0, (num(get(b ?? null, 13)) ?? 1) - 1), '@enabled': get(b ?? null, 10) !== false, '@no_snapshot_bypass': noSnap(index) }
    params(m, valuesOf(get(b ?? null, 7)), node)
    return node
  }
  dsp0.split = junction(get(split, 15), 'HD2_AppDSPFlowSplitY', 10)
  dsp0.join = junction(get(join, 17), 'HD2_AppDSPFlowJoin', 19)

  // Where a parameter lives in the file: its block (or the amp's cab) and the knob's id.
  const fixed: Record<number, [string, () => ModelDef | undefined]> = {
    0: ['inputA', () => sym.get('HelixStomp_AppDSPFlowInput')],
    9: ['outputA', () => sym.get('HelixStomp_AppDSPFlowOutputMain')],
    10: ['split', () => cat.models[num(get(get(split, 15), 8)) ?? -1]],
    19: ['join', () => cat.models[num(get(get(join, 17), 8)) ?? -1]],
  }
  const target = (block: number, sub: number, param: number): [string, string] | null => {
    if (fixed[block] && !sub) {
      const id = fixed[block][1]()?.params[param]?.id
      return id ? [fixed[block][0], id] : null
    }
    const node = sub ? cabOf.get(block) : nodeOf.get(block)
    if (!node) return null
    const e = get(list[block], 20)
    const ref = get(e, 24)
    const m = cat.models[num(ref === undefined ? get(e, 8) : get(ref, sub ? 26 : 25)) ?? -1]   // the looper has no key 24
    const id = m?.params[param]?.id
    return id ? [node, id] : null
  }

  // Footswitches (section 3 key 8, one list per switch): a block's bypass goes under "footswitch",
  // a parameter's switch fields join its controller entry.
  const footswitch: Obj = {}
  const fsFields = new Map<string, Obj>()
  const fsList = get(p.sections.get(3) ?? null, 8)
  if (Array.isArray(fsList)) fsList.forEach((entries, fs) => {
    if (!Array.isArray(entries)) return
    for (const it of entries) {
      const a = get(it, 11)
      const f: Obj = {
        '@fs_momentary': get(it, 12) === true,
        '@fs_enabled': get(a, 7) === true,
        '@fs_ledcolor': num(get(a, 6)) ?? 0,
        '@fs_label': text(get(a, 5)),
      }
      if (text(get(it, 14))) f['@fs_customlabel'] = text(get(it, 14))
      if (get(it, 15) === true) f['@fs_customcolor'] = num(get(it, 16)) ?? 0
      if (num(get(it, 10)) === 0) f['@fs_primary'] = true
      const block = num(get(a, 8)) ?? -1
      if (num(get(a, 0)) === 1) {
        const node = nodeOf.get(block)
        if (node) footswitch[node] = { ...f, '@fs_index': fs + 1 }
      } else {
        const t = get(a, 9)
        const where = target(block, num(get(t, 28)) ?? 0, num(get(t, 29)) ?? 0)
        if (where) fsFields.set(where.join('\0'), f)
      }
    }
  })

  // Controllers (section 4, one list per source): min, max, the source's ordinal, and the slot the
  // snapshots keep their values by.
  const controller: Obj = {}
  const bySlot = new Map<number, [string, string]>()
  const ctl = p.sections.get(4)
  if (Array.isArray(ctl)) ctl.forEach(entries => {
    if (!Array.isArray(entries)) return
    for (const it of entries) {
      const a = get(it, 1), t = get(a, 6)
      if (!(t instanceof Map)) {
        // a block's bypass under a controller (HXtra's FS6..FS10 are MIDI CC 20..24): its .hlx form isn't confirmed yet
        if (get(a, 10) === 300) skipped.push(tr(`liga/desliga de bloco no controlador ${num(get(a, 0)) ?? 0}${num(get(a, 0)) === 8 ? ` (CC ${num(get(a, 1))})` : ''}`, `block bypass on controller ${num(get(a, 0)) ?? 0}${num(get(a, 0)) === 8 ? ` (CC ${num(get(a, 1))})` : ''}`))
        continue
      }
      const source = num(get(a, 0)) ?? 0
      const where = target(num(get(a, 5)) ?? -1, num(t.get(28)) ?? 0, num(t.get(29)) ?? 0)
      if (!where) { skipped.push(tr(`controlador da fonte ${source} sem destino`, `controller from source ${source} has no target`)); continue }
      const [node, id] = where
      const c: Obj = { '@min': plain(get(a, 2) ?? null), '@max': plain(get(a, 3) ?? null), '@controller': source }
      if (source === 8) c['@cc'] = num(get(a, 1)) ?? 0
      if (get(a, 13) !== undefined && source !== 9 && source !== 1 && source !== 2) c['@snapshot_disable'] = get(a, 13) === true
      Object.assign(c, fsFields.get(where.join('\0')) ?? {})
      const per = ((controller[node] as Obj | undefined) ?? (controller[node] = {})) as Obj
      per[id] = c
      bySlot.set(num(get(it, 0)) ?? -1, where)
    }
  })

  const tone: Obj = { dsp0, dsp1: {} }
  const pathB = PATH_B_SLOTS.some(i => get(list[i], 19) === 6)

  // Snapshots: which blocks are on, and every controlled parameter's value, in each one.
  const recs = get(p.sections.get(10) ?? null, 10)
  if (Array.isArray(recs)) recs.forEach((r, i) => {
    const states = get(r, 3)
    const on: Obj = {}
    for (const [index, node] of nodeOf) {
      const s = Array.isArray(states) ? states[index] : undefined
      if (Array.isArray(s) && typeof s[1] === 'boolean') on[node] = s[1]
    }
    const ss = Array.isArray(states) ? states[10] : undefined
    if (pathB && Array.isArray(ss) && typeof ss[1] === 'boolean') on.split = ss[1]   // HX Edit lists the split only when path B is in use
    const values: Obj = {}
    const vals = get(r, 2)
    if (Array.isArray(vals)) for (const v of vals) {
      if (!Array.isArray(v)) continue
      const where = bySlot.get(num(v[1]) ?? -1)
      if (!where) continue
      const per = ((values[where[0]] as Obj | undefined) ?? (values[where[0]] = {})) as Obj
      per[where[1]] = { '@fs_enabled': v[0] === true, '@value': plain(v[2] ?? null) }
    }
    const snap: Obj = {
      '@name': text(get(r, 4)), '@tempo': plain(get(r, 5) ?? 120), '@valid': get(r, 0) === true,
      '@ledcolor': num(get(r, 12)) ?? 0, '@custom_name': get(r, 14) === true, '@pedalstate': 0,
      blocks: { dsp0: on },
    }
    if (Object.keys(values).length) snap.controllers = { dsp0: values }
    tone[`snapshot${i}`] = snap
  })

  // The IR slots' MD5s (section 12), which is how a file names the IR an IR block plays.
  const irs = p.sections.get(12)
  if (Array.isArray(irs)) tone.irUuidTable = Object.fromEntries(irs.map((h, i) => [String(i).padStart(3, '0'), text(h)]))

  if (Object.keys(controller).length) tone.controller = { dsp0: controller }
  if (Object.keys(footswitch).length) tone.footswitch = { dsp0: footswitch }

  const s5 = p.sections.get(5)
  const g = (k: number, d: Json) => { const v = get(s5 ?? null, k); return v === undefined ? d : plain(v) }
  tone.global = {
    '@model': '@global_params', '@topology0': pathB ? 'SABJ' : 'A', '@topology1': 0,
    '@tempo': g(16, 120), '@current_snapshot': 0, '@pedalstate': 2,
    '@guitarpad': g(134, 0), '@guitarinputZ': g(30, 0), '@DtSelect': g(381, 2),
    '@PowercabMode': g(252, 0), '@PowercabSelect': g(380, 2), '@PowercabVoicing': g(253, 0),
  }
  tone.variax = {
    '@variax_model': g(45, 0), '@variax_toneknob': g(46, -0.1), '@variax_volumeknob': g(47, -0.1),
    '@variax_lockctrls': g(48, 0), '@variax_customtuning': g(49, true), '@variax_magmode': g(56, false),
    ...Object.fromEntries([1, 2, 3, 4, 5, 6].map(n => [`@variax_str${n}tuning`, g(49 + n, 0)])),
    ...Object.fromEntries([1, 2, 3, 4, 5, 6].map(n => [`@variax_str${n}level`, g(110 + n, 1)])),
  }

  const s7 = p.sections.get(7)
  const doc: Obj = {
    data: {
      meta: { name: name.slice(0, 16), application: 'StompDesk', build_sha: text(get(s7 ?? null, 37)), modifieddate: Math.floor(Date.now() / 1000), appversion: 0 },
      device,
      tone,
      device_version: num(get(s7 ?? null, 35)) ?? 0,
    },
    meta: { original: 0, pbn: 0, premium: 0 },
    schema: 'L6Preset',
    version: 6,
  }
  return { doc, skipped }
}

export function hlxFileName(name: string) {
  return `${name.trim().replace(/[\\/:*?"<>|]+/g, '_') || 'preset'}.hlx`
}

export function downloadHlx(doc: object, name: string) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(doc, null, 1)], { type: 'application/json' }))
  const a = Object.assign(document.createElement('a'), { href: url, download: hlxFileName(name) })
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
