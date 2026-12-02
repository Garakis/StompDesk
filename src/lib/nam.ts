// A .nam capture (NAM A2 Lite) as the samples of a User IR, with HXtra's own converter
// (vendor/nam2ir-core.js): the same bytes as HXtra's setup page and tools/nam2ir.py.

import NAM2IR, { type NamInfo } from './vendor/nam2ir-core'
import { parseWav } from './wav'
import { tr } from '../i18n'

export interface NamCapture { samples: Float32Array; info: NamInfo }

// The converter's refusals, as the app says them
const SAYS: [RegExp, string, string][] = [
  [/not valid JSON/i, 'o arquivo não é um .nam (não é JSON)', 'the file is not a .nam (not JSON)'],
  [/not a NAM model file/i, 'o arquivo não é um modelo NAM', 'the file is not a NAM model'],
  [/No 3-channel A2 Lite model/i, 'não é uma captura A2 Lite: o NAM A2 Lite do HXtra só toca capturas A2 Lite (3 canais)', 'not an A2 Lite capture: the HXtra NAM A2 Lite only plays A2 Lite captures (3 channels)'],
  [/Trained at (\d+) Hz/i, 'treinada a $1 Hz; a HX Stomp roda a 48 kHz e não converte, então soaria errado', 'trained at $1 Hz; the HX Stomp runs at 48 kHz and does not convert, so it would sound wrong'],
  [/Not an A2 Lite capture the kernel can run: (.*)\./i, 'o formato não é o do A2 Lite que o HXtra roda ($1)', 'the format is not the A2 Lite one HXtra runs ($1)'],
]

export function convertNam(text: string): NamCapture {
  let r: { wav: Uint8Array; info: NamInfo }
  try { r = NAM2IR.convert(text) } catch (e) {
    const msg = (e as Error).message
    for (const [re, pt, en] of SAYS) {
      const m = msg.match(re)
      if (m) throw new Error(tr(pt, en).replace('$1', m[1] ?? ''))
    }
    throw new Error(msg)
  }
  const w = parseWav(r.wav.buffer.slice(r.wav.byteOffset, r.wav.byteOffset + r.wav.byteLength) as ArrayBuffer)
  return { samples: w.first, info: r.info }
}
