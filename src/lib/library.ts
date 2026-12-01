// Preset management in the unit's memory: copy, paste, swap, clear. Each write goes through the
// librarian's 0x08 (checked byte for byte on a unit) and is read back; a write that doesn't read
// back the same throws, with what was in the slot before so nothing is lost.

import type { HxDevice } from './device'

export interface PresetClip { doc: Uint8Array; name: string; from: number }

export class LibraryError extends Error {
  constructor(msg: string, public before?: { preset: number; doc: Uint8Array; name: string }[]) { super(msg) }
}

const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i])

async function nameOf(dev: HxDevice, setlist: number, preset: number) {
  return (await dev.presetList(setlist))[preset]?.name ?? ''
}

export async function copyPreset(dev: HxDevice, setlist: number, preset: number): Promise<PresetClip> {
  return { doc: await dev.readSlot(setlist, preset), name: await nameOf(dev, setlist, preset), from: preset }
}

/** Write doc and name into a slot and read both back. */
async function put(dev: HxDevice, setlist: number, preset: number, doc: Uint8Array, name: string) {
  await dev.writeSlot(setlist, preset, doc, name)
  const back = await dev.readSlot(setlist, preset)
  if (!same(back, doc)) throw new Error(`o preset ${preset + 1} voltou diferente do que foi gravado`)
  const got = await nameOf(dev, setlist, preset)
  if (got !== name.slice(0, 16)) throw new Error(`o preset ${preset + 1} ficou com o nome "${got}"`)
}

export async function pastePreset(dev: HxDevice, setlist: number, preset: number, clip: PresetClip) {
  const before = { preset, doc: await dev.readSlot(setlist, preset), name: await nameOf(dev, setlist, preset) }
  try { await put(dev, setlist, preset, clip.doc, clip.name) } catch (e) { throw new LibraryError((e as Error).message, [before]) }
}

/** Swap two presets: both read first, then each written and checked. */
export async function swapPresets(dev: HxDevice, setlist: number, a: number, b: number) {
  if (a === b) return
  const A = await copyPreset(dev, setlist, a), B = await copyPreset(dev, setlist, b)
  const before = [{ preset: a, doc: A.doc, name: A.name }, { preset: b, doc: B.doc, name: B.name }]
  try {
    await put(dev, setlist, a, B.doc, B.name)
    await put(dev, setlist, b, A.doc, A.name)
  } catch (e) { throw new LibraryError((e as Error).message, before) }
}

export async function renamePreset(dev: HxDevice, setlist: number, preset: number, name: string) {
  const clean = name.replace(/\0/g, '').trim().slice(0, 16)
  if (!clean) throw new Error('nome vazio')
  await dev.renamePreset(setlist, preset, clean)
  const got = await nameOf(dev, setlist, preset)
  if (got !== clean) throw new Error(`a pedaleira mostra "${got}"`)
}

export async function clearPreset(dev: HxDevice, setlist: number, preset: number) {
  const before = { preset, doc: await dev.readSlot(setlist, preset), name: await nameOf(dev, setlist, preset) }
  try {
    await dev.deletePreset(setlist, preset)
  } catch (e) { throw new LibraryError((e as Error).message, [before]) }
  return before
}
