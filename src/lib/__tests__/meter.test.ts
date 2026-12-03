import { describe, expect, it } from 'vitest'
import { Ballistics, channelMap, toDb } from '../meter'

describe('the bars', () => {
  it('jump to a peak, fall at 24 dB a second, and hold the peak for 1.5 s', () => {
    const b = new Ballistics()
    b.feed([0.5], [0.1])
    let [c] = b.frame(1000)
    expect(c.peak).toBeCloseTo(toDb(0.5), 6)
    expect(c.rms).toBeCloseTo(-20, 6)
    expect(c.hold).toBeCloseTo(toDb(0.5), 6)
    for (let t = 1100; t < 1500; t += 100) b.frame(t)
    ;[c] = b.frame(1500)                                  // no reading for half a second
    expect(c.peak).toBeCloseTo(toDb(0.5) - 12, 6)
    expect(c.hold).toBeCloseTo(toDb(0.5), 6)
    for (let t = 1600; t < 2600; t += 100) b.frame(t)
    ;[c] = b.frame(2600)
    expect(c.hold).toBeLessThan(toDb(0.5))               // released after 1.5 s
  })
  it('keeps the highest of readings that arrive between two frames', () => {
    const b = new Ballistics()
    b.feed([0.2], [0.05]); b.feed([0.9], [0.05]); b.feed([0.1], [0.05])
    expect(b.frame(1000)[0].peak).toBeCloseTo(toDb(0.9), 6)
  })
  it('lights the clip at full scale until it is cleared', () => {
    const b = new Ballistics()
    b.feed([1], [0.5])
    expect(b.frame(1000)[0].clip).toBe(true)
    b.feed([0.1], [0.05])
    expect(b.frame(1016)[0].clip).toBe(true)
    b.clearClips()
    expect(b.frame(1032)[0].clip).toBe(false)
  })
  it('never falls below the floor', () => {
    const b = new Ballistics()
    b.feed([0], [0])
    expect(b.frame(1000)[0].peak).toBe(-90)
    expect(b.frame(9000)[0].peak).toBe(-90)
  })
})

describe('the channels', () => {
  it('finds the dry guitar on 5/6 only when they come in', () => {
    expect(channelMap(8)).toEqual({ out: [0, 1], dry: [4] })
    expect(channelMap(2)).toEqual({ out: [0, 1], dry: null })
    expect(channelMap(1)).toEqual({ out: [0], dry: null })
  })
})
