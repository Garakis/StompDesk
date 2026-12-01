// The on-unit battery, run against the pretend unit: every case should pass on a well-behaved
// unit, and the writes must refuse to start when a test area isn't empty.

import { afterEach, describe, expect, it } from 'vitest'
import { UsbDevice } from '../device'
import { runBattery, plan, SANDBOX_PRESET, SANDBOX_SLOT, type TestResult } from '../hwtest'
import { blockList, clearSlot, decodePreset, encodePreset } from '../preset'
import { FakeUnit } from './fakeUnit'

function emptied(blob: Uint8Array) {
  const p = decodePreset(blob)
  blockList(p).forEach((_, i) => clearSlot(p, i))
  return encodePreset(p)
}

const open: UsbDevice[] = []
afterEach(async () => { for (const d of open.splice(0)) await d.close().catch(() => {}) })

async function setup(prepare?: (u: FakeUnit) => void) {
  const unit = new FakeUnit({ presets: 128 })
  unit.slots[SANDBOX_PRESET] = emptied(unit.slots[SANDBOX_PRESET])
  unit.slots[SANDBOX_SLOT] = emptied(unit.slots[SANDBOX_SLOT])
  unit.preset = 2; unit.buf = unit.slots[2].slice()
  prepare?.(unit)
  const dev = await UsbDevice.connect(unit as unknown as USBDevice)
  open.push(dev)
  return { unit, dev }
}

async function run(dev: UsbDevice, writes: boolean) {
  const out = new Map<string, TestResult>()
  await runBattery(dev, writes, r => out.set(r.id, r), () => false)
  return [...out.values()]
}

describe('on-unit battery', () => {
  it('passes every read and leaves the unit as it was', async () => {
    const { unit, dev } = await setup()
    const res = await run(dev, false)
    expect(res.map(r => r.id)).toEqual(plan(false).map(r => r.id))
    expect(res.filter(r => r.status !== 'pass')).toEqual([])
    expect([unit.preset, unit.modified]).toEqual([2, false])
  }, 30000)

  it('passes every write in the test areas and returns to the preset it started on', async () => {
    const { unit, dev } = await setup()
    const slot126 = unit.slots[SANDBOX_SLOT].slice()
    const res = await run(dev, true)
    expect(res.filter(r => r.status !== 'pass').map(r => `${r.id}: ${r.detail}`)).toEqual([])
    expect(unit.preset).toBe(2)
    expect(unit.slots[SANDBOX_SLOT]).toEqual(slot126)
    expect(unit.irs.some(i => i.slot === 2)).toBe(false)
    expect(unit.slots[2]).toEqual(unit.buf)
  }, 60000)

  it('writes nothing when a test area is in use', async () => {
    const { unit, dev } = await setup(u => { u.names[SANDBOX_SLOT] = 'My Lead' })
    const res = await run(dev, true)
    expect(res.find(r => r.id === 'sandbox')?.status).toBe('fail')
    expect(res.filter(r => r.group === 'gravação' && r.id !== 'sandbox').every(r => r.status === 'skip')).toBe(true)
    expect(unit.log.some(r => [0x28, 0x15, 0x08, 0x09].includes(r.cmd))).toBe(false)
    expect(unit.preset).toBe(2)
  }, 30000)

  it('writes nothing over an unsaved edit', async () => {
    const { unit, dev } = await setup(u => { u.modified = true })
    const res = await run(dev, true)
    expect(res.find(r => r.id === 'sandbox')?.detail).toMatch(/edição não salva/)
    expect(unit.log.some(r => r.cmd === 0x14)).toBe(false)
  }, 30000)
})
