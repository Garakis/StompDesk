// Preset management in the unit's memory: copy, paste, swap, clear. Each write goes through the
// librarian's 0x08 (checked byte for byte on a unit) and is read back; a write that doesn't read
// back the same throws, with what was in the slot before so nothing is lost.
//
// A slot cleared by 0x10 has no document at all: 0x04 on it answers without one (seen on a unit).
// Such a slot reads here as null, and a swap with it moves the other preset and clears its old place.

import { EmptySlot, type HxDevice } from './device'
import { tr } from '../i18n'

export interface PresetClip { doc: Uint8Array; name: string; from: number }
export interface Kept { preset: number; doc: Uint8Array; name: string }

export class LibraryError extends Error {
  constructor(msg: string, public before?: Kept[]) { super(msg) }
}

const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i])

async function nameOf(dev: HxDevice, setlist: number, preset: number) {
  return (await dev.presetList(setlist))[preset]?.name ?? ''
}

/** The slot's document, or null when the slot was cleared and holds none. */
export async function readSlotOrNull(dev: HxDevice, setlist: number, preset: number) {
  try { return await dev.readSlot(setlist, preset) } catch (e) {
    if (e instanceof EmptySlot) return null
    throw e
  }
}

async function keep(dev: HxDevice, setlist: number, preset: number): Promise<Kept | null> {
  const doc = await readSlotOrNull(dev, setlist, preset)
  return doc ? { preset, doc, name: await nameOf(dev, setlist, preset) } : null
}

export async function copyPreset(dev: HxDevice, setlist: number, preset: number): Promise<PresetClip> {
  const k = await keep(dev, setlist, preset)
  if (!k) throw new Error(tr(`o preset ${preset + 1} está vazio: não há o que copiar`, `preset ${preset + 1} is empty: there is nothing to copy`))
  return { doc: k.doc, name: k.name, from: preset }
}

/** Write doc and name into a slot and read both back. */
async function put(dev: HxDevice, setlist: number, preset: number, doc: Uint8Array, name: string) {
  await dev.writeSlot(setlist, preset, doc, name)
  const back = await readSlotOrNull(dev, setlist, preset)
  if (!back || !same(back, doc)) throw new Error(tr(`o preset ${preset + 1} voltou diferente do que foi gravado`, `preset ${preset + 1} came back different from what was written`))
  const got = await nameOf(dev, setlist, preset)
  if (got !== name.slice(0, 16)) throw new Error(tr(`o preset ${preset + 1} ficou com o nome "${got}"`, `preset ${preset + 1} ended up named "${got}"`))
}

/** Clear a slot and check it reads back empty. */
async function wipe(dev: HxDevice, setlist: number, preset: number) {
  await dev.deletePreset(setlist, preset)
  if (await readSlotOrNull(dev, setlist, preset)) throw new Error(tr(`o preset ${preset + 1} não ficou vazio`, `preset ${preset + 1} did not become empty`))
}

export async function pastePreset(dev: HxDevice, setlist: number, preset: number, clip: PresetClip) {
  const before = await keep(dev, setlist, preset)
  try { await put(dev, setlist, preset, clip.doc, clip.name) } catch (e) { throw new LibraryError((e as Error).message, before ? [before] : []) }
}

/** Swap two presets: both read first, then each written (or cleared, if it was empty) and checked. */
export async function swapPresets(dev: HxDevice, setlist: number, a: number, b: number) {
  if (a === b) return
  const A = await keep(dev, setlist, a), B = await keep(dev, setlist, b)
  if (!A && !B) return
  const before = [A, B].filter((x): x is Kept => !!x)
  try {
    if (B) await put(dev, setlist, a, B.doc, B.name); else await wipe(dev, setlist, a)
    if (A) await put(dev, setlist, b, A.doc, A.name); else await wipe(dev, setlist, b)
  } catch (e) { throw new LibraryError((e as Error).message, before) }
}

export async function renamePreset(dev: HxDevice, setlist: number, preset: number, name: string) {
  const clean = name.replace(/\0/g, '').trim().slice(0, 16)
  if (!clean) throw new Error(tr('nome vazio', 'empty name'))
  await dev.renamePreset(setlist, preset, clean)
  const got = await nameOf(dev, setlist, preset)
  if (got !== clean) throw new Error(tr(`a pedaleira mostra "${got}"`, `the unit shows "${got}"`))
}

/** Clear a slot. Returns what was there (null if it was already empty). */
export async function clearPreset(dev: HxDevice, setlist: number, preset: number) {
  const before = await keep(dev, setlist, preset)
  try { await wipe(dev, setlist, preset) } catch (e) { throw new LibraryError((e as Error).message, before ? [before] : []) }
  return before
}
