// MD5 of bytes (RFC 1321), only to compare samples with the MD5 the unit lists for each User IR.

const S = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21]
const K = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) >>> 0)

export function md5(data: Uint8Array): string {
  const n = data.length
  const len = ((n + 8) >>> 6) + 1 << 6
  const buf = new Uint8Array(len)
  buf.set(data)
  buf[n] = 0x80
  const dv = new DataView(buf.buffer)
  dv.setUint32(len - 8, (n * 8) >>> 0, true)
  dv.setUint32(len - 4, Math.floor(n / 0x20000000), true)
  let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476
  const M = new Uint32Array(16)
  for (let o = 0; o < len; o += 64) {
    for (let i = 0; i < 16; i++) M[i] = dv.getUint32(o + 4 * i, true)
    let a = a0, b = b0, c = c0, d = d0
    for (let i = 0; i < 64; i++) {
      let f: number, g: number
      if (i < 16) { f = (b & c) | (~b & d); g = i }
      else if (i < 32) { f = (d & b) | (~d & c); g = (5 * i + 1) % 16 }
      else if (i < 48) { f = b ^ c ^ d; g = (3 * i + 5) % 16 }
      else { f = c ^ (b | ~d); g = (7 * i) % 16 }
      const x = (a + f + K[i] + M[g]) >>> 0
      const s = S[(i >> 4) * 4 + (i % 4)]
      a = d; d = c; c = b
      b = (b + ((x << s) | (x >>> (32 - s)))) >>> 0
    }
    a0 = (a0 + a) >>> 0; b0 = (b0 + b) >>> 0; c0 = (c0 + c) >>> 0; d0 = (d0 + d) >>> 0
  }
  const out = new DataView(new ArrayBuffer(16))
  ;[a0, b0, c0, d0].forEach((w, i) => out.setUint32(4 * i, w, true))
  return Array.from(new Uint8Array(out.buffer), x => x.toString(16).padStart(2, '0')).join('')
}

/** The MD5 the unit lists for an IR: of its samples as float32 LE. */
export function samplesMd5(s: Float32Array): string {
  const b = new Uint8Array(s.length * 4)
  const dv = new DataView(b.buffer)
  s.forEach((x, i) => dv.setFloat32(4 * i, x, true))
  return md5(b)
}
