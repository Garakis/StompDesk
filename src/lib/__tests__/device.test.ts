// The service end to end (UsbDevice over UsbLink) against a pretend unit at the WebUSB level.
// Each contract below was first checked on a real HX Stomp; these keep it from breaking.

import { afterEach, describe, expect, it } from 'vitest'
import { EmptySlot, UsbDevice } from '../device'
import { F32, get, num, Str, type MP } from '../msgpack'
import { decodePreset, readBlocks } from '../preset'
import { FakeUnit } from './fakeUnit'
import { clearPreset, copyPreset, pastePreset, readSlotOrNull, renamePreset, swapPresets } from '../library'
import { makeBackup } from '../backup'
import { readSnapshots } from '../preset'

const open: UsbDevice[] = []
async function connect(o?: ConstructorParameters<typeof FakeUnit>[0]) {
  const unit = new FakeUnit(o)
  const dev = await UsbDevice.connect(unit as unknown as USBDevice)
  open.push(dev)
  return { unit, dev }
}
afterEach(async () => { for (const d of open.splice(0)) await d.close().catch(() => {}) })

const strText = (v: MP | undefined) => (v instanceof Str ? new TextDecoder().decode(v.bytes) : undefined)
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

describe('connection', () => {
  it('opens editor and notify, and finds the HXtra commands', async () => {
    const { unit, dev } = await connect()
    expect(unit.claimed).toBe(true)
    expect(dev.label).toBe('HX Stomp')
    expect(dev.features).toEqual({ mirror: true, input: true })
    expect(unit.requests(0x52)).toHaveLength(1)
  })

  it('on stock firmware the HXtra panels stay off', async () => {
    const { dev } = await connect({ hxtra: false })
    expect(dev.features).toEqual({ mirror: false, input: false })
  })

  it('reads a reply split across many USB transfers', async () => {
    const { unit, dev } = await connect()
    unit.splitTransfers = 13
    const blob = await dev.getPresetBlob()
    expect(blob).toEqual(unit.buf)
  })

  it('keeps every stream alive with heartbeats when idle', async () => {
    const { unit } = await connect()
    const before = unit.frames.filter(f => f.flags === 0x10).length
    await sleep(1400)
    expect(unit.frames.filter(f => f.flags === 0x10).length).toBeGreaterThan(before)
  })

  it('reports an unplugged unit', async () => {
    const { unit, dev } = await connect()
    const why = new Promise<string>(res => dev.onDisconnect(res))
    unit.unplug()
    expect(await why).toMatch(/USB desconectado/)
    await expect(dev.current()).rejects.toThrow()
  })

  it('passes notifications on', async () => {
    const { unit, dev } = await connect()
    const got = new Promise<MP>(res => dev.onNotify(res))
    unit.notify(42, new Map<MP, MP>([[0x5c, 1]]))
    const m = await got
    expect(get(m, 105)).toBe(42)
  })

  it('turns a refusal into an error with its code', async () => {
    const { dev } = await connect()
    await expect(dev.getGlobal(999)).rejects.toThrow(/0x18 recusado.*-3/)
  })
})

describe('presets', () => {
  it('reads the current preset and snapshot', async () => {
    const { unit, dev } = await connect()
    unit.preset = 2; unit.snapshot = 1
    expect(await dev.current()).toEqual({ setlist: 0, preset: 2, name: 'AC30 Swell', modified: false, snapshot: 1 })
  })

  it('lists presets by position, not by the inner key', async () => {
    const { dev } = await connect()
    const list = await dev.presetList(0)
    expect(list.slice(0, 4).map(p => p.name)).toEqual(['AC30 TREM', 'AC30 MAIN', 'AC30 Swell', 'Lead'])
    expect(list.map(p => p.index)).toEqual(list.map((_, i) => i))
  })

  it('selects with setlist and preset in their own keys', async () => {
    const { unit, dev } = await connect()
    await dev.select(3, 0)
    const p = unit.requests(0x14)[0].params
    expect([get(p, 0x6b), get(p, 0x6c)]).toEqual([0, 3])
    expect((await dev.current()).name).toBe('Lead')
  })

  it('writes the edit buffer byte for byte', async () => {
    const { unit, dev } = await connect()
    const b = await dev.getPresetBlob()
    b[b.length - 1] ^= 0
    await dev.setPresetBlob(b)
    expect(unit.buf).toEqual(b)
    expect((await dev.current()).modified).toBe(true)
  })

  it('saves with the NUL after the name, through the unit\'s "accepted, later done"', async () => {
    const { unit, dev } = await connect()
    unit.names[5] = 'StompDesk Test'
    await dev.save(0, 5, 'Short')
    expect(strText(get(unit.requests(0x47)[0].params, 0x6d))).toBe('Short\0')
    expect(unit.names[5]).toBe('Short')
  })

  it('recalls snapshots in key 0x5c', async () => {
    const { unit, dev } = await connect()
    await dev.recallSnapshot(2)
    expect(unit.snapshot).toBe(2)
    await expect(dev.recallSnapshot(3)).rejects.toThrow(/-3/)
  })

  it('moves a block with from and to', async () => {
    const { unit, dev } = await connect()
    await dev.moveBlock(1, 5)
    const p = unit.requests(0x2b)[0].params
    expect([get(p, 0x4b), get(p, 0x4c)]).toEqual([1, 5])
  })
})

describe('blocks and knobs', () => {
  it('creates a block and gets the unit\'s entry back', async () => {
    const { unit, dev } = await connect()
    await dev.select(5, 0)
    const entry = await dev.setModel(6, 119)
    expect(num(get(get(get(entry, 20), 24), 25))).toBe(119)
    const d = get(unit.requests(0x28)[0].params, 0x64)
    expect([get(d, 23), get(d, 25), get(d, 26)]).toEqual([false, 119, -1])
  })

  it('makes amp+cab blocks with key 23 and the cab in 26', async () => {
    const { unit, dev } = await connect()
    const entry = await dev.setModel(6, 39, undefined, 2069)
    const d = get(unit.requests(0x28)[0].params, 0x64)
    expect([get(d, 23), get(d, 25), get(d, 26)]).toEqual([true, 39, 2069])
    expect((get(get(get(entry, 20), 12), 4) as MP[]).length).toBe(4)
  })

  it('sends a knob with its index in 0x1c and the sub-address in 0x1a', async () => {
    const { unit, dev } = await connect()
    await dev.setParam(2, 3, new F32(0.25))
    const p = unit.requests(0x1e)[0].params
    expect([get(p, 0x62), get(p, 0x1d), get(p, 0x1a), get(p, 0x1c)]).toEqual([2, true, 0, 3])
    const b = readBlocks(decodePreset(unit.buf)).find(x => x.index === 2)!
    expect((b.params[3] as F32).value).toBeCloseTo(0.25)
  })

  it('is refused a knob sent in the wrong type, as the unit does', async () => {
    const { dev } = await connect()
    await expect(dev.setParam(2, 0, 1)).rejects.toThrow(/-3/)
    await expect(dev.setParam(1, 2, new F32(1))).rejects.toThrow(/-3/)
  })

  it('edits the cab of an amp+cab block with sub-address 1', async () => {
    const { unit, dev } = await connect()
    await dev.setModel(6, 39, undefined, 2069)
    await dev.setParam(6, 3, new F32(0.9), 1)
    const b = readBlocks(decodePreset(unit.buf)).find(x => x.index === 6)!
    expect((b.cabParams[3] as F32).value).toBeCloseTo(0.9)
  })

  it('turns a block off and on', async () => {
    const { unit, dev } = await connect()
    await dev.setEnabled(1, false)
    expect(readBlocks(decodePreset(unit.buf)).find(x => x.index === 1)!.enabled).toBe(false)
    expect(get(unit.requests(0x29)[0].params, 0x3b)).toBe(false)
  })
})

describe('library', () => {
  it('reads and writes slots, with the list entry\'s flags', async () => {
    const { unit, dev } = await connect()
    const doc = await dev.readSlot(0, 3)
    expect(doc).toEqual(unit.slots[3])
    await dev.writeSlot(0, 15, doc, 'Copy')
    const p = unit.requests(0x08, 'librarian')[0].params
    expect([get(p, 123), get(p, 124), get(p, 125), strText(get(p, 0x6d))]).toEqual([false, false, 0, 'Copy\0'])
    expect(unit.slots[15]).toEqual(doc)
  })

  it('opens the librarian once when two calls race', async () => {
    const { unit, dev } = await connect()
    await Promise.all([dev.readSlot(0, 0), dev.listIRs()])
    expect(unit.frames.filter(f => f.flags & 0x01 && f.port === 0x3ef)).toHaveLength(1)
  })

  it('uploads an IR as str16 with its word sum, bracketed by END, and waits for the list', async () => {
    const { unit, dev } = await connect()
    const samples = Float32Array.from({ length: 1500 }, (_, i) => Math.exp(-i / 200) * (i % 2 ? -1 : 1))
    await dev.uploadIR(2, 'Test IR', samples)
    const up = unit.requests(0x09, 'librarian')[0].params
    expect(get(up, 0x6e)).toBeInstanceOf(Str)
    expect(get(up, 0x73)).toBe(3)                       // 1500 samples: declares 2048
    expect(strText(get(up, 0x6d))).toBe('Test IR\0')
    const cmds = unit.log.filter(r => r.svc === 'librarian').map(r => r.cmd)
    expect(cmds[cmds.indexOf(0x09) + 1]).toBe(0xfe)
    expect((await dev.listIRs()).find(i => i.slot === 2)?.name).toBe('Test IR')
  })

  it('refuses an IR the unit could not take, before sending it', async () => {
    const { unit, dev } = await connect()
    await expect(dev.uploadIR(2, 'big', new Float32Array(4096))).rejects.toThrow(/2048/)
    await expect(dev.uploadIR(2, 'nan', Float32Array.of(0, NaN))).rejects.toThrow(/inválidas/)
    expect(unit.requests(0x09, 'librarian')).toHaveLength(0)
  })

  it('renames and clears an IR', async () => {
    const { dev } = await connect()
    await dev.renameIR(0, 'V30 Close')
    expect((await dev.listIRs())[0].name).toBe('V30 Close')
    await dev.clearIR(0)
    expect(await dev.listIRs()).toEqual([])
  })
})

describe('footswitches, controllers and globals', () => {
  it('reads a footswitch 1-based and writes it 0-based', async () => {
    const { unit, dev } = await connect()
    await dev.assignBypass(1, 2)
    await dev.setFootswitchName(2, 'DRIVE')
    await dev.setFootswitchColor(2, 6)
    await dev.setFootswitchMomentary(2, true)
    const f = await dev.getFootswitch(2)
    expect(get(unit.requests(0x21).at(-1)!.params, 0x66)).toBe(3)
    expect(f).toMatchObject({ index: 2, name: 'DRIVE', color: 6, momentary: true })
    expect(f.assignments[0]).toMatchObject({ kind: 'bypass', block: 1 })
  })

  it('clears a name with 0x3c and the colour with 0x3e', async () => {
    const { unit, dev } = await connect()
    await dev.setFootswitchName(0, '  ')
    await dev.setFootswitchColor(0, 0)
    expect(unit.requests(0x3c)).toHaveLength(1)
    expect(unit.requests(0x3e)).toHaveLength(1)
  })

  it('spaces controller commands at least 400 ms apart', async () => {
    const { unit, dev } = await connect()
    await Promise.all([
      dev.assignController(1, 0, 0, 1),
      dev.setControllerRange(1, 0, 0, 'min', new F32(0)),
      dev.setControllerRange(1, 0, 0, 'max', new F32(1)),
      dev.setControllerCC(1, 0, 0, 200),
    ])
    const at = [0x25, 0x41, 0x42, 0x40].map(c => unit.requests(c)[0].at)
    for (let i = 1; i < at.length; i++) expect(at[i] - at[i - 1]).toBeGreaterThanOrEqual(395)
    expect(get(unit.requests(0x40)[0].params, 0x47)).toBe(127)
    expect(get(unit.requests(0x25)[0].params, 0x47)).toBe(4)
  })

  it('reads the Global EQ in one go, matching IDs 190..200, and resets it', async () => {
    const { unit, dev } = await connect()
    await dev.setGlobal(192, new F32(3))
    await dev.setGlobal(203, true)
    const eq = await dev.getGlobalEQ()
    expect(eq.enabled).toBe(true)
    expect(eq.values).toHaveLength(11)
    expect(eq.values[2]).toBe(3)
    const reset = await dev.resetGlobalEQ()
    expect(reset).toEqual({ enabled: false, values: FakeUnit.EQ_DEFAULT.map(Math.fround) })
    expect(unit.requests(0x4d)).toHaveLength(1)
  })

  it('reads and writes globals in the unit\'s own type', async () => {
    const { unit, dev } = await connect()
    const v = await dev.getGlobal(86)
    expect(v).toBeInstanceOf(F32)
    await dev.setGlobal(86, new F32(441))
    expect((unit.globals.get(86) as F32).value).toBe(441)
    await expect(dev.setGlobal(86, 441)).rejects.toThrow(/-3/)
    await expect(dev.setGlobal(11, 1)).rejects.toThrow(/-3/)
  })
})

describe('preset management', () => {
  it('renames with 0x06 and checks the list', async () => {
    const { unit, dev } = await connect()
    await renamePreset(dev, 0, 6, 'Worship Lead')
    expect(unit.names[6]).toBe('Worship Lead')
    expect(strText(get(unit.requests(0x06, 'librarian')[0].params, 0x6d))).toBe('Worship Lead\0')
  })

  it('pastes a copy byte for byte, and swaps two presets', async () => {
    const { unit, dev } = await connect()
    const a = unit.slots[2]!.slice(), b = unit.slots[7]!.slice()
    await pastePreset(dev, 0, 9, await copyPreset(dev, 0, 2))
    expect(unit.slots[9]).toEqual(a)
    expect(unit.names[9]).toBe('AC30 Swell')
    await swapPresets(dev, 0, 2, 7)
    expect([unit.slots[2], unit.slots[7]]).toEqual([b, a])
    expect([unit.names[2], unit.names[7]]).toEqual(['New Preset', 'AC30 Swell'])
  })

  it('gives back what was there when a write does not read back', async () => {
    const { unit, dev } = await connect()
    const before = unit.slots[3]!.slice()
    unit.override = r => (r.svc === 'librarian' && r.cmd === 0x08 ? { status: 1, final: {} } : undefined)   // accepted, never written
    const err = await pastePreset(dev, 0, 3, { doc: unit.slots[0]!, name: 'X', from: 0 }).catch(e => e)
    expect(err.message).toMatch(/voltou diferente/)
    expect(err.before[0].doc).toEqual(before)
  })

  it('clears a preset with 0x10: the slot is left with no document, as on a unit', async () => {
    const { unit, dev } = await connect()
    const doc = unit.slots[3]!.slice()
    const before = await clearPreset(dev, 0, 3)
    expect(before?.doc).toEqual(doc)
    expect(unit.names[3]).toBe('New Preset')
    expect(unit.slots[3]).toBeNull()
    await expect(dev.readSlot(0, 3)).rejects.toBeInstanceOf(EmptySlot)
    expect(await readSlotOrNull(dev, 0, 3)).toBeNull()
    expect(await clearPreset(dev, 0, 3)).toBeNull()                    // clearing again is harmless
    await expect(copyPreset(dev, 0, 3)).rejects.toThrow(/vazio/)
  })

  it('swaps with a cleared slot: moves the preset and clears its old place', async () => {
    const { unit, dev } = await connect()
    const a = unit.slots[2]!.slice()
    await clearPreset(dev, 0, 5)
    await swapPresets(dev, 0, 2, 5)
    expect(unit.slots[5]).toEqual(a)
    expect(unit.names[5]).toBe('AC30 Swell')
    expect(unit.slots[2]).toBeNull()
    await pastePreset(dev, 0, 2, await copyPreset(dev, 0, 5))      // pasting onto a cleared slot
    expect(unit.slots[2]).toEqual(a)
  })

  it('a backup lists cleared slots apart from failures', async () => {
    const { dev } = await connect()
    await clearPreset(dev, 0, 4)
    const names = (await dev.presetList(0)).slice(0, 6)
    const b = await makeBackup(dev, 0, names, () => {})
    expect(b.empty).toEqual([4])
    expect(b.failed).toEqual([])
    expect(b.presets.map(p => p.index)).toEqual([0, 1, 2, 3, 5])
  })
})

describe('snapshots', () => {
  it('reads names, LEDs, tempo and each block\'s bypass', async () => {
    const { unit } = await connect()
    const snaps = readSnapshots(decodePreset(unit.buf))
    expect(snaps.map(s => s.name)).toEqual(['CLEAN', 'DRIVE', 'LEAD'])
    expect(snaps.map(s => s.led)).toEqual([8, 2, 6])
    expect(snaps[0].enabled[3]).toBe(false)
    expect(snaps[1].enabled[3]).toBe(true)
  })

  it('renames, colours, copies and pastes in the edit buffer', async () => {
    const { unit, dev } = await connect()
    await dev.renameSnapshot(1, 'BRIDGE')
    await dev.setSnapshotLed(1, 9)
    expect(strText(get(unit.requests(0x59)[0].params, 0x6d))).toBe('BRIDGE\0')
    await dev.copySnapshot()                       // snapshot 1 (CLEAN) is current
    await dev.recallSnapshot(2)
    await dev.pasteSnapshot()
    const snaps = readSnapshots(decodePreset(await dev.getPresetBlob()))
    expect(snaps[1]).toMatchObject({ name: 'BRIDGE', led: 9 })
    expect(snaps[2].name).toBe('LEAD')
    expect(snaps[2].enabled).toEqual(snaps[0].enabled)
    expect(snaps[2].led).toBe(8)
  })
})
