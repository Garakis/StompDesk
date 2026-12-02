// WAV files to HX Stomp IRs: the unit keeps 48 kHz mono float samples, at most 2048 of them.

import { tr } from '../i18n'

export const IR_RATE = 48000
export const IR_MAX = 2048

export interface Wav { rate: number; channels: number; frames: number; first: Float32Array }

/** PCM 16/24/32-bit, float 32-bit, plain or WAVE_FORMAT_EXTENSIBLE. Keeps the first channel. */
export function parseWav(buf: ArrayBuffer): Wav {
  const v = new DataView(buf)
  const tag = (o: number) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3))
  if (buf.byteLength < 12 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error(tr('não é um arquivo WAV', 'not a WAV file'))
  let fmt: { format: number; channels: number; rate: number; bits: number } | null = null
  let data: { at: number; len: number } | null = null
  for (let o = 12; o + 8 <= buf.byteLength;) {
    const id = tag(o), len = v.getUint32(o + 4, true)
    if (id === 'fmt ') {
      let format = v.getUint16(o + 8, true)
      if (format === 0xfffe && len >= 26) format = v.getUint16(o + 32, true)   // extensible: the sub-format's first word
      fmt = { format, channels: v.getUint16(o + 10, true), rate: v.getUint32(o + 12, true), bits: v.getUint16(o + 22, true) }
    } else if (id === 'data') {
      data = { at: o + 8, len: Math.min(len, buf.byteLength - o - 8) }
    }
    o += 8 + len + (len & 1)
  }
  if (!fmt || !data) throw new Error(tr('WAV sem os blocos fmt e data', 'WAV without the fmt and data chunks'))
  const { format, channels, rate, bits } = fmt
  const bytes = bits / 8
  if (!channels || ![8, 16, 24, 32, 64].includes(bits)) throw new Error(tr(`formato WAV não suportado (${bits} bits)`, `unsupported WAV format (${bits} bits)`))
  if (format !== 1 && format !== 3) throw new Error(tr('formato WAV não suportado (só PCM ou float)', 'unsupported WAV format (PCM or float only)'))
  const frames = Math.floor(data.len / (bytes * channels))
  const first = new Float32Array(frames)
  for (let i = 0; i < frames; i++) {
    const o = data.at + i * bytes * channels
    let x: number
    if (format === 3) x = bits === 64 ? v.getFloat64(o, true) : v.getFloat32(o, true)
    else if (bits === 8) x = (v.getUint8(o) - 128) / 128
    else if (bits === 16) x = v.getInt16(o, true) / 32768
    else if (bits === 24) x = ((v.getUint8(o) | (v.getUint8(o + 1) << 8) | (v.getInt8(o + 2) << 16))) / 8388608
    else x = v.getInt32(o, true) / 2147483648
    first[i] = x
  }
  return { rate, channels, frames, first }
}

/**
 * 48 kHz, at most 2048 samples. A rate change goes through a windowed-sinc low-pass, so content
 * above the new Nyquist limit doesn't fold back when going down (as tonepush's ir.rs does).
 */
export function prepareIR(w: Wav): { samples: Float32Array; resampled: boolean; truncated: boolean } {
  let s = w.first
  let resampled = false
  if (w.rate !== IR_RATE) {
    const ratio = IR_RATE / w.rate
    const n = Math.min(Math.ceil(s.length * ratio), IR_MAX + 64)
    const cutoff = Math.min(1, ratio)               // as a fraction of the source Nyquist
    const half = 16
    const out = new Float32Array(n)
    for (let i = 0; i < n; i++) {
      const t = i / ratio
      const c = Math.floor(t)
      let acc = 0
      for (let k = c - half + 1; k <= c + half; k++) {
        if (k < 0 || k >= s.length) continue
        const x = t - k
        const sinc = x === 0 ? 1 : Math.sin(Math.PI * x * cutoff) / (Math.PI * x * cutoff)
        const win = 0.5 + 0.5 * Math.cos((Math.PI * x) / half)   // Hann
        acc += s[k] * cutoff * sinc * win
      }
      out[i] = acc
    }
    s = out
    resampled = true
  }
  const truncated = s.length > IR_MAX
  return { samples: truncated ? s.slice(0, IR_MAX) : s, resampled, truncated }
}
