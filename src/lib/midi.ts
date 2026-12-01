// Snapshots 4..6 (HXtra "More snapshots") through MIDI.
//
// HXtra keeps snapshots 4..6 in a bank B that lives on the unit only. HX Edit's snapshot command
// (0x58) and its buttons act within the live bank, so over USB they reach 1..3 or 4..6, never both.
// HXtra's MIDI CC 69 does reach all six from either bank (docs/research/features/more-snapshots.md,
// checked on a unit by HXtra): values 0..2 select snapshots 1..3 and 3..5 select 4..6.
// The browser sends it on the unit's own USB-MIDI port, through Web MIDI.

const CC_SNAPSHOT = 69
const KEY = 'stompdesk.midiChannel'

export type MidiState =
  | { ok: true; port: string; channel: number }
  | { ok: false; reason: string }

export class SnapshotMidi {
  private constructor(private out: MIDIOutput, public channel: number) {}

  get port() { return this.out.name ?? 'MIDI' }

  /** Asks the browser for MIDI (it shows a permission prompt once) and finds the HX Stomp's port. */
  static async open(nameHint = 'HX Stomp'): Promise<SnapshotMidi> {
    if (!('requestMIDIAccess' in navigator)) throw new Error('Este navegador não tem Web MIDI. Use Chrome ou Edge.')
    let access: MIDIAccess
    try {
      access = await navigator.requestMIDIAccess({ sysex: false })
    } catch {
      throw new Error('O navegador não liberou o MIDI. Permita o acesso a dispositivos MIDI para este site.')
    }
    const outs = [...access.outputs.values()]
    const out = outs.find(o => (o.name ?? '').toLowerCase().includes(nameHint.toLowerCase()))
      ?? outs.find(o => /hx|line ?6|helix/i.test(o.name ?? ''))
    if (!out) {
      const names = outs.map(o => o.name).filter(Boolean).join(', ')
      throw new Error(`Porta MIDI da HX Stomp não encontrada${names ? ` (portas vistas: ${names})` : ''}.`)
    }
    await out.open()
    return new SnapshotMidi(out, savedChannel())
  }

  setChannel(ch: number) {
    this.channel = Math.min(16, Math.max(1, Math.round(ch)))
    localStorage.setItem(KEY, String(this.channel))
  }

  /** Snapshot 0..5 (1..6 on the unit). */
  recall(index: number) {
    if (index < 0 || index > 5) throw new Error('snapshot fora de 1..6')
    this.out.send([0xb0 | (this.channel - 1), CC_SNAPSHOT, index])
  }

  close() { this.out.close().catch(() => {}) }
}

export function savedChannel(): number {
  const n = Number(localStorage.getItem(KEY))
  return n >= 1 && n <= 16 ? n : 1
}
