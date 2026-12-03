// The HX Stomp's editor protocol over WebUSB: the three services HX Edit opens, MessagePack
// requests, and the commands HXtra adds (0x51 UI events, 0x52 screen frames).
// Port of HXtra's tools/hx_ctl.py (Channel, HxCtl), GPL-3.0.

import { decode, encode, F32, get, num, text, Str, type MP } from './msgpack'
import type { GlobalEq } from './eq'
import { ProtocolError, Stream, UsbLink } from './usb'
import { tr } from '../i18n'

const EDITOR = { local: 0x1000, remote: 0x03ed, svc: 6 }
const LIBRARIAN = { local: 0x1001, remote: 0x03ef, svc: 2 }
const NOTIFY = { local: 0x1002, remote: 0x03f0, svc: 4 }

const K_SEQ = 0x66, K_CMD = 0x64, K_PARAMS = 0x65, K_STATUS = 0x67, K_RESULT = 0x68, K_ERR = 0x6f
const K_SETLIST = 0x6b, K_PRESET = 0x6c, K_NAME = 0x6d, K_PBLOB = 0x6e, K_MODIFIED = 0x75
const K_MOVE_FROM = 0x4b, K_MOVE_TO = 0x4c
const K_SNAPSHOT = 0x5c
// setObjectParam: {0x62 object (= index in preset[0][22]), 0x1d true, 0x1a 0 (sub-address), 0x1c knob index, 0x77 value}.
// Knob index in 0x1c (28), not 0x1a (26): tonepush (crmne/tonepush, MIT) checked it on a unit with
// knobs 0..5; our own unit test used knob 0, where both keys are 0 and the two can't be told apart.
// The value must keep its MessagePack type: a float64 for a float32 knob is refused (error -3).
const K_OBJECT = 0x62, K_PARAM_FLAG = 0x1d, K_PARAM_SUB = 0x1a, K_PARAM_INDEX = 0x1c, K_PARAM_VALUE = 0x77

export const CMD = {
  LOAD_PRESET: 0x14,
  SET_EDITBUF: 0x15,
  GET_EDITBUF: 0x16,
  GET_CURRENT: 0x17,
  MOVE_BLOCK: 0x2b,
  SAVE_TO_DEVICE: 0x47,  // HX Edit saveToDevice: {0x6b setlist, 0x6c preset, 0x6d name\0} (checked on a unit)
  RECALL_SNAPSHOT: 0x58, // HX Edit recallSnapshot: {0x5c snapshot} (checked on a unit)
  SET_PARAM: 0x1e,       // HX Edit setObjectParam (checked on a unit, float knobs)
  GET_OBJECT: 0x2d,      // HX Edit getObjectInfo: {0x62 object} -> {13: object, 24: block}
  SET_MODEL: 0x28,       // HX Edit setBlockModel: also creates a block in an empty slot (checked on a unit)
  ENABLE: 0x29,          // HX Edit enableObject: {0x62 object, 0x3b on} (checked on a unit)
  UI_EVENTS: 0x51,     // HXtra HX_USB_INPUT
  SCREEN: 0x52,        // HXtra HX_SCREEN_MIRROR
  LIB_PRESET_LIST: 0x01,
}

export class HxError extends Error {}
/** Librarian 0x04 on a slot cleared by 0x10: the unit answers without a document (seen on a unit). */
export class EmptySlot extends HxError {}
export const PENDING = Symbol('pending')

const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms))

function hdr(a: number, svc: number, len: number) {
  const b = new Uint8Array(8)
  const v = new DataView(b.buffer)
  v.setUint16(0, a, true); v.setUint16(2, svc, true); v.setUint32(4, len, true)
  return b
}

/** Serialises async work: one request at a time on a channel, as the unit expects. */
class Mutex {
  private tail: Promise<unknown> = Promise.resolve()
  run<T>(fn: () => Promise<T>): Promise<T> {
    const job = this.tail.then(fn)
    this.tail = job.catch(() => {})
    return job
  }
}

class Channel {
  seq = 0
  private lock = new Mutex()
  private constructor(public st: Stream, public svc: number, public timeout: number) {}

  static async open(link: UsbLink, spec: typeof EDITOR, timeout = 5000) {
    const st = new Stream(link, spec.local, spec.remote)
    await st.connect()
    const ch = new Channel(st, spec.svc, timeout)
    const sel = new Uint8Array(9)
    const v = new DataView(sel.buffer)
    v.setUint16(0, 1, true); v.setUint16(2, spec.svc, true); v.setUint32(4, 1, true); sel[8] = spec.svc
    await ch.writeRaw(sel)
    const { body } = await ch.readMsg(timeout)
    if (body.length !== 1 || body[0] !== spec.svc) throw new HxError(tr(`serviço ${spec.svc}: resposta inesperada`, `service ${spec.svc}: unexpected reply`))
    return ch
  }

  private async writeRaw(data: Uint8Array) {
    const mx = (this.st.peerMtu || 512) - 16
    for (let i = 0; i < data.length; i += mx) await this.st.write(data.subarray(i, i + mx))
  }

  async readMsg(ms: number) {
    const h = await this.st.read(8, ms, tr('cabeçalho', 'header'))
    const v = new DataView(h.buffer, h.byteOffset, 8)
    const len = v.getUint32(4, true)
    const parts: Uint8Array[] = []
    let got = 0
    while (got < len) {
      const p = await this.st.read(Math.min(len - got, 0x400), ms, tr('corpo', 'body'))
      parts.push(p); got += p.length
      await this.st.windowUpdate()
    }
    if (!len) await this.st.windowUpdate()
    const body = new Uint8Array(len)
    let o = 0
    for (const p of parts) { body.set(p, o); o += p.length }
    return { a: v.getUint16(0, true), svc: v.getUint16(2, true), body }
  }

  request(cmd: number, params: MP = null, ms?: number, pendingWaitMs = 1500): Promise<MP | typeof PENDING> {
    return this.lock.run(async () => {
      const timeout = ms ?? this.timeout
      this.seq = (this.seq + 1) & 0xffff
      const req = encode(new Map<MP, MP>([[K_SEQ, this.seq], [K_CMD, cmd], [K_PARAMS, params]]), { binAsStr: true })
      await this.writeRaw(concat2(hdr(1, this.svc, req.length), req))
      let rep = decode((await this.readMsg(timeout)).body)
      if (!(rep instanceof Map)) throw new HxError(tr(`cmd 0x${cmd.toString(16)}: resposta não é um mapa`, `cmd 0x${cmd.toString(16)}: reply is not a map`))
      if (rep.get(K_STATUS) === 1) {
        // accepted, completes later (on the notify service)
        if (!(await this.st.waitFor(8, pendingWaitMs))) return PENDING
        rep = decode((await this.readMsg(timeout)).body) as Map<MP, MP>
      }
      if (rep.get(K_STATUS) !== 0) {
        const err = get(rep.get(K_RESULT), K_ERR)
        throw new HxError(tr(`cmd 0x${cmd.toString(16)} recusado (status ${String(rep.get(K_STATUS))}, erro ${String(err)})`, `cmd 0x${cmd.toString(16)} refused (status ${String(rep.get(K_STATUS))}, error ${String(err)})`))
      }
      return rep.get(K_RESULT) ?? null
    })
  }

  /** Skip a sequence number: after a bad mirror frame the unit then codes every pixel. */
  skipSeq() { this.seq = (this.seq + 1) & 0xffff }

  close() { return this.st.fin() }
}

function concat2(a: Uint8Array, b: Uint8Array) {
  const o = new Uint8Array(a.length + b.length)
  o.set(a); o.set(b, a.length)
  return o
}

function eqFrom(r: MP | typeof PENDING): GlobalEq {
  const vals = get(r as MP, 55)
  if (!Array.isArray(vals) || vals.length !== 11) throw new HxError(tr('a pedaleira não devolveu o Global EQ', 'the unit did not return the Global EQ'))
  return { enabled: get(r as MP, 63) === true, values: vals.map(v => (v instanceof F32 ? v.value : Number(v))) }
}

export function cleanName(v: MP | undefined): string {
  return (text(v) ?? '').replace(/\0.*$/s, '').trim()
}

export interface IrInfo { slot: number; name: string; md5?: string }

/** LED colours by index, as HX Edit lists them (0 = automatic, the block's own colour). */
const FS_COLOR_NAMES: [string, string][] = [
  ['Automática', 'Auto'], ['Branco', 'White'], ['Vermelho', 'Red'], ['Laranja escuro', 'Dark Orange'], ['Laranja claro', 'Light Orange'],
  ['Amarelo', 'Yellow'], ['Verde', 'Green'], ['Turquesa', 'Turquoise'], ['Azul', 'Blue'], ['Violeta', 'Violet'], ['Rosa', 'Pink'], ['Apagado', 'Off'],
]
/** Footswitch/LED color names by index. Each entry is a getter, so it reads in the current language when used. */
export const FS_COLORS: readonly string[] = FS_COLOR_NAMES.reduce<string[]>((a, [pt, en], i) =>
  Object.defineProperty(a, i, { get: () => tr(pt, en), enumerable: true }), [])

export interface FsAssignment { kind: 'bypass' | 'param'; block: number; sub: number; param: number; label: string; rgb?: number }
export interface Footswitch { index: number; name: string | null; color: number; momentary: boolean; assignments: FsAssignment[] }

export interface Current { setlist: number; preset: number; name: string; modified: boolean; snapshot: number }
export interface PresetName { index: number; name: string }

/** What the UI talks to; the real unit (UsbDevice) and the demo (DemoDevice) both implement it. */
export interface HxDevice {
  readonly label: string
  readonly features: { mirror: boolean; input: boolean }
  current(): Promise<Current>
  presetList(setlist: number): Promise<PresetName[]>
  select(preset: number, setlist: number): Promise<void>
  getPresetBlob(): Promise<Uint8Array>
  setPresetBlob(blob: Uint8Array): Promise<void>
  moveBlock(from: number, to: number): Promise<void>
  /** Write the edit buffer into a preset slot of the unit's memory, with a name. */
  save(setlist: number, preset: number, name: string): Promise<void>
  recallSnapshot(index: number): Promise<void>
  /**
   * Put a model in a slot, live: swaps the model of a block or creates one in an empty slot. The
   * unit fills in the model's default knobs and answers with the new slot entry ({19, 20}).
   * `defaults` is only for the demo, which has no unit to ask.
   */
  setModel(object: number, model: number, defaults?: MP[], cab?: number, cabDefaults?: MP[]): Promise<MP>
  /** A preset as stored in a slot, without loading it (librarian 0x04). */
  readSlot(setlist: number, preset: number): Promise<Uint8Array>
  /** Write a whole preset document into a slot, with its name (librarian 0x08). Overwrites the slot. */
  writeSlot(setlist: number, preset: number, doc: Uint8Array, name: string): Promise<void>
  /** The User IRs: slot, name and the MD5 of the stored samples (librarian 0x0d). */
  listIRs(): Promise<IrInfo[]>
  /**
   * Put an IR in a slot: 48 kHz mono float samples, at most 2048. Waits until the slot list shows it,
   * which is when the unit has finished writing (librarian 0x09).
   */
  uploadIR(slot: number, name: string, samples: Float32Array): Promise<void>
  renameIR(slot: number, name: string): Promise<void>
  clearIR(slot: number): Promise<void>
  /** An IR's stored samples (librarian 0x0b {0x70 slot}: the samples as a string of float32 LE; checked on a unit). */
  readIR(slot: number): Promise<Float32Array>
  /** A footswitch of the edit buffer: 0-based, FS1 = 0 (0x21 takes it 1-based). */
  getFootswitch(fs: number): Promise<Footswitch>
  assignBypass(block: number, fs: number): Promise<void>
  unassignBypass(block: number, fs: number): Promise<void>
  setFootswitchName(fs: number, name: string | null): Promise<void>
  setFootswitchColor(fs: number, color: number): Promise<void>
  setFootswitchMomentary(fs: number, on: boolean): Promise<void>
  /** One Global Setting by its ID (0x18); the unit answers -3 for an ID it doesn't have. */
  getGlobal(id: number): Promise<MP>
  /** Write one Global Setting (0x19), in the type the unit holds. Takes effect at once and persists. */
  setGlobal(id: number, value: MP): Promise<void>
  /** Rename a preset in memory (librarian 0x06, HX Edit setPresetName). */
  renamePreset(setlist: number, preset: number, name: string): Promise<void>
  /** Clear a preset in memory (librarian 0x10, HX Edit deletePreset). */
  deletePreset(setlist: number, preset: number): Promise<void>
  /** Snapshot name (0x59 renameSnapshot) and LED colour (0x62 setSnapshotLEDColor), in the edit buffer. */
  renameSnapshot(index: number, name: string): Promise<void>
  setSnapshotLed(index: number, color: number): Promise<void>
  /** Copy the current snapshot (0x5a) and paste it over the current one (0x5b), as HX Edit's Snapshots menu. */
  copySnapshot(): Promise<void>
  pasteSnapshot(): Promise<void>
  /** The Global EQ in one read (0x4c): on/off and the 11 values of IDs 190..200. */
  getGlobalEQ(): Promise<GlobalEq>
  /** Back to the factory Global EQ (0x4d); answers the new state. */
  resetGlobalEQ(): Promise<GlobalEq>
  /** Put a block's bypass under a controller (source ordinal, 8 MIDI with its CC; source 0 removes it). */
  assignBypassController(block: number, source: number, cc?: number): Promise<void>
  /** Put a parameter under a controller (source ordinal; 0 removes it). */
  assignController(block: number, sub: number, param: number, source: number): Promise<void>
  /** One end of a controller's travel, in the parameter's own units and type. */
  setControllerRange(block: number, sub: number, param: number, end: 'min' | 'max', value: MP): Promise<void>
  setControllerCC(block: number, sub: number, param: number, cc: number): Promise<void>
  /** Turn a block on or off, live. */
  setEnabled(object: number, on: boolean): Promise<void>
  /** One knob of one block, live, without rewriting the edit buffer. */
  setParam(object: number, index: number, value: MP, sub?: 0 | 1): Promise<void>
  screen(): Promise<Uint8Array | null>
  screenFailed(): void
  sendEvents(events: Uint8Array): Promise<void>
  onNotify(cb: (m: MP) => void): () => void
  onDisconnect(cb: (why: string) => void): void
  close(): Promise<void>
}

export class UsbDevice implements HxDevice {
  features = { mirror: false, input: false }
  private listeners = new Set<(m: MP) => void>()
  private stopNotify = false
  private lib?: Channel

  private constructor(private link: UsbLink, private ed: Channel, private nf: Channel | null, public label: string) {}

  static async connect(paired?: USBDevice): Promise<UsbDevice> {
    const link = paired ? await UsbLink.open(paired) : await UsbLink.request()
    try {
      const ed = await Channel.open(link, EDITOR)
      // HX Edit keeps the notify stream open; unread notifications pile up in the unit and it
      // hangs after ~30 preset writes (hx_ctl.py). So it is always open and always drained.
      const nf = await Channel.open(link, NOTIFY)
      const xl = link.dev.productId === 0x4253
      const d = new UsbDevice(link, ed, nf, (link.dev.productName || (xl ? 'HX Stomp XL' : 'HX Stomp')).trim())
      d.drainNotify()
      await d.probe()
      return d
    } catch (e) {
      await link.close().catch(() => {})
      throw e
    }
  }

  /** Which HXtra commands this firmware answers. A stock unit refuses both. */
  private async probe() {
    try {
      const r = await this.ed.request(CMD.SCREEN, null, 3000)
      this.features.mirror = r instanceof Uint8Array || r instanceof Str
    } catch { this.features.mirror = false }
    try {
      await this.ed.request(CMD.UI_EVENTS, new Uint8Array(0), 3000)
      this.features.input = true
    } catch { this.features.input = false }
  }

  private async drainNotify() {
    const nf = this.nf!
    while (!this.stopNotify) {
      try {
        if (!(await nf.st.waitFor(8, 500))) continue
        const { body } = await nf.readMsg(5000)
        let m: MP
        try { m = decode(body) } catch { m = body }
        this.listeners.forEach(f => f(m))
      } catch (e) {
        if (this.stopNotify || e instanceof ProtocolError) return
        await sleep(200)
      }
    }
  }

  onNotify(cb: (m: MP) => void) { this.listeners.add(cb); return () => { this.listeners.delete(cb) } }
  onDisconnect(cb: (why: string) => void) { this.link.onDisconnect = cb }

  async current(): Promise<Current> {
    const r = await this.ed.request(CMD.GET_CURRENT)
    return {
      setlist: num(get(r as MP, K_SETLIST)) ?? 0,
      preset: num(get(r as MP, K_PRESET)) ?? 0,
      name: cleanName(get(r as MP, K_NAME)),
      modified: !!get(r as MP, K_MODIFIED),
      snapshot: num(get(r as MP, K_SNAPSHOT)) ?? 0,
    }
  }

  async presetList(setlist: number): Promise<PresetName[]> {
    const r = await (await this.library()).request(CMD.LIB_PRESET_LIST, new Map<MP, MP>([[K_SETLIST, setlist]]), 8000)
    // The array is in slot order: position = preset number (what 0x14 and 0x17 use). Each entry is
    // {key: {0x6d: name, ...}} whose key is another number (checked on a unit: slot 0 had key 7),
    // so sorting by key, as hx_ctl.preset_names does, scrambles the list.
    const out: PresetName[] = []
    if (Array.isArray(r)) {
      r.forEach((e, index) => {
        if (e instanceof Map) for (const [, info] of e) out.push({ index, name: cleanName(get(info, K_NAME)) })
      })
    }
    return out
  }

  async select(preset: number, setlist: number) {
    await this.ed.request(CMD.LOAD_PRESET, new Map<MP, MP>([[K_SETLIST, setlist], [K_PRESET, preset]]), 10000)
    await sleep(400)
  }

  async getPresetBlob() {
    const r = await this.ed.request(CMD.GET_EDITBUF, null, 8000)
    if (r instanceof Str) return r.bytes
    if (r instanceof Uint8Array) return r
    throw new HxError(tr('o edit buffer não veio como bytes', 'the edit buffer did not come as bytes'))
  }

  async setPresetBlob(blob: Uint8Array) {
    await this.ed.request(CMD.SET_EDITBUF, new Map<MP, MP>([[K_PBLOB, blob]]), 10000)
    await sleep(300)
  }

  async moveBlock(from: number, to: number) {
    await this.ed.request(CMD.MOVE_BLOCK, new Map<MP, MP>([[K_MOVE_FROM, from], [K_MOVE_TO, to]]), 10000)
    await sleep(300)
  }

  async save(setlist: number, preset: number, name: string) {
    // As HX Edit's saveToDevice. The name goes with its terminating NUL, as the unit sends names:
    // without it a shorter name only overwrites the start of the old one ("New Preset" over
    // "StompDesk Test" came out "New PresetTest", on a unit).
    const clean = name.replace(/\0/g, '').slice(0, 16)
    await this.ed.request(CMD.SAVE_TO_DEVICE,
      new Map<MP, MP>([[K_SETLIST, setlist], [K_PRESET, preset], [K_NAME, Str.of(clean + '\0')]]), 15000, 4000)
    await sleep(800)
  }

  async recallSnapshot(index: number) {
    await this.ed.request(CMD.RECALL_SNAPSHOT, new Map<MP, MP>([[K_SNAPSHOT, index]]), 5000)
  }

  async setModel(object: number, model: number, _defaults?: MP[], cab?: number) {
    // With a cab: {23 true, 25 amp, 26 cab} makes an amp+cab block (checked on a unit: type 33 with a
    // mic-IR cab, 18 with a classic one; the unit fills both knob groups, the cab's in body[12]).
    const paired = cab !== undefined && cab >= 0
    const r = await this.ed.request(CMD.SET_MODEL, new Map<MP, MP>([
      [K_OBJECT, object], [0x64, new Map<MP, MP>([[23, paired], [25, model], [26, paired ? cab : -1]])],
    ]), 8000)
    const entry = get(r as MP, 24)
    if (!(entry instanceof Map)) throw new HxError(tr('a pedaleira não devolveu o bloco novo', 'the unit did not return the new block'))
    return entry
  }

  // One opening shared by everyone: two SYNs on the same port at once leave the second unanswered.
  private libOpening?: Promise<Channel>
  private library() {
    if (!this.libOpening) {
      this.libOpening = Channel.open(this.link, LIBRARIAN)
      this.libOpening.then(ch => { this.lib = ch }, () => { this.libOpening = undefined })
    }
    return this.libOpening
  }

  async readSlot(setlist: number, preset: number) {
    const lib = await this.library()
    const r = await lib.request(0x04, new Map<MP, MP>([[K_SETLIST, setlist], [K_PRESET, preset]]), 10000)
    if (r instanceof Str) return r.bytes
    if (r instanceof Uint8Array) return r
    throw new EmptySlot(tr(`o preset ${preset + 1} está vazio (apagado)`, `preset ${preset + 1} is empty (cleared)`))
  }

  async writeSlot(setlist: number, preset: number, doc: Uint8Array, name: string) {
    // Checked on a unit (slot 126): content written byte for byte, name shown in the list. The keys
    // 123, 124 and 125 echo the list entry's flags (false, false, 0 on every preset seen). Answers
    // "accepted" (status 1); the caller reads the slot back to know it landed.
    const lib = await this.library()
    const clean = name.replace(/\0/g, '').slice(0, 16)
    await lib.request(0x08, new Map<MP, MP>([
      [K_SETLIST, setlist], [K_PRESET, preset], [K_NAME, Str.of(clean + '\0')],
      [123, false], [124, false], [125, 0], [K_PBLOB, doc],
    ]), 15000, 4000)
  }

  // ---- IRs, as tonepush (crmne/tonepush, MIT) works them out on an HX Stomp 3.80: the librarian's
  // BEGIN (0xff) and END (0xfe) bracket an operation; without END after an upload the unit stays on
  // "transferring data". The declared length (0x72 × 256 × 2^0x73 samples) must never be shorter than
  // the data: longer data than declared wedges the unit until its 9 V supply is pulled.
  private async irBootstrap(lib: Channel) {
    await lib.request(0xfe, new Map(), 5000)                                     // END
    await lib.request(0x00, null, 5000)                                          // setlists
    await lib.request(CMD.LIB_PRESET_LIST, new Map<MP, MP>([[K_SETLIST, 0], [0x65, 2]]), 8000)
    await lib.request(0x70, null, 5000)                                          // ready
    const irs = await lib.request(0x0d, new Map<MP, MP>([[0x65, 2]]), 10000)
    await lib.request(0xff, new Map(), 5000)                                     // BEGIN
    return irs
  }

  private async waitIRs(done: (irs: IrInfo[]) => boolean, ms = 30000) {
    const end = Date.now() + ms
    while (Date.now() < end) {
      if (done(await this.listIRs())) return true
      await sleep(400)
    }
    return false
  }

  async uploadIR(slot: number, name: string, samples: Float32Array) {
    if (!samples.length) throw new HxError(tr('IR vazio', 'empty IR'))
    if (samples.length > 2048) throw new HxError(tr(`${samples.length} amostras: a HX Stomp guarda no máximo 2048`, `${samples.length} samples: the HX Stomp holds at most 2048`))
    if (samples.some(x => !Number.isFinite(x))) throw new HxError(tr('o IR tem amostras inválidas', 'the IR has invalid samples'))
    const clean = name.replace(/\0/g, '').trim().slice(0, 31) || `IR ${slot + 1}`
    const code = samples.length <= 1024 ? 2 : 3          // declares 1024 or 2048 samples, never fewer than sent
    const lib = await this.library()
    const held = await this.irBootstrap(lib)
    const holds = (irs: IrInfo[]) => irs.some(i => i.slot === slot && i.name.trim() === clean)
    const before = Array.isArray(held) ? held : []
    const already = before.some(e => e instanceof Map && num(e.get(0x70)) === slot && cleanName(e.get(K_NAME)) === clean)
    if (already) {
      // the same name in the slot would look finished before the write starts: empty it first
      await lib.request(0x0f, new Map<MP, MP>([[0x70, slot]]), 8000)
      await lib.request(0xfe, new Map(), 5000)
      if (!(await this.waitIRs(irs => !irs.some(i => i.slot === slot)))) throw new HxError(tr(`o slot ${slot + 1} não esvaziou`, `slot ${slot + 1} did not empty`))
      await this.irBootstrap(lib)
    }
    const bytes = new Uint8Array(samples.length * 4)
    const dv = new DataView(bytes.buffer)
    let sum = 0
    samples.forEach((x, i) => dv.setFloat32(4 * i, x, true))
    for (let i = 0; i < bytes.length; i += 4) sum = (sum + dv.getUint32(i, true)) >>> 0
    await lib.request(0x09, new Map<MP, MP>([
      [0x70, slot], [0x71, sum], [K_NAME, Str.of(clean + '\0')], [0x72, 1], [0x73, code],
      // samples as str16, as HX Edit sends them (tonepush's capture 07-ir-upload.log: 6e da 20 00);
      // as bin16 the unit refuses the upload (error -3, seen on our unit)
      [123, false], [124, false], [125, 0], [K_PBLOB, bytes],
    ]), 20000, 4000)
    await lib.request(0xfe, new Map(), 5000)                                       // END
    if (!(await this.waitIRs(holds))) throw new HxError(tr(`a pedaleira aceitou o IR, mas o slot ${slot + 1} ainda não mostra "${clean}"`, `the unit accepted the IR, but slot ${slot + 1} does not show "${clean}" yet`))
  }

  async renameIR(slot: number, name: string) {
    const lib = await this.library()
    const clean = name.replace(/\0/g, '').trim().slice(0, 31)
    await this.irBootstrap(lib)
    await lib.request(0x0a, new Map<MP, MP>([[0x70, slot], [K_NAME, Str.of(clean + '\0')]]), 8000)
    await lib.request(0xfe, new Map(), 5000)
    await sleep(750)
  }

  async clearIR(slot: number) {
    const lib = await this.library()
    await this.irBootstrap(lib)
    await lib.request(0x0f, new Map<MP, MP>([[0x70, slot]]), 8000)
    await lib.request(0xfe, new Map(), 5000)
    if (!(await this.waitIRs(irs => !irs.some(i => i.slot === slot)))) throw new HxError(tr(`o slot ${slot + 1} não esvaziou`, `slot ${slot + 1} did not empty`))
  }

  async readIR(slot: number) {
    const lib = await this.library()
    const r = await lib.request(0x0b, new Map<MP, MP>([[0x70, slot]]), 8000)
    const b = r instanceof Uint8Array ? r : r && typeof r === 'object' && 'bytes' in r ? (r as { bytes: Uint8Array }).bytes : null
    if (!b) throw new HxError(tr(`o slot ${slot + 1} não devolveu amostras`, `slot ${slot + 1} returned no samples`))
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength)
    const out = new Float32Array(b.byteLength >> 2)
    for (let i = 0; i < out.length; i++) out[i] = dv.getFloat32(4 * i, true)
    return out
  }

  async listIRs() {
    const lib = await this.library()
    const r = await lib.request(0x0d, new Map<MP, MP>([[0x65, 2]]), 10000)
    const out: IrInfo[] = []
    if (Array.isArray(r)) for (const e of r) {
      if (!(e instanceof Map)) continue
      out.push({ slot: num(e.get(0x70)) ?? out.length, name: cleanName(e.get(K_NAME)), md5: text(e.get(0x68))?.replace(/\0.*$/s, '') })
    }
    return out.sort((a, b) => a.slot - b.slot)
  }

  // ---- footswitches (all checked on a unit, in an empty preset): 0x21 read, 0x38/0x39 a block's bypass
  // on or off a switch, 0x3b/0x3c name, 0x3d/0x3e LED colour by index, 0x3a momentary. The switch is
  // key 0x66, 0-based everywhere but in 0x21.
  async getFootswitch(fs: number): Promise<Footswitch> {
    const r = await this.ed.request(0x21, new Map<MP, MP>([[0x66, fs + 1]]), 4000)
    const list = get(r as MP, 67)
    const assignments: FsAssignment[] = []
    if (Array.isArray(list)) for (const a of list) {
      const t = get(a, 69)
      assignments.push({
        kind: get(a, 68) === 1 ? 'bypass' : 'param',
        block: num(get(t, 0x62)) ?? -1, sub: num(get(t, 0x1a)) ?? 0, param: num(get(t, 0x1c)) ?? 0,
        label: cleanName(get(t, K_NAME)), rgb: num(get(a, 66)),
      })
    }
    const name = get(r as MP, K_NAME)
    return { index: fs, name: name == null ? null : cleanName(name), color: num(get(r as MP, 66)) ?? 0, momentary: get(r as MP, 65) === true, assignments }
  }

  async assignBypass(block: number, fs: number) {
    await this.ed.request(0x38, new Map<MP, MP>([[K_OBJECT, block], [0x66, fs]]), 5000)
  }

  async unassignBypass(block: number, fs: number) {
    await this.ed.request(0x39, new Map<MP, MP>([[K_OBJECT, block], [0x66, fs]]), 5000)
  }

  async setFootswitchName(fs: number, name: string | null) {
    const clean = name?.replace(/\0/g, '').trim().slice(0, 16)
    if (clean) await this.ed.request(0x3b, new Map<MP, MP>([[0x66, fs], [K_NAME, Str.of(clean + '\0')]]), 5000)
    else await this.ed.request(0x3c, new Map<MP, MP>([[0x66, fs]]), 5000)
  }

  async setFootswitchColor(fs: number, color: number) {
    if (color > 0) await this.ed.request(0x3d, new Map<MP, MP>([[0x66, fs], [0x42, color]]), 5000)
    else await this.ed.request(0x3e, new Map<MP, MP>([[0x66, fs]]), 5000)
  }

  async setFootswitchMomentary(fs: number, on: boolean) {
    await this.ed.request(0x3a, new Map<MP, MP>([[0x66, fs], [0x41, on]]), 5000)
  }

  // ---- Global Settings: 0x18 {0x76 id} -> {0x76, 0x77 value}; 0x19 {0x76, 0x77} writes.
  async getGlobal(id: number): Promise<MP> {
    const r = await this.ed.request(0x18, new Map<MP, MP>([[0x76, id]]), 3000)
    return get(r as MP, 0x77) ?? null
  }

  async setGlobal(id: number, value: MP) {
    await this.ed.request(0x19, new Map<MP, MP>([[0x76, id], [0x77, value]]), 5000)
  }

  async getGlobalEQ() { return eqFrom(await this.ed.request(0x4c, new Map(), 4000)) }

  // ---- preset management and snapshots: command numbers and keys from HX Edit 3.82's
  // HelixLibrarianService::setPresetName/deletePreset and HelixEditorService::renameSnapshot,
  // setSnapshotLEDColor, copyCurrentSnapshot, pasteToCurrentSnapshot.
  async renamePreset(setlist: number, preset: number, name: string) {
    const lib = await this.library()
    const clean = name.replace(/\0/g, '').trim().slice(0, 16)
    await lib.request(0x06, new Map<MP, MP>([[K_SETLIST, setlist], [K_PRESET, preset], [K_NAME, Str.of(clean + '\0')]]), 8000, 3000)
  }

  async deletePreset(setlist: number, preset: number) {
    const lib = await this.library()
    await lib.request(0x10, new Map<MP, MP>([[K_SETLIST, setlist], [K_PRESET, preset]]), 10000, 4000)
  }

  async renameSnapshot(index: number, name: string) {
    const clean = name.replace(/\0/g, '').trim().slice(0, 16)
    await this.ed.request(0x59, new Map<MP, MP>([[K_SNAPSHOT, index], [K_NAME, Str.of(clean + '\0')]]), 5000)
  }

  async setSnapshotLed(index: number, color: number) {
    await this.ed.request(0x62, new Map<MP, MP>([[K_SNAPSHOT, index], [0x42, color]]), 5000)
  }

  async copySnapshot() { await this.ed.request(0x5a, new Map(), 5000) }
  async pasteSnapshot() { await this.ed.request(0x5b, new Map(), 5000) }
  async resetGlobalEQ() { return eqFrom(await this.ed.request(0x4d, new Map(), 6000)) }

  // ---- controller assignments (each checked on a unit, one at a time, in an empty preset):
  // 0x25 assign {98, 26 sub, 28 param, 29 true, 74 source, 71 4 (0 to remove), 129 false},
  // 0x41 / 0x42 the travel's ends {98, 29, 26, 28, 119 value}, 0x40 a parameter's CC {98, 29, 26, 28, 71 cc}.
  // A first run that sent them 300 ms apart froze the unit (screen included, power cycle needed); one
  // at a time they all worked. So these go out one by one, spaced.
  private ctlChain: Promise<unknown> = Promise.resolve()
  private ctlLast = 0
  private paced(fn: () => Promise<unknown>) {
    const job = this.ctlChain.then(async () => {
      const wait = this.ctlLast + 400 - Date.now()
      if (wait > 0) await sleep(wait)
      try { await fn() } finally { this.ctlLast = Date.now() }
    })
    this.ctlChain = job.catch(() => {})
    return job as Promise<void>
  }

  assignBypassController(block: number, source: number, cc = 0) {
    // as HX Edit's assignControllerBypass sends it, with its fixed 5 and 300 (checked on a unit)
    return this.paced(() => this.ed.request(0x25, new Map<MP, MP>([
      [K_OBJECT, block], [0x5f, 5], [0x60, 300], [0x4a, source], [0x47, source ? Math.max(0, Math.min(127, Math.round(cc))) : 0],
    ]), 6000))
  }

  assignController(block: number, sub: number, param: number, source: number) {
    return this.paced(() => this.ed.request(0x25, new Map<MP, MP>([
      [K_OBJECT, block], [0x1a, sub], [0x1c, param], [0x1d, true], [0x4a, source], [0x47, source ? 4 : 0], [129, false],
    ]), 6000))
  }

  setControllerRange(block: number, sub: number, param: number, end: 'min' | 'max', value: MP) {
    return this.paced(() => this.ed.request(end === 'min' ? 0x41 : 0x42, new Map<MP, MP>([
      [K_OBJECT, block], [0x1d, true], [0x1a, sub], [0x1c, param], [0x77, value],
    ]), 6000))
  }

  setControllerCC(block: number, sub: number, param: number, cc: number) {
    return this.paced(() => this.ed.request(0x40, new Map<MP, MP>([
      [K_OBJECT, block], [0x1d, true], [0x1a, sub], [0x1c, param], [0x47, Math.max(0, Math.min(127, Math.round(cc)))],
    ]), 6000))
  }

  async setEnabled(object: number, on: boolean) {
    await this.ed.request(CMD.ENABLE, new Map<MP, MP>([[K_OBJECT, object], [0x3b, on]]), 3000)
  }

  async setParam(object: number, index: number, value: MP, sub: 0 | 1 = 0) {
    // sub-address 0 = the block's model, 1 = the cab of an amp+cab block (checked on a unit; 2 is refused)
    await this.ed.request(CMD.SET_PARAM, new Map<MP, MP>([
      [K_OBJECT, object], [K_PARAM_FLAG, true], [K_PARAM_SUB, sub], [K_PARAM_INDEX, index], [K_PARAM_VALUE, value],
    ]), 3000)
  }

  async screen() {
    const r = await this.ed.request(CMD.SCREEN, null, 5000)
    if (r instanceof Str) return r.bytes
    if (r instanceof Uint8Array) return r
    return null
  }

  screenFailed() { this.ed.skipSeq() }

  async sendEvents(events: Uint8Array) {
    await this.ed.request(CMD.UI_EVENTS, events, 3000)
  }

  async close() {
    this.stopNotify = true
    await this.link.close()
  }
}
