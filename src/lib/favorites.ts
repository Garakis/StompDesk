// Favorite blocks: a block with its knobs, kept in the browser to drop into any preset later.
//
// A favorite holds the model (and the cab of an amp+cab block), its knob values in their own
// MessagePack types (encoded, so float32 stays float32), and whether it was on. Inserting one goes
// the way a new block does: 0x28 builds it with the model's defaults, then each knob that differs
// is sent with 0x1e and the bypass with 0x29. Controller assignments are not kept.

import { decode, encode, type MP } from './msgpack'
import type { Block } from './preset'
import { tr } from '../i18n'

export interface Favorite {
  id: string
  name: string
  model: number
  cab?: number
  params: string        // base64 of the MessagePack array of knob values
  cabParams?: string
  enabled: boolean
  saved: string         // ISO date
}

const KEY = 'stompdesk.favorites.v1'

const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u))
const unb64 = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0))

export function packValues(v: MP[]): string { return b64(encode(v)) }
export function unpackValues(s: string | undefined): MP[] {
  if (!s) return []
  const v = decode(unb64(s))
  return Array.isArray(v) ? v : []
}

export function favoriteFrom(block: Block, name: string): Favorite {
  if (block.empty || block.modelId === undefined) throw new Error(tr('slot vazio', 'empty slot'))
  return {
    id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    name: name.trim().slice(0, 40) || tr('Favorito', 'Favorite'),
    model: block.modelId,
    cab: block.paired ? block.cabId : undefined,
    params: packValues(block.params),
    cabParams: block.paired ? packValues(block.cabParams) : undefined,
    enabled: block.enabled !== false,
    saved: new Date().toISOString(),
  }
}

function valid(f: unknown): f is Favorite {
  const x = f as Favorite
  return !!x && typeof x.id === 'string' && typeof x.name === 'string' && Number.isInteger(x.model) && typeof x.params === 'string'
}

export function loadFavorites(): Favorite[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(v) ? v.filter(valid) : []
  } catch { return [] }
}

export function saveFavorites(list: Favorite[]) { localStorage.setItem(KEY, JSON.stringify(list)) }

/** A file with the favorites, to keep or move to another browser. */
export function exportFavorites(list: Favorite[]) {
  const blob = new Blob([JSON.stringify({ app: 'StompDesk', kind: 'favorites', version: 1, favorites: list }, null, 1)], { type: 'application/json' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `stompdesk-${tr('favoritos', 'favorites')}-${new Date().toISOString().slice(0, 10)}.json`
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

/** Favorites from a file, merged in: the same id keeps the one already here. */
export async function importFavorites(file: File, current: Favorite[]): Promise<Favorite[]> {
  const v = JSON.parse(await file.text())
  const incoming: unknown[] = Array.isArray(v?.favorites) ? v.favorites : []
  const ok = incoming.filter(valid)
  if (!ok.length) throw new Error(tr('Esse arquivo não tem favoritos do StompDesk.', 'This file has no StompDesk favorites.'))
  ok.forEach(f => unpackValues(f.params))   // throws on a broken one
  const have = new Set(current.map(f => f.id))
  return [...current, ...ok.filter(f => !have.has(f.id))]
}
