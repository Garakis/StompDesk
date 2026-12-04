// Model names, categories and knob definitions, read from the user's own HX Edit install.
// Nothing of Line 6's is bundled: the user points the app at HX Edit's Resources folder
// (or scripts/import-catalog.mjs builds public/catalog.json from it, which the site ships).
//
// What the files hold (HX Edit 3.82, checked):
//   Helix.sym          JSON array; the index of each entry IS the model number the unit puts in a
//                      preset block (body[24][25]): 555 = HD2_DistXenomorphFuzzMono, which HXtra's
//                      notes name as Xenomorph's preset ID. Each entry lists its knobs in the order
//                      the unit stores them.
//   *.models           JSON arrays of {symbolicID, name, category, params: [{symbolicID, name,
//                      valueType, displayType, min, max, default}]}; symbolicID drops Mono/Stereo.
//   HX_ModelCatalog.json  the browser tree: categories with id, name, color.

import { tr } from '../i18n'

export interface ParamDef {
  id: string
  name: string
  min: number
  max: number
  def?: number
  display?: string
  valueType?: number
  /** Value names for a list knob, from min up (HXtra's knobs: Polarity, Q, the meter settings). */
  options?: string[]
  /** A knob HXtra adds or changes: the app draws its name in teal, as the unit does. */
  hxtra?: boolean
}

export interface ModelDef {
  num: number
  symbol: string
  name: string
  /** Group by source file (amp.models -> 'Amp'): the files' own `category` numbers don't match the catalog's ids. */
  group?: string
  /** For an amp, the cab HX Edit pairs it with: the classic one and the mic-IR one (3.50 and later). */
  cab?: number
  irCab?: number
  stereo: boolean
  params: ParamDef[]
  /** The id the .models file and a .hlx use: the symbol without Mono/Stereo when the model has one entry for both. */
  base?: string
  /** Mono and stereo variants share the base id (a .hlx then says which with @stereo). */
  variants?: boolean
  /** Knobs the .models file lists and this variant doesn't store (a stereo-only pan), with their defaults. */
  extra?: { id: string; def: number | boolean }[]
  /** A block HXtra adds (NAM, Metronome) or that has HXtra knobs. */
  hxtra?: 'nam' | 'metronome' | 'knobs'
}

export interface Category { name: string; color?: string; order: number }

// Source file -> group shown in the model picker; the colour comes from HX_ModelCatalog.json by name.
// io.models (inputs, outputs, split, join) and fixed.models (looper and other fixed blocks) are left out.
const GROUPS: Record<string, string> = {
  'distortion.models': 'Distortion', 'compressor.models': 'Dynamics', 'gate.models': 'Dynamics',
  'eq.models': 'EQ', 'modulation.models': 'Modulation', 'delay.models': 'Delay', 'reverb.models': 'Reverb',
  'pitch-synth.models': 'Pitch/Synth', 'filter.models': 'Filter', 'wah.models': 'Wah', 'amp.models': 'Amp',
  'preamp.models': 'Preamp', 'cab.models': 'Cab', 'cabmicirs.models': 'Cab', 'cabmicirswithpan.models': 'Cab',
  'volumepan.models': 'Volume/Pan', 'sendreturn.models': 'Send/Return',
}
const GROUP_ORDER = Object.values(GROUPS).filter((g, i, a) => a.indexOf(g) === i)

export interface Catalog {
  source: string
  models: Record<number, ModelDef>
  categories: Record<string, Category>
}

type Files = Record<string, string>   // file name -> text

export function buildCatalog(files: Files, source: string): Catalog {
  const sym = JSON.parse(files['Helix.sym'] ?? 'null') as { symbol: string; parameters: string[] }[] | null
  if (!Array.isArray(sym)) throw new Error(tr('Helix.sym não encontrado ou inválido', 'Helix.sym not found or invalid'))
  const defs = new Map<string, { name?: string; name_stereo?: string; params: Record<string, unknown>[]; group?: string }>()
  for (const [f, text] of Object.entries(files)) {
    if (!f.endsWith('.models')) continue
    for (const m of JSON.parse(text)) if (!defs.has(m.symbolicID) || GROUPS[f]) defs.set(m.symbolicID, { ...m, group: GROUPS[f] })
  }
  const base = (s: string) => {
    for (const suf of ['Mono', 'Stereo']) if (s.endsWith(suf) && defs.has(s.slice(0, -suf.length))) return s.slice(0, -suf.length)
    return s
  }
  const models: Record<number, ModelDef> = {}
  const numOf = new Map(sym.map((e, i) => [e.symbol, i]))
  const findNum = (s: unknown) => typeof s === 'string' ? numOf.get(s) ?? numOf.get(s + 'Mono') : undefined
  sym.forEach((e, num) => {
    const d = defs.get(base(e.symbol))
    const stereo = e.symbol.endsWith('Stereo')
    const byId = new Map((d?.params ?? []).map(p => [p.symbolicID as string, p]))
    const own = new Set(e.parameters)
    const dd = d as Record<string, unknown> | undefined
    models[num] = {
      base: d ? base(e.symbol) : undefined,
      variants: !!(dd?.mono && dd?.stereo),
      extra: (d?.params ?? []).filter(p => typeof p.symbolicID === 'string' && !p.symbolicID.startsWith('@') && !own.has(p.symbolicID) && p.default !== undefined)
        .map(p => ({ id: p.symbolicID as string, def: (stereo && p.default_stereo !== undefined ? p.default_stereo : p.default) as number | boolean })),
      num,
      symbol: e.symbol,
      name: (stereo && d?.name_stereo) || d?.name || e.symbol.replace(/^HD2_/, ''),
      group: d?.group,
      cab: findNum((d as Record<string, unknown> | undefined)?.cablink),
      irCab: findNum((d as Record<string, unknown> | undefined)?.ircablink),
      stereo,
      params: e.parameters.map(id => {
        const p = byId.get(id) as Record<string, number | string> | undefined
        const pick = (k: string) => (stereo && p?.[`${k}_stereo`] !== undefined ? p[`${k}_stereo`] : p?.[k])
        return {
          id,
          name: (p?.name as string) || id,
          min: Number(pick('min') ?? 0),
          max: Number(pick('max') ?? 1),
          def: pick('default') as number | undefined,
          display: pick('displayType') as string | undefined,
          valueType: p?.valueType as number | undefined,
        }
      }),
    }
  })
  const colors: Record<string, string> = {}
  try {
    const cat = JSON.parse(files['HX_ModelCatalog.json'] ?? '{}')
    for (const c of cat.categories ?? []) colors[c.name] = String(c.color).replace(/^0x/, '#')
  } catch { /* names still work without it */ }
  const categories: Record<string, Category> = {}
  GROUP_ORDER.forEach((name, order) => { categories[name] = { name, order, color: colors[name] } })
  return { source, models, categories }
}

const KEY = 'stompdesk.catalog.v4'   // v1 grouped by the wrong numbers; v2 had no amp cab links; v3 no .hlx ids

export function saveCatalog(c: Catalog) {
  try { localStorage.setItem(KEY, JSON.stringify(c)) } catch { /* too big for this browser: keep it in memory */ }
}

export function loadSavedCatalog(): Catalog | null {
  try { return JSON.parse(localStorage.getItem(KEY) || 'null') } catch { return null }
}

export function clearCatalog() { localStorage.removeItem(KEY) }

/** The catalog scripts/import-catalog.mjs wrote, when running locally. */
export async function fetchLocalCatalog(): Promise<Catalog | null> {
  try {
    const r = await fetch('/catalog.json', { cache: 'no-store' })
    if (!r.ok || !(r.headers.get('content-type') || '').includes('json')) return null
    const j = await r.json()
    return buildCatalog(j.files, j.source)
  } catch { return null }
}

/** From a folder picked with <input webkitdirectory> (HX Edit.app/Contents/Resources). */
export async function catalogFromFiles(list: FileList): Promise<Catalog> {
  const files: Files = {}
  for (const f of Array.from(list)) {
    if (f.name === 'Helix.sym' || f.name === 'HX_ModelCatalog.json' || f.name.endsWith('.models')) files[f.name] = await f.text()
  }
  return buildCatalog(files, tr('pasta escolhida', 'chosen folder'))
}

/** A knob's value roughly as HX Edit shows it, from its displayType (valueType 0 int, 1 float, 2 bool). */
export function formatValue(p: ParamDef | undefined, v: number): string {
  const t = p?.display ?? ''
  if (p?.options) return p.options[Math.round(v - (p.min || 0))] ?? String(v)
  const db = (x: number) => `${x > 0 ? '+' : ''}${x.toFixed(1)} dB`
  if (t === 'hx_nam_input') return db(namInputDb(v))
  if (t === 'hx_nam_output') return v <= 0 ? '-inf dB' : db(20 * Math.log10(4 * v * v))
  if (t === 'hx_nam_tone') return db((v - 0.5) * 24)
  if (t === 'hx_nam_highcut') return v >= 1 ? 'Off' : (v * 10).toFixed(1)
  if (t === 'hx_ir_slot') return `IR ${Math.round(v)}`
  if (t === 'generic_knob' || t === 'raw_knob' || t === 'amp_boost') return (v * 10).toFixed(1)
  if (t.startsWith('percent')) return `${Math.round(v * 100)}%`
  if (t.startsWith('volume')) return `${v.toFixed(1)} dB`
  if (t === 'pan') return v === 0.5 ? tr('Centro', 'Center') : v < 0.5 ? `L${Math.round((0.5 - v) * 200)}` : `R${Math.round((v - 0.5) * 200)}`
  if (/cut$|frequency/.test(t)) return v >= 1000 ? `${(v / 1000).toFixed(1)} kHz` : `${Math.round(v)} Hz`
  if (/time_ms/.test(t)) return v < 1 ? `${Math.round(v * 1000)} ms` : `${v.toFixed(2)} s`
  if (t === 'cents') return `${v.toFixed(0)} cents`
  if (t === 'cab_mic_distance') return `${v.toFixed(1)}"`
  return Number.isInteger(v) ? String(v) : v.toFixed(2)
}

/** NAM A2 Lite's Input knob in dB: HXtra's kernel takes it in 101 steps of 0.4 dB, 0 dB at 5.0 (nam_multi.drive_gain). */
export function namInputDb(v: number): number {
  const step = Math.min(100, Math.max(0, Math.floor(v * 100 + 0.5)))
  return (step - 50) * 0.4
}
