// The HX Stomp's Global EQ: three peaking bands, a low cut and a high cut on the outputs.
//
// Command 0x4c reads it all at once: {63 on, 55 [11 floats]}. The eleven are Global Settings 190..200
// in the same order (checked on a unit, value for value), and 203 is on/off, so writing goes through
// 0x19 like any other global setting. 0x4d resets it (HX Edit resetGlobalEQ).

export const EQ_FIRST_ID = 190
export const EQ_ENABLED_ID = 203

export interface EqParam { label: string; min: number; max: number; step: number; unit: string; log?: boolean }

/** In 0x4c / ID order. Ranges cover what the unit showed; the unit has the last word (the panel reads back). */
export const EQ_PARAMS: EqParam[] = [
  { label: 'Low Freq', min: 20, max: 1000, step: 1, unit: 'Hz', log: true },
  { label: 'Low Q', min: 0.1, max: 10, step: 0.01, unit: '' },
  { label: 'Low Gain', min: -12, max: 12, step: 0.1, unit: 'dB' },
  { label: 'Mid Freq', min: 100, max: 10000, step: 1, unit: 'Hz', log: true },
  { label: 'Mid Q', min: 0.1, max: 10, step: 0.01, unit: '' },
  { label: 'Mid Gain', min: -12, max: 12, step: 0.1, unit: 'dB' },
  { label: 'High Freq', min: 1000, max: 20000, step: 1, unit: 'Hz', log: true },
  { label: 'High Q', min: 0.1, max: 10, step: 0.01, unit: '' },
  { label: 'High Gain', min: -12, max: 12, step: 0.1, unit: 'dB' },
  { label: 'Low Cut', min: 20, max: 1000, step: 1, unit: 'Hz', log: true },
  { label: 'High Cut', min: 1000, max: 20100, step: 1, unit: 'Hz', log: true },
]

export interface GlobalEq { enabled: boolean; values: number[] }

const SR = 48000

/** Magnitude in dB of an RBJ biquad (b0 b1 b2 a0 a1 a2) at f. */
function biquadDb(c: number[], f: number) {
  const w = (2 * Math.PI * f) / SR
  const cos1 = Math.cos(w), sin1 = Math.sin(w), cos2 = Math.cos(2 * w), sin2 = Math.sin(2 * w)
  const nr = c[0] + c[1] * cos1 + c[2] * cos2, ni = -(c[1] * sin1 + c[2] * sin2)
  const dr = c[3] + c[4] * cos1 + c[5] * cos2, di = -(c[4] * sin1 + c[5] * sin2)
  return 10 * Math.log10((nr * nr + ni * ni) / (dr * dr + di * di))
}

function peaking(f0: number, q: number, gain: number) {
  const A = 10 ** (gain / 40), w = (2 * Math.PI * f0) / SR, alpha = Math.sin(w) / (2 * q)
  return [1 + alpha * A, -2 * Math.cos(w), 1 - alpha * A, 1 + alpha / A, -2 * Math.cos(w), 1 - alpha / A]
}

function pass(kind: 'hp' | 'lp', f0: number) {
  const w = (2 * Math.PI * Math.min(f0, SR / 2 - 100)) / SR, alpha = Math.sin(w) / (2 * Math.SQRT1_2), cos = Math.cos(w)
  return kind === 'hp'
    ? [(1 + cos) / 2, -(1 + cos), (1 + cos) / 2, 1 + alpha, -2 * cos, 1 - alpha]
    : [(1 - cos) / 2, 1 - cos, (1 - cos) / 2, 1 + alpha, -2 * cos, 1 - alpha]
}

/**
 * The curve's shape, for drawing: textbook filters (peaking bands, 2nd-order cuts), not the unit's
 * own DSP. The low cut at its minimum and the high cut at its maximum count as off.
 */
export function eqResponse(v: number[], f: number) {
  let db = 0
  for (const b of [0, 3, 6]) if (Math.abs(v[b + 2]) > 0.01) db += biquadDb(peaking(v[b], Math.max(0.05, v[b + 1]), v[b + 2]), f)
  if (v[9] > EQ_PARAMS[9].min + 0.5) db += biquadDb(pass('hp', v[9]), f)
  if (v[10] < EQ_PARAMS[10].max - 0.5) db += biquadDb(pass('lp', v[10]), f)
  return db
}

export function formatEq(p: EqParam, v: number) {
  if (p.label === 'Low Cut' && v <= p.min + 0.5) return 'Off'
  if (p.label === 'High Cut' && v >= p.max - 0.5) return 'Off'
  if (p.unit === 'Hz') return v >= 1000 ? `${(v / 1000).toFixed(v >= 10000 ? 1 : 2)} kHz` : `${Math.round(v)} Hz`
  if (p.unit === 'dB') { const t = v.toFixed(1); return `${Number(t) > 0 ? '+' : ''}${t === '-0.0' ? '0.0' : t} dB` }
  return v.toFixed(2)
}
