// Screen mirror frames (HXtra command 0x52, src/m4/screen_mirror.s): the LCD's 320x240
// RGB565 framebuffer, column-major and bottom-up, coded as changes since the last frame.
// Port of decode / events / leds in HXtra's tools/hx_mirror.py (GPL-3.0).
//   u16 c: 0 = trailer; c & 0x8000: run of (c-0x8000) copies of the next u16;
//          c & 0x4000: skip (c-0x4000) unchanged pixels; else c literal pixels follow.

export const W = 320, H = 240, PIXELS = W * H
const RUN = 0x8000, SKIP = 0x4000

export function decodeFrame(blob: Uint8Array, prev: Uint16Array | null): Uint16Array | null {
  const n16 = blob.length >> 1
  const hw = new Uint16Array(n16)
  const dv = new DataView(blob.buffer, blob.byteOffset, blob.byteLength)
  for (let i = 0; i < n16; i++) hw[i] = dv.getUint16(2 * i, true)
  const out = prev ? prev.slice() : new Uint16Array(PIXELS)
  let i = 0, n = 0
  while (i < hw.length) {
    let c = hw[i]
    if (c === 0) break
    if (c & RUN) {
      c -= RUN
      if (i + 1 >= hw.length || n + c > PIXELS) return null
      out.fill(hw[i + 1], n, n + c)
      i += 2
    } else if (c & SKIP) {
      c -= SKIP
      if (!prev || n + c > PIXELS) return null
      i += 1
    } else {
      if (i + 1 + c > hw.length || n + c > PIXELS) return null
      out.set(hw.subarray(i + 1, i + 1 + c), n)
      i += 1 + c
    }
    n += c
  }
  return n === PIXELS ? out : null
}

/** Paint a frame into RGBA (top row first), the way tools/hx_mirror.py rgb() turns it. */
export function paint(frame: Uint16Array, rgba: Uint8ClampedArray) {
  for (let x = 0; x < W; x++) {
    const col = x * H
    for (let y = 0; y < H; y++) {
      const v = frame[col + (H - 1 - y)]
      const o = 4 * (y * W + x)
      rgba[o] = ((v & 31) * 255 / 31) | 0
      rgba[o + 1] = (((v >> 5) & 63) * 255 / 63) | 0
      rgba[o + 2] = ((v >> 11) * 255 / 31) | 0
      rgba[o + 3] = 255
    }
  }
}

/** The footswitch rings' LEDs: [{color 0xBBGGRR, mode 0 off / 1 on / 2 blinking}] for FS1..FS3. */
export function leds(blob: Uint8Array): { rgb: string; mode: number }[] | null {
  if (blob.length < 24) return null
  const dv = new DataView(blob.buffer, blob.byteOffset, blob.byteLength)
  const out = []
  for (let k = 0; k < 3; k++) {
    const v = dv.getUint32(blob.length - 24 + 4 * k, true)
    const c = v & 0xffffff
    const r = c & 0xff, g = (c >> 8) & 0xff, b = (c >> 16) & 0xff
    out.push({ rgb: `rgb(${r},${g},${b})`, mode: v >>> 24 })
  }
  return out
}

/** (µs coding the frame, µs sending it) from the trailer every reply ends with. */
export function stats(blob: Uint8Array): [number, number] | null {
  if (blob.length < 10) return null
  const dv = new DataView(blob.buffer, blob.byteOffset, blob.byteLength)
  return [dv.getUint32(blob.length - 8, true), dv.getUint32(blob.length - 4, true)]
}
