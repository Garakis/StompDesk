// .hls, HX Edit's setlist file ("Export Setlist" / "Import Setlist").
//
// Read off a file HX Edit 3.71 wrote for an HX Stomp (126 presets):
//
//   { version: 2,
//     meta: { build_sha, device, device_version, modifieddate, application, name, appversion },
//     encoding: "Base64",
//     encoded_data: base64 of zlib( JSON { meta: { name }, presets: [ 126 × preset ] } ),
//     compression: { crc32 (of the JSON, unsigned), decompressed_size, type: "zlib" },
//     schema: "L6Setlist" }
//
// Each preset is the `data` part of a .hlx ({ meta: { name, build_sha }, device, tone,
// device_version }); empty slots carry HX Edit's "New Preset". So a setlist goes through the same
// rules as a single .hlx (hlx.ts and hlxImport.ts), and an import becomes a backup that the restore
// dialog writes slot by slot, each one checked byte by byte.

import type { Catalog } from './catalog'
import { fromHlx } from './hlxImport'
import { BACKUP_FORMAT, type Backup } from './backup'
import { tr } from '../i18n'

type Json = null | boolean | number | string | Json[] | { [k: string]: Json }
type Obj = { [k: string]: Json }
const isObj = (v: Json | undefined): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)

export class HlsError extends Error {}

let table: Uint32Array | null = null
/** CRC-32 (IEEE, as zlib's), unsigned. */
export function crc32(b: Uint8Array) {
  if (!table) {
    table = new Uint32Array(256)
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; table[n] = c >>> 0 }
  }
  let c = 0xffffffff
  for (let i = 0; i < b.length; i++) c = table[(c ^ b[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function toBase64(b: Uint8Array) {
  let s = ''
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000))
  return btoa(s)
}
function fromBase64(s: string) {
  const bin = atob(s.replace(/\s+/g, ''))
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

async function pipe(data: Uint8Array, stream: CompressionStream | DecompressionStream) {
  const out = new Blob([data as BlobPart]).stream().pipeThrough(stream)
  return new Uint8Array(await new Response(out).arrayBuffer())
}
// 'deflate' in the Compression Streams API is the zlib format (RFC 1950), the one HX Edit uses.
const inflate = (b: Uint8Array) => pipe(b, new DecompressionStream('deflate'))
const deflate = (b: Uint8Array) => pipe(b, new CompressionStream('deflate'))

export interface Setlist {
  name: string
  /** HX Edit's per-preset objects, in slot order. */
  presets: Obj[]
  device?: number
  build?: string
}

/** Unpack a .hls. Checks the size and the CRC that the file states. */
export async function readHls(text: string): Promise<Setlist> {
  let f: Obj
  try { f = JSON.parse(text) } catch { throw new HlsError(tr('o arquivo não é JSON', 'the file is not JSON')) }
  if (f.schema !== 'L6Setlist' || typeof f.encoded_data !== 'string') throw new HlsError(tr('não é um setlist do HX Edit (.hls)', 'not an HX Edit setlist (.hls)'))
  const comp = isObj(f.compression) ? f.compression : {}
  if ((comp.type ?? 'zlib') !== 'zlib' || (f.encoding ?? 'Base64') !== 'Base64') throw new HlsError(tr(`codificação desconhecida (${String(f.encoding)}, ${String(comp.type)})`, `unknown encoding (${String(f.encoding)}, ${String(comp.type)})`))
  let raw: Uint8Array
  try { raw = await inflate(fromBase64(f.encoded_data)) } catch { throw new HlsError(tr('os dados do setlist estão corrompidos (zlib)', 'the setlist data is corrupt (zlib)')) }
  if (typeof comp.decompressed_size === 'number' && comp.decompressed_size !== raw.length) throw new HlsError(tr('o tamanho dos dados não bate com o arquivo', 'the data size does not match the file'))
  if (typeof comp.crc32 === 'number' && comp.crc32 >>> 0 !== crc32(raw)) throw new HlsError(tr('o CRC dos dados não bate com o arquivo', 'the data CRC does not match the file'))
  const body = JSON.parse(new TextDecoder().decode(raw)) as Obj
  if (!Array.isArray(body.presets)) throw new HlsError(tr('setlist sem lista de presets', 'setlist without a preset list'))
  const meta = isObj(f.meta) ? f.meta : {}
  return {
    name: String((isObj(body.meta) ? body.meta.name : undefined) ?? meta.name ?? 'Setlist'),
    presets: body.presets.filter(isObj),
    device: typeof meta.device === 'number' ? meta.device : undefined,
    build: typeof meta.build_sha === 'string' ? meta.build_sha : undefined,
  }
}

/** Pack presets (each a .hlx's `data`) into a .hls, as HX Edit writes it. */
export async function makeHls(name: string, presets: Obj[], device: number, deviceVersion: number, build: string): Promise<string> {
  const body: Obj = { meta: { name }, presets: presets.map(p => ({ meta: { name: isObj(p.meta) ? p.meta.name ?? '' : '', build_sha: build }, device, tone: p.tone ?? {}, device_version: p.device_version ?? deviceVersion })) }
  const raw = new TextEncoder().encode(JSON.stringify(body))
  const file: Obj = {
    version: 2,
    meta: { build_sha: build, device, device_version: deviceVersion, modifieddate: Math.floor(Date.now() / 1000), application: 'StompDesk', name, appversion: 0 },
    encoding: 'Base64',
    encoded_data: toBase64(await deflate(raw)),
    compression: { crc32: crc32(raw), decompressed_size: raw.length, type: 'zlib' },
    schema: 'L6Setlist',
  }
  return JSON.stringify(file, null, 2)
}

/** HX Edit's "New Preset", the entry it writes for an empty slot. */
export function newPresetData(device: number, deviceVersion: number, build: string): Obj {
  const snap = (n: number): Obj => ({ '@name': `SNAPSHOT ${n + 1}`, '@tempo': 120, '@valid': false, '@pedalstate': 0, '@ledcolor': 0, '@custom_name': false })
  const input = (n: number): Obj => ({ '@input': n, '@model': 'HelixStomp_AppDSPFlowInput', noiseGate: false, decay: 0.5, threshold: -48 })
  return {
    meta: { name: 'New Preset', build_sha: build },
    device,
    tone: {
      dsp0: {
        inputA: input(1), inputB: input(0),
        outputA: { '@model': 'HelixStomp_AppDSPFlowOutputMain', '@output': 1, gain: 0, pan: 0.5 },
        outputB: { '@model': 'HelixStomp_AppDSPFlowOutputSend', '@output': 0, Type: true, gain: 0, pan: 0.5 },
        split: { '@model': 'HD2_AppDSPFlowSplitY', '@enabled': true, '@no_snapshot_bypass': false, '@position': 0, BalanceA: 0.5, BalanceB: 0.5, bypass: false },
        join: { '@model': 'HD2_AppDSPFlowJoin', '@enabled': true, '@no_snapshot_bypass': false, '@position': 8, 'A Level': 0, 'A Pan': 0.5, 'B Level': 0, 'B Pan': 0.5, 'B Polarity': false, Level: 3 },
      },
      dsp1: {},
      global: {
        '@model': '@global_params', '@topology0': 'A', '@topology1': 0, '@tempo': 120, '@current_snapshot': 0, '@pedalstate': 2,
        '@guitarpad': 0, '@guitarinputZ': 0, '@DtSelect': 2, '@PowercabMode': 0, '@PowercabSelect': 2, '@PowercabVoicing': 0,
        '@cursor_dsp': 0, '@cursor_group': '', '@cursor_path': 0, '@cursor_position': 0,
      },
      snapshot0: snap(0), snapshot1: snap(1), snapshot2: snap(2),
      variax: {
        '@variax_model': 0, '@variax_toneknob': -0.10000002384185791, '@variax_volumeknob': -0.10000002384185791,
        '@variax_lockctrls': 0, '@variax_customtuning': true, '@variax_magmode': false,
        ...Object.fromEntries([1, 2, 3, 4, 5, 6].flatMap(n => [[`@variax_str${n}tuning`, 0], [`@variax_str${n}level`, 1]])),
      },
    },
    device_version: deviceVersion,
  }
}

/**
 * A setlist as a backup the restore dialog can write: each preset turned into the unit's document by
 * the .hlx import rules. Presets the rules refuse go to `failed`, with the reason, and are not written.
 */
export function setlistToBackup(s: Setlist, cat: Catalog, firmware: number, device: string, setlist: number, slots: number): Backup {
  const out: Backup = { format: BACKUP_FORMAT, version: 1, created: new Date().toISOString(), device, setlist, presets: [], irs: [], failed: [] }
  s.presets.slice(0, slots).forEach((p, index) => {
    try {
      const made = fromHlx({ data: p }, cat, firmware)
      out.presets.push({ index, name: made.name, bytes: made.doc.length, l6helix: toBase64(made.doc) })
    } catch (e) {
      const name = String(isObj(p.meta) ? p.meta.name ?? '' : '')
      out.failed.push({ index, error: `${name}: ${(e as Error).message}` })
    }
  })
  return out
}

export function hlsFileName(name: string) {
  return `${name.trim().replace(/[\\/:*?"<>|]+/g, '_') || 'setlist'}.hls`
}
