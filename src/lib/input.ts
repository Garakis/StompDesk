// The unit's own controls, pressed from the computer (HXtra command 0x51, src/m4/usb_input.s).
// An event is 8 bytes {class, code, 0, 0, i32 value}. Port of tools/hx_input.py and the
// STOMP control map in tools/hx_mirror.py (GPL-3.0).

import type { HxDevice } from './device'

const PRESS = 1, RELEASE = 2, RELEASED = 3, HOLD = 5
const HOLD_MS = 1000
const CLICK_MS = 80
const GAP_MS = 50
const MAX = 16

export type Control =
  | 'fs1' | 'fs2' | 'fs3' | 'fs4' | 'fs5'
  | 'knob1' | 'knob2' | 'knob3' | 'knob4' | 'knob5'
  | 'view' | 'action' | 'page_left' | 'page_right'

const BUTTONS = ['view', 'action', 'page_left', 'page_right'] as const

function keyCode(name: Control): number {
  const fs = /^fs(\d)$/.exec(name)
  if (fs) return 11 + Number(fs[1])
  const kn = /^knob(\d)$/.exec(name)
  if (kn) return Number(kn[1]) - 1
  return 5 + BUTTONS.indexOf(name as typeof BUTTONS[number])
}

function event(cls: number, code: number, value: number) {
  const b = new Uint8Array(8)
  b[0] = cls; b[1] = code
  new DataView(b.buffer).setInt32(4, value, true)
  return b
}

const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms))

export class Controls {
  constructor(private dev: HxDevice) {}

  private async send(...events: Uint8Array[]) {
    for (let i = 0; i < events.length; i += MAX) {
      const chunk = events.slice(i, i + MAX)
      const b = new Uint8Array(8 * chunk.length)
      chunk.forEach((e, k) => b.set(e, 8 * k))
      await this.dev.sendEvents(b)
    }
  }

  private keys(names: Control[], type: number) {
    return names.map(n => event(1, keyCode(n), type))
  }

  /** A click; several controls are pressed and released together (view+action = Save on the unit). */
  async press(...names: Control[]) {
    await this.send(...this.keys(names, PRESS))
    await sleep(CLICK_MS)
    await this.send(...this.keys(names, RELEASE), ...this.keys(names, RELEASED))
    await sleep(GAP_MS)
  }

  async hold(names: Control[], ms = 1500) {
    await this.send(...this.keys(names, PRESS))
    await sleep(HOLD_MS)
    await this.send(...this.keys(names, HOLD))
    await sleep(Math.max(0, ms - HOLD_MS))
    await this.send(...this.keys(names, RELEASE))
    await sleep(GAP_MS)
  }

  /** Clicks of a knob, clockwise when positive. */
  async turn(knob: 1 | 2 | 3 | 4 | 5, clicks: number) {
    if (!clicks) return
    await this.send(event(2, knob - 1, clicks))
    await sleep(GAP_MS)
  }
}
