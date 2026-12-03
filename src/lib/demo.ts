// A pretend HX Stomp, so the editor can be tried (and developed) with no unit plugged in.
// It speaks in the same shapes as the real one: l6-helix blobs, mirror frames coded with
// runs and literals, and UI events that move a cursor on its fake screen.

import { samplesMd5 } from './md5'
import { EmptySlot, type Current, type Footswitch, type HxDevice, type PresetName } from './device'
import { clone, F32, Str, type MP } from './msgpack'
import { decodePreset, encodePreset, readBlocks, blockList, BLOCK_TYPE, EMPTY_TYPE } from './preset'
import { H, W } from './mirror'
import { tr } from '../i18n'

const EQ_IDS = Array.from({ length: 11 }, (_, i) => 190 + i)

const NAMES = ['Clean Shimmer', 'Edge of Breakup', 'Worship Lead', 'Ambient Pad', 'Crunch Rhythm', 'Fuzz Solo',
  'Acoustic Sim', 'Bass DI', 'Tremolo Surf', 'Dotted 8ths']

function block(model: number, kind: number, params: MP[], on = true): MP {
  return new Map<MP, MP>([[19, BLOCK_TYPE], [20, new Map<MP, MP>([
    [24, new Map<MP, MP>([[23, false], [25, model], [26, -1]])],
    [9, kind], [10, on],
    [11, new Map<MP, MP>([[2, params.length], [3, params.length], [4, params]])],
    [12, new Map<MP, MP>([[2, 0], [3, 0], [4, []]])],
  ])]])
}
const empty = (): MP => new Map<MP, MP>([[19, EMPTY_TYPE], [20, null]])

export function emptyBlob(): Uint8Array {
  const p = decodePreset(makeBlob(0))
  blockList(p).forEach((_, i) => { blockList(p)[i] = empty() })
  return encodePreset(p)
}

export function makeBlob(seed: number): Uint8Array {
  const list: MP[] = Array.from({ length: 20 }, empty)
  const f = (x: number) => new F32(Math.round(x * 100) / 100)
  // real model numbers (Helix.sym index) with as many knobs as the unit stores for them
  list[1] = block(seed % 2 ? 119 : 388, 3, seed % 2 ? [f(-30), 3, f(0.04), f(0.2), f(1), f(6), f(6)] : [f(0.4 + seed / 30), false, true])
  list[2] = block(seed % 3 ? 39 : 15, 17, [f(0.55), f(0.5), f(0.45), f(0.6), f(0.3), f(0.8), f(1), f(0.5), f(0.5), f(0.5), f(0.5), f(0.5)])
  list[3] = block(seed % 2 ? 80 : 82, 8, seed % 2 ? [f(0.375), f(0.3), f(0.25), f(0), 6, false]
    : [f(0.45), f(0.4), f(0.3), f(0.3), f(0), f(0), 6, false], seed % 2 === 0)
  list[4] = block(491, 9, [f(0.6), f(0.02), f(100), f(7000), f(0.25), f(0), f(0.04), f(1.8), f(0.4), f(800), f(0.35), false, 6])
  if (seed % 3 === 0) list[12] = block(49, 5, [f(2), f(80), f(8000), f(0), f(0)])
  // path A's input (gate on/off, threshold, decay) and output (pan, level), as a unit keeps them
  const vals = (v: MP[]) => new Map<MP, MP>([[2, v.length], [3, v.length], [4, v]])
  list[0] = new Map<MP, MP>([[19, 0], [20, new Map<MP, MP>([[5, 1], [7, vals([seed % 2 === 0, f(-48), f(0.1)])]])]])
  list[9] = new Map<MP, MP>([[19, 1], [20, new Map<MP, MP>([[6, 1], [7, vals([f(0.5), f(0)])]])]])
  const snaps = ['CLEAN', 'DRIVE', 'LEAD'].map((n, i) => new Map<MP, MP>([
    [0, true], [1, []], [2, []],
    [3, list.map((e, k) => [false, (e as Map<MP, MP>).get(19) === BLOCK_TYPE && (i > 0 || k !== 3)])],
    [4, Str.of(n + '\0')], [5, new F32(120 - i * 10)], [12, [8, 2, 6][i]], [14, true],
  ]))
  const sections = new Map<MP, MP>([
    [7, new Map<MP, MP>([[0, Str.of(NAMES[seed % NAMES.length])]])],
    [0, new Map<MP, MP>([[22, list]])],
    [1, new Map<MP, MP>()], [3, new Map<MP, MP>()], [4, new Map<MP, MP>()],
    [2, new Map<MP, MP>()], [5, new Map<MP, MP>()], [6, new Map<MP, MP>()],
    [10, new Map<MP, MP>([[6, 0], [7, 0], [8, 9], [9, 20], [10, snaps], [13, Array(20).fill(true)]])],
  ])
  const magic = Str.of('l6-helix\0')
  return encodePreset({ magic, sections, raw: new Map() })
}

export class DemoDevice implements HxDevice {
  label = 'HX Stomp (demo)'
  features = { mirror: true, input: true }
  private presets = NAMES.map((_, i) => makeBlob(i))
  private cur = 0
  private buf = this.presets[0]
  private modified = false
  private listeners = new Set<(m: MP) => void>()
  private cursor = 0
  private knobs = [0, 0, 0, 0, 0]
  private lastKey = ''
  private sentFull = false
  private snapshot = 0

  async current(): Promise<Current> {
    return { setlist: 0, preset: this.cur, name: NAMES[this.cur], modified: this.modified, snapshot: this.snapshot }
  }
  async presetList(): Promise<PresetName[]> { return NAMES.map((name, index) => ({ index, name })) }
  async select(preset: number) {
    this.cur = preset; this.buf = this.presets[preset]; this.modified = false
    this.emit()
  }
  async getPresetBlob() { await tick(); return this.buf.slice() }
  async setPresetBlob(blob: Uint8Array) {
    decodePreset(blob)                 // the real unit refuses a broken blob too
    await tick()
    this.buf = blob.slice(); this.modified = true
    this.emit()
  }
  async moveBlock(from: number, to: number) {
    const p = decodePreset(this.buf)
    const list = blockList(p)
    const b = list[from]
    list.splice(from, 1, empty())
    list[to] = b
    this.buf = encodePreset(p); this.modified = true
    this.emit()
  }
  async save(_setlist: number, preset: number, name: string) {
    await tick()
    this.presets[preset] = this.buf.slice()
    this.cleared.delete(preset)
    NAMES[preset] = name
    this.cur = preset
    this.modified = false
    this.emit()
  }
  // like HXtra's six snapshots: the unit reports the index within the live bank
  async recallSnapshot(index: number) { this.snapshot = index % 3; this.lastKey = `Snapshot ${index + 1}`; this.emit() }
  async setModel(object: number, model: number, defaults?: MP[], cab?: number, cabDefaults?: MP[]) {
    await tick()
    const p = decodePreset(this.buf)
    const params = defaults ?? [new F32(0.5), new F32(0.5), new F32(0.5)]
    const entry = block(model, 1, params)
    if (cab !== undefined && cab >= 0) {
      const b = (entry as Map<MP, MP>).get(20) as Map<MP, MP>
      const d = b.get(24) as Map<MP, MP>
      d.set(23, true); d.set(26, cab)
      const cp = cabDefaults ?? [new F32(0.5), new F32(0.5)]
      b.set(12, new Map<MP, MP>([[2, cp.length], [3, cp.length], [4, cp]]))
    }
    blockList(p)[object] = entry
    this.buf = encodePreset(p); this.modified = true
    this.emit()
    return entry
  }
  private cleared = new Set<number>()
  async readSlot(_setlist: number, preset: number) {
    await new Promise(r => setTimeout(r, 15))
    if (this.cleared.has(preset)) throw new EmptySlot(tr(`o preset ${preset + 1} está vazio (apagado)`, `preset ${preset + 1} is empty (cleared)`))
    return this.presets[preset].slice()
  }
  async writeSlot(_setlist: number, preset: number, doc: Uint8Array, name: string) {
    decodePreset(doc)
    await new Promise(r => setTimeout(r, 20))
    this.presets[preset] = doc.slice()
    this.cleared.delete(preset)
    NAMES[preset] = name
    this.emit()
  }
  // slot 3 holds a made-up NAM capture: only its header, as HXtra's converter writes it (made at 15 dBu, loudness -10 dB)
  private samples = new Map<number, Float32Array>([[2, Float32Array.from([0.5, -0.5, 3, 1, 1871 / 1024, 10 ** (-15 / 20), 10 ** ((-18 + 10) / 20), 0])]])
  private irs = [{ slot: 0, name: 'Demo 2x12 Room', md5: '0'.repeat(32) }, { slot: 1, name: 'Demo 4x12 Close', md5: 'f'.repeat(32) },
    { slot: 2, name: 'Demo Plexi NAM', md5: 'demo-capture-plexi' }]
  async readIR(slot: number) { return this.samples.get(slot) ?? new Float32Array(2048) }
  async listIRs() { return this.irs.map(i => ({ ...i })) }
  async uploadIR(slot: number, name: string, samples: Float32Array) {
    this.samples.set(slot, samples)
    if (samples.length > 2048) throw new Error(tr('máximo 2048 amostras', 'at most 2048 samples'))
    await new Promise(r => setTimeout(r, 300))
    this.irs = [...this.irs.filter(i => i.slot !== slot), { slot, name, md5: samplesMd5(samples) }].sort((a, b) => a.slot - b.slot)
  }
  async renameIR(slot: number, name: string) { this.irs = this.irs.map(i => (i.slot === slot ? { ...i, name } : i)) }
  async clearIR(slot: number) { this.irs = this.irs.filter(i => i.slot !== slot) }
  private fs: Footswitch[] = Array.from({ length: 5 }, (_, index) => ({ index, name: null, color: 0, momentary: false, assignments: [] }))
  async getFootswitch(fs: number) { return structuredClone(this.fs[fs]) }
  async assignBypass(block: number, fs: number) {
    this.fs.forEach(f => { f.assignments = f.assignments.filter(a => !(a.kind === 'bypass' && a.block === block)) })
    this.fs[fs].assignments.push({ kind: 'bypass', block, sub: 0, param: 0, label: tr(`Bloco ${block}`, `Block ${block}`) })
    this.modified = true; this.emit()
  }
  async unassignBypass(block: number, fs: number) { this.fs[fs].assignments = this.fs[fs].assignments.filter(a => !(a.kind === 'bypass' && a.block === block)); this.modified = true; this.emit() }
  async setFootswitchName(fs: number, name: string | null) { this.fs[fs].name = name || null; this.modified = true; this.emit() }
  async setFootswitchColor(fs: number, color: number) { this.fs[fs].color = color; this.modified = true; this.emit() }
  async setFootswitchMomentary(fs: number, on: boolean) { this.fs[fs].momentary = on; this.modified = true; this.emit() }
  private globals = new Map<number, MP>([[9, 0], [10, false], [11, true], [12, 3], [13, 3], [15, new F32(120)], [16, new F32(120)],
    [26, true], [33, true], [76, 0], [77, 3], [86, new F32(440)]])
  async getGlobal(id: number) { if (!this.globals.has(id)) throw new Error(tr('cmd 0x18 recusado (erro -3)', 'cmd 0x18 refused (error -3)')); return this.globals.get(id)! }
  async setGlobal(id: number, value: MP) { this.globals.set(id, value) }
  private eq = { enabled: false, values: [110, 0.707, 0, 2000, 0.707, 0, 8000, 0.707, 0, 20, 20100] }
  async renamePreset(_s: number, preset: number, name: string) { NAMES[preset] = name.trim().slice(0, 16) }
  async deletePreset(_s: number, preset: number) { this.presets[preset] = emptyBlob(); this.cleared.add(preset); NAMES[preset] = 'New Preset' }
  private snapEdit(fn: (recs: MP[]) => void) {
    const p = decodePreset(this.buf)
    const recs = (p.sections.get(10) as Map<MP, MP> | undefined)?.get(10)
    if (Array.isArray(recs)) fn(recs)
    this.buf = encodePreset(p); this.modified = true; this.emit()
  }
  async renameSnapshot(i: number, name: string) { this.snapEdit(r => (r[i] as Map<MP, MP>).set(4, Str.of(name.slice(0, 16) + '\0'))) }
  async setSnapshotLed(i: number, color: number) { this.snapEdit(r => (r[i] as Map<MP, MP>).set(12, color)) }
  private snapClip: MP = null
  async copySnapshot() { this.snapEdit(r => { this.snapClip = clone(r[this.snapshot] ?? null) }) }
  async pasteSnapshot() { this.snapEdit(r => { if (this.snapClip) { const name = (r[this.snapshot] as Map<MP, MP>).get(4); r[this.snapshot] = this.snapClip; (r[this.snapshot] as Map<MP, MP>).set(4, name ?? null) } }) }
  async getGlobalEQ() { return { enabled: this.globals.get(203) === true, values: EQ_IDS.map((id, i) => (this.globals.get(id) as F32 | undefined)?.value ?? this.eq.values[i]) } }
  async resetGlobalEQ() { EQ_IDS.forEach((id, i) => this.globals.set(id, new F32(this.eq.values[i]))); this.globals.set(203, false); return this.getGlobalEQ() }
  private editCtl(fn: (list: MP[][]) => void) {
    const p = decodePreset(this.buf)
    let t = p.sections.get(4)
    if (!Array.isArray(t)) { t = Array.from({ length: 10 }, () => null as MP); p.sections.set(4, t) }
    const lists = (t as MP[]).map(l => (Array.isArray(l) ? l : [])) as MP[][]
    fn(lists)
    p.sections.set(4, lists.map(l => (l.length ? l : null)))
    this.buf = encodePreset(p); this.modified = true
    this.emit()
  }
  private findCtl(lists: MP[][], block: number, sub: number, param: number) {
    for (const [src, l] of lists.entries()) for (const [i, it] of l.entries()) {
      const a = (it as Map<MP, MP>).get(1) as Map<MP, MP>, g = a.get(6)
      if (!(g instanceof Map)) continue
      if (a.get(5) === block && g.get(28) === sub && g.get(29) === param) return { src, i, a }
    }
    return null
  }
  async assignController(block: number, sub: number, param: number, source: number) {
    this.editCtl(lists => {
      const found = this.findCtl(lists, block, sub, param)
      const min = found?.a.get(2) ?? new F32(0), max = found?.a.get(3) ?? new F32(1)
      if (found) lists[found.src].splice(found.i, 1)
      if (source) lists[source].push(new Map<MP, MP>([[0, lists[source].length], [1, new Map<MP, MP>([
        [0, source], [1, 4], [2, min], [3, max], [4, 0], [5, block], [6, new Map<MP, MP>([[28, sub], [29, param], [41, false]])], [7, 0], [13, false],
      ])]]))
    })
  }
  async assignBypassController(block: number, source: number, cc = 0) {
    this.editCtl(lists => {
      for (const l of lists) for (let i = l.length - 1; i >= 0; i--) {
        const a = (l[i] as Map<MP, MP>).get(1) as Map<MP, MP>
        if (!(a.get(6) instanceof Map) && a.get(10) === 300 && a.get(5) === block) l.splice(i, 1)
      }
      if (source) lists[source].push(new Map<MP, MP>([[0, lists[source].length], [1, new Map<MP, MP>([
        [0, source], [1, cc], [2, null], [3, null], [4, 2], [5, block], [9, 5], [10, 300], [11, true], [12, 0],
      ])]]))
    })
  }
  async setControllerRange(block: number, sub: number, param: number, end: 'min' | 'max', value: MP) {
    this.editCtl(lists => { const f = this.findCtl(lists, block, sub, param); if (f) f.a.set(end === 'min' ? 2 : 3, value) })
  }
  async setControllerCC(block: number, sub: number, param: number, cc: number) {
    this.editCtl(lists => { const f = this.findCtl(lists, block, sub, param); if (f) f.a.set(1, cc) })
  }
  async setEnabled(object: number, on: boolean) {
    const p = decodePreset(this.buf)
    const body = (blockList(p)[object] as Map<MP, MP>).get(20) as Map<MP, MP>
    body.set(10, on)
    this.buf = encodePreset(p); this.modified = true
    this.emit()
  }
  async setParam(object: number, index: number, value: MP, sub: 0 | 1 = 0) {
    const p = decodePreset(this.buf)
    const body = (blockList(p)[object] as Map<MP, MP>).get(20) as Map<MP, MP>
    const vals = (body.get(sub === 1 ? 12 : 11) as Map<MP, MP>).get(4) as MP[]
    if (!(value instanceof F32) || !(vals[index] instanceof F32)) throw new Error(tr('demo: só knobs float, como na pedaleira testada', 'demo: float knobs only, as on the unit tested'))
    vals[index] = value
    this.buf = encodePreset(p); this.modified = true
    this.emit()
  }
  async sendEvents(ev: Uint8Array) {
    for (let i = 0; i + 8 <= ev.length; i += 8) {
      const cls = ev[i], code = ev[i + 1], value = new DataView(ev.buffer, ev.byteOffset + i + 4, 4).getInt32(0, true)
      if (cls === 2 && code < 5) this.knobs[code] += value
      if (cls === 1 && value === 1) {
        this.lastKey = code >= 12 ? `FS${code - 11}` : code < 5 ? `Knob ${code + 1}` : ['View', 'Action', 'Page <', 'Page >'][code - 5] ?? `#${code}`
        if (code === 8) this.cursor = Math.min(7, this.cursor + 1)
        if (code === 7) this.cursor = Math.max(0, this.cursor - 1)
        if (code >= 12 && code <= 14) {
          const n = (this.cur + (code === 13 ? 1 : code === 12 ? -1 : 0) + NAMES.length) % NAMES.length
          if (n !== this.cur) await this.select(n)
        }
      }
    }
  }
  async screen() {
    await new Promise(r => setTimeout(r, 30))
    const px = this.render()
    const words: number[] = []
    // whole frame every time, as literal chunks and runs: exercises the real decoder
    let i = 0
    while (i < px.length) {
      let r = 1
      while (i + r < px.length && px[i + r] === px[i] && r < 0x3fff) r++
      if (r >= 4) { words.push(0x8000 | r, px[i]); i += r; continue }
      const start = i
      while (i < px.length && i - start < 0x3fff) {
        if (i + 3 < px.length && px[i] === px[i + 1] && px[i] === px[i + 2] && px[i] === px[i + 3]) break
        i++
      }
      words.push(i - start, ...px.subarray(start, i))
    }
    words.push(0, 0)
    const body = new Uint8Array(words.length * 2 + 24 + 8)
    const dv = new DataView(body.buffer)
    words.forEach((w, k) => dv.setUint16(2 * k, w, true))
    const ledColors = [0x2020ff, 0xff8000, 0x00ff40]
    ledColors.forEach((c, k) => dv.setUint32(body.length - 24 + 4 * k, (c | (1 << 24)) >>> 0, true))
    this.sentFull = true
    return body
  }
  screenFailed() { this.sentFull = false }
  onNotify(cb: (m: MP) => void) { this.listeners.add(cb); return () => { this.listeners.delete(cb) } }
  onDisconnect() {}
  async close() {}

  private emit() { this.listeners.forEach(f => f(new Map<MP, MP>([[0, 'changed' as unknown as MP]]))) }

  private canvas?: OffscreenCanvas
  private render(): Uint16Array {
    const c = this.canvas ??= new OffscreenCanvas(W, H)
    const g = c.getContext('2d', { willReadFrequently: true })!
    g.fillStyle = '#05070c'; g.fillRect(0, 0, W, H)
    g.fillStyle = '#1b2333'; g.fillRect(0, 0, W, 34)
    g.fillStyle = '#e8edf7'; g.font = 'bold 18px system-ui'
    g.fillText(`${String(this.cur + 1).padStart(2, '0')}A  ${NAMES[this.cur]}`, 10, 24)
    const blocks = readBlocks(decodePreset(this.buf)).filter(b => b.path === 0)
    blocks.forEach((b, k) => {
      const x = 14 + k * 37, y = 90
      g.fillStyle = k === this.cursor ? '#ffffff' : '#2a3447'
      g.fillRect(x - 2, y - 2, 30, 30)
      g.fillStyle = b.empty ? '#111722' : b.enabled ? ['#e2504b', '#f2a33a', '#4fb3ff', '#6bd68a', '#b48cff'][b.slot % 5] : '#3b4252'
      g.fillRect(x, y, 26, 26)
    })
    g.strokeStyle = '#5a6a88'; g.beginPath(); g.moveTo(4, 103); g.lineTo(14, 103); g.stroke()
    g.fillStyle = '#9fb0cc'; g.font = '13px system-ui'
    g.fillText(`Knobs: ${this.knobs.join('  ')}`, 10, 170)
    g.fillText(tr(`Último controle: ${this.lastKey || '-'}`, `Last control: ${this.lastKey || '-'}`), 10, 192)
    g.fillText(this.modified ? tr('Editado (não salvo)', 'Edited (not saved)') : tr('Salvo', 'Saved'), 10, 214)
    const img = g.getImageData(0, 0, W, H).data
    // RGB565 with red in the low bits, column-major, bottom-up (what the unit's LCD holds)
    const out = new Uint16Array(W * H)
    for (let x = 0; x < W; x++) for (let y = 0; y < H; y++) {
      const o = 4 * (y * W + x)
      const r = img[o] >> 3, gg = img[o + 1] >> 2, b = img[o + 2] >> 3
      out[x * H + (H - 1 - y)] = r | (gg << 5) | (b << 11)
    }
    return out
  }
}

const tick = () => new Promise(r => setTimeout(r, 60))
