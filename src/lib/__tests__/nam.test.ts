import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { md5, samplesMd5 } from '../md5'
import { convertNam } from '../nam'
import { parseCapture } from '../hxtra'

describe('md5', () => {
  it('agrees with Node for every length around a block', () => {
    for (const n of [0, 1, 55, 56, 63, 64, 65, 119, 120, 8192]) {
      const b = Uint8Array.from({ length: n }, (_, i) => (i * 31 + 7) & 255)
      expect(md5(b)).toBe(createHash('md5').update(b).digest('hex'))
    }
  })
})

// The user's own captures, when this machine has them: their samples must be the ones on the unit,
// whose IR list gave these MD5s (slots 3..6, read on 2026-12-02).
const DIR = '/Users/garakis/Documents/Music/NAM - AC30 finalistas'
const ON_UNIT: Record<string, string> = {
  'VX TB30 BR Edge0 BAL2 CAB FREE.nam': '6432c068ef9a4013825e15f26d3a37c6',
  "'65 AC30_6 - The Iconic Cleanish.nam": '23f3715613518e4a3b176360d4767b40',
  'AC30-6 TB Brl 2.nam': '96fb08c958d651b6046dfe64e2930ebd',
  'AC30-6 TB Nrm 2.nam': '74f14657fd6dd747061f85ec6920f3bf',
}
const files = existsSync(DIR) ? readdirSync(DIR).flatMap(d => readdirSync(join(DIR, d)).filter(f => f.endsWith('.nam')).map(f => join(DIR, d, f))) : []

describe('.nam to a capture', () => {
  it.skipIf(!files.length)('gives the samples the unit holds, byte for byte', () => {
    for (const f of files) {
      const { samples, info } = convertNam(readFileSync(f, 'utf8'))
      expect(samples).toHaveLength(2048)
      expect(samplesMd5(samples)).toBe(ON_UNIT[f.split('/').pop()!])
      const c = parseCapture(samples)!
      expect(c).not.toBeNull()
      if (info.inputDbu !== null) expect(c.inputDbu).toBeCloseTo(info.inputDbu, 4)
    }
  })
  it('says why a file is refused', () => {
    expect(() => convertNam('not json')).toThrow(/não é um .nam/)
    expect(() => convertNam('{}')).toThrow(/não é um modelo NAM/)
    expect(() => convertNam(JSON.stringify({ architecture: 'WaveNet', config: { layers: [{ channels: 16 }] } }))).toThrow(/A2 Lite/)
  })
})
