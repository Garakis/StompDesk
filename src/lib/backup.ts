// A backup of a setlist: every preset as the unit stores it (librarian 0x04, read without loading
// it), plus the list of User IRs. One JSON file, the presets' bytes in base64, so a restore can
// write them back unchanged. Read-only: making a backup changes nothing on the unit.

import { EmptySlot, type HxDevice, type IrInfo, type PresetName } from './device'
import { tr } from '../i18n'

export const BACKUP_FORMAT = 'stompdesk-backup'

export interface Backup {
  format: typeof BACKUP_FORMAT
  version: 1
  created: string
  device: string
  setlist: number
  presets: { index: number; name: string; bytes: number; l6helix: string }[]
  irs: IrInfo[]
  failed: { index: number; error: string }[]
  /** Slots cleared on the unit (no document to save). Optional: older backups don't have it. */
  empty?: number[]
  /** Where the presets came from when not a StompDesk backup (an HX Edit .hls). Not saved. */
  source?: string
}

function base64(b: Uint8Array) {
  let s = ''
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000))
  return btoa(s)
}

export async function makeBackup(dev: HxDevice, setlist: number, names: PresetName[],
  progress: (done: number, total: number) => void): Promise<Backup> {
  const out: Backup = {
    format: BACKUP_FORMAT, version: 1, created: new Date().toISOString(), device: dev.label, setlist,
    presets: [], irs: [], failed: [], empty: [],
  }
  for (const [k, p] of names.entries()) {
    progress(k, names.length)
    try {
      const blob = await dev.readSlot(setlist, p.index)
      out.presets.push({ index: p.index, name: p.name, bytes: blob.length, l6helix: base64(blob) })
    } catch (e) {
      if (e instanceof EmptySlot) out.empty!.push(p.index)
      else out.failed.push({ index: p.index, error: (e as Error).message })
    }
  }
  progress(names.length, names.length)
  try { out.irs = await dev.listIRs() } catch { /* presets are the point; IR names are a bonus */ }
  return out
}

/** A backup of a few presets already read (the copies kept before a paste, swap or clear). */
export function backupFrom(device: string, setlist: number, items: { preset: number; name: string; doc: Uint8Array }[]): Backup {
  return {
    format: BACKUP_FORMAT, version: 1, created: new Date().toISOString(), device, setlist,
    presets: items.map(i => ({ index: i.preset, name: i.name, bytes: i.doc.length, l6helix: base64(i.doc) })), irs: [], failed: [],
  }
}

export function downloadBackup(b: Backup) {
  const name = `stompdesk-backup-${b.device.replace(/\W+/g, '-')}-setlist${b.setlist + 1}-${b.created.slice(0, 10)}.json`
  const url = URL.createObjectURL(new Blob([JSON.stringify(b, null, 1)], { type: 'application/json' }))
  const a = Object.assign(document.createElement('a'), { href: url, download: name })
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 5000)
  return name
}

function unbase64(s: string) {
  const bin = atob(s)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

/** Read and check a backup file. */
export async function readBackupFile(f: File): Promise<Backup> {
  let b: Backup
  try { b = JSON.parse(await f.text()) } catch { throw new Error(tr('O arquivo não é um JSON válido.', 'The file is not valid JSON.')) }
  if (b?.format !== BACKUP_FORMAT || b.version !== 1 || !Array.isArray(b.presets)) throw new Error(tr('Não é um backup do StompDesk.', 'Not a StompDesk backup.'))
  return b
}

export interface RestoreResult { index: number; name: string; ok: boolean; error?: string }

/**
 * Write presets of a backup back into their slots, one by one, and read each slot back to check it
 * holds exactly the bytes written (0x08 only answers "accepted").
 */
export async function restore(dev: HxDevice, b: Backup, indexes: number[],
  progress: (done: number, total: number) => void): Promise<RestoreResult[]> {
  const want = b.presets.filter(p => indexes.includes(p.index))
  const out: RestoreResult[] = []
  for (const [k, p] of want.entries()) {
    progress(k, want.length)
    const doc = unbase64(p.l6helix)
    try {
      await dev.writeSlot(b.setlist, p.index, doc, p.name)
      const back = await dev.readSlot(b.setlist, p.index)
      const same = back.length === doc.length && back.every((x, i) => x === doc[i])
      out.push({ index: p.index, name: p.name, ok: same, error: same ? undefined : tr('o slot não ficou igual ao backup', 'the slot does not match the backup') })
    } catch (e) {
      out.push({ index: p.index, name: p.name, ok: false, error: (e as Error).message })
    }
  }
  progress(want.length, want.length)
  return out
}
