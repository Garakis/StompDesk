// Recent backups: the copies the app keeps before it overwrites or clears presets in the unit's
// memory (paste, swap, clear, .hlx import, restore). They stay in this browser (IndexedDB), the
// newest RECENT_MAX of them, instead of a file downloaded each time. From the "Backups recentes"
// dialog each one can be restored or downloaded as a normal backup file.

import type { Backup } from './backup'

export const RECENT_MAX = 20

export interface RecentBackup {
  id: number
  /** What the copy was kept for, e.g. "antes de apagar 012". */
  reason: string
  backup: Backup
}

const DB = 'stompdesk'
const STORE = 'recentBackups'

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { reject(new Error('IndexedDB unavailable')); return }
    const req = indexedDB.open(DB, 1)
    req.onupgradeneeded = () => { req.result.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true }) }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  return open().then(db => new Promise<T | undefined>((resolve, reject) => {
    const tx = db.transaction(STORE, mode)
    const req = fn(tx.objectStore(STORE))
    tx.oncomplete = () => { db.close(); resolve(req ? req.result : undefined) }
    tx.onerror = tx.onabort = () => { db.close(); reject(tx.error) }
  }))
}

/** Ids to drop so that only the newest `max` stay (ids grow with time). */
export function idsToPrune(ids: number[], max = RECENT_MAX): number[] {
  return [...ids].sort((a, b) => b - a).slice(max)
}

/** Newest first. */
export async function listRecent(): Promise<RecentBackup[]> {
  const all = (await run<RecentBackup[]>('readonly', s => s.getAll())) ?? []
  return all.sort((a, b) => b.id - a.id)
}

/** Keep a copy. Throws when this browser cannot store it (the caller then downloads it instead). */
export async function keepRecent(backup: Backup, reason: string): Promise<void> {
  await run('readwrite', s => s.add({ reason, backup }))
  const drop = idsToPrune((await listRecent()).map(r => r.id))
  if (drop.length) await run('readwrite', s => { for (const id of drop) s.delete(id) })
}

export async function removeRecent(id: number) { await run('readwrite', s => s.delete(id)) }
export async function clearRecent() { await run('readwrite', s => s.clear()) }
