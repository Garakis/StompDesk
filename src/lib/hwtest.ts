// A test battery for a real HX Stomp, run from the app.
//
// Reads run on whatever is loaded and change nothing. Writes are opt-in and touch only the
// test areas: preset 16 (index 15) in the edit buffer, discarded by loading it again; memory
// slot 126 (index 125), written with its own bytes and checked byte for byte; and the first empty IR slot from 101 up (index 100..127), so
// IRs the user keeps in the low slots are never touched.
// Each test area must be empty ("New Preset" with no blocks, IR slot free) or the writes don't run.
// Commands go one at a time with a pause, as the unit wants (controller commands sent in a burst
// once froze one). At the end the unit goes back to the preset it was on.

import type { HxDevice } from './device'
import { F32, type MP } from './msgpack'
import { decodePreset, encodePreset, readBlocks, readSnapshots } from './preset'
import { clearPreset, copyPreset, pastePreset, readSlotOrNull, renamePreset, swapPresets } from './library'
import { tr, locale } from '../i18n'

export const SANDBOX_PRESET = 15
export const SANDBOX_SLOT = 125
/** The IR test area: the first empty slot from this index up to the last (128 slots). */
export const SANDBOX_IR_FROM = 100
export const IR_SLOTS = 128

export type Status = 'pending' | 'running' | 'pass' | 'fail' | 'skip'
export interface TestResult { id: string; title: string; group: 'leitura' | 'gravação'; status: Status; ms?: number; detail?: string }

class Skip extends Error {}
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
function ok(cond: unknown, msg: string): asserts cond { if (!cond) throw new Error(msg) }
const same = (a: Uint8Array | null, b: Uint8Array | null) => (!a || !b ? a === b : a.length === b.length && a.every((x, i) => x === b[i]))
/** No blocks, or no document at all (a slot cleared by 0x10). */
const isEmptyPreset = (blob: Uint8Array | null) => !blob || readBlocks(decodePreset(blob)).every(b => b.empty)

interface Ctx { dev: HxDevice; setlist: number; start: number; startModified: boolean; sandboxOk?: boolean; irSlot?: number; slotBackup?: Uint8Array | null; slotName?: string }
interface Case { id: string; title: string; group: TestResult['group']; run: (c: Ctx) => Promise<string | void> }

/** Put a sandbox slot back as it was (its bytes, or cleared) and check it. */
async function putBack(c: Ctx, preset: number, doc: Uint8Array | null, name: string) {
  if (doc) await c.dev.writeSlot(c.setlist, preset, doc, name)
  else await c.dev.deletePreset(c.setlist, preset)
  await sleep(400)
  ok(same(await readSlotOrNull(c.dev, c.setlist, preset), doc), tr(`o preset ${preset + 1} não voltou igual`, `preset ${preset + 1} did not come back the same`))
}

const READS: Case[] = [
  { id: 'current', get title() { return tr('Preset e snapshot atuais (0x17)', 'Current preset and snapshot (0x17)') }, group: 'leitura', run: async c => {
    const cur = await c.dev.current()
    ok(cur.preset >= 0 && cur.snapshot >= 0 && cur.snapshot <= 2, tr(`resposta estranha: ${JSON.stringify(cur)}`, `unexpected reply: ${JSON.stringify(cur)}`))
    return `${cur.preset + 1} "${cur.name}", snapshot ${cur.snapshot + 1}${cur.modified ? tr(', com edição', ', edited') : ''}`
  } },
  { id: 'list', get title() { return tr('Lista de presets na ordem dos slots (librarian 0x01)', 'Preset list in slot order (librarian 0x01)') }, group: 'leitura', run: async c => {
    const list = await c.dev.presetList(c.setlist)
    const cur = await c.dev.current()
    ok(list.length >= 16, tr(`só ${list.length} presets`, `only ${list.length} presets`))
    ok(list.every((p, i) => p.index === i), tr('posições fora de ordem', 'positions out of order'))
    ok(list[cur.preset]?.name === cur.name, tr(`o slot ${cur.preset + 1} na lista é "${list[cur.preset]?.name}", a pedaleira diz "${cur.name}"`, `slot ${cur.preset + 1} in the list is "${list[cur.preset]?.name}", the unit says "${cur.name}"`))
    return `${list.length} presets`
  } },
  { id: 'editbuf', get title() { return tr('Edit buffer decodifica e recodifica idêntico (0x16)', 'Edit buffer decodes and re-encodes identically (0x16)') }, group: 'leitura', run: async c => {
    const b = await c.dev.getPresetBlob()
    const again = encodePreset(decodePreset(b))
    ok(same(b, again), tr('a recodificação mudou bytes', 're-encoding changed bytes'))
    const n = readBlocks(decodePreset(b)).filter(x => !x.empty).length
    return tr(`${b.length} bytes, ${n} blocos`, `${b.length} bytes, ${n} blocks`)
  } },
  { id: 'slot', get title() { return tr('Preset gravado lido da memória (librarian 0x04)', 'Saved preset read from memory (librarian 0x04)') }, group: 'leitura', run: async c => {
    const cur = await c.dev.current()
    const doc = await c.dev.readSlot(c.setlist, cur.preset)
    ok(same(doc, encodePreset(decodePreset(doc))), tr('a recodificação mudou bytes', 're-encoding changed bytes'))
    return `${doc.length} bytes`
  } },
  { id: 'irs', get title() { return tr('Lista de IRs (librarian 0x0d)', 'IR list (librarian 0x0d)') }, group: 'leitura', run: async c => {
    const irs = await c.dev.listIRs()
    ok(irs.every(i => i.slot >= 0 && i.slot < 128), tr('slot fora da faixa', 'slot out of range'))
    return `${irs.length} IRs`
  } },
  { id: 'fs', get title() { return tr('Footswitches FS1 a FS5 (0x21)', 'Footswitches FS1 to FS5 (0x21)') }, group: 'leitura', run: async c => {
    const out: string[] = []
    for (let i = 0; i < 5; i++) {
      const f = await c.dev.getFootswitch(i)
      ok(f.index === i, tr(`FS${i + 1} voltou como ${f.index + 1}`, `FS${i + 1} came back as ${f.index + 1}`))
      out.push(`FS${i + 1}: ${f.assignments.length}`)
      await sleep(80)
    }
    return out.join(', ')
  } },
  { id: 'globals', get title() { return tr('Global Settings nos tipos certos (0x18)', 'Global Settings with the right types (0x18)') }, group: 'leitura', run: async c => {
    const bpm = await c.dev.getGlobal(15), ch = await c.dev.getGlobal(9), usb = await c.dev.getGlobal(11), tuner = await c.dev.getGlobal(86)
    ok(bpm instanceof F32, tr('Global BPM não é float', 'Global BPM is not a float'))
    ok(typeof ch === 'number', tr('MIDI Base Channel não é inteiro', 'MIDI Base Channel is not an integer'))
    ok(typeof usb === 'boolean', tr('MIDI Over USB não é bool', 'MIDI Over USB is not a bool'))
    ok(tuner instanceof F32, tr('referência do afinador não é float', 'tuner reference is not a float'))
    let refused = false
    try { await c.dev.getGlobal(300) } catch { refused = true }
    ok(refused, tr('um ID que não existe (300) não foi recusado', 'a nonexistent ID (300) was not refused'))
    return tr(`BPM ${bpm.value}, canal ${ch + 1}, afinador ${tuner.value} Hz`, `BPM ${bpm.value}, channel ${ch + 1}, tuner ${tuner.value} Hz`)
  } },
  { id: 'eq', get title() { return tr('Global EQ por 0x4c bate com as globais 190 a 200', 'Global EQ via 0x4c matches globals 190 to 200') }, group: 'leitura', run: async c => {
    const eq = await c.dev.getGlobalEQ()
    ok(eq.values.length === 11, tr(`${eq.values.length} valores`, `${eq.values.length} values`))
    for (const [i, id] of [[0, 190], [5, 195], [10, 200]]) {
      const g = await c.dev.getGlobal(id)
      ok(g instanceof F32 && Math.abs(g.value - eq.values[i]) < 1e-3, tr(`ID ${id} não bate com o valor ${i} do 0x4c`, `ID ${id} does not match value ${i} of 0x4c`))
    }
    const on = await c.dev.getGlobal(203)
    ok(on === eq.enabled, tr('o ID 203 não bate com o liga/desliga do 0x4c', 'ID 203 does not match the on/off of 0x4c'))
    return `${eq.enabled ? tr('ligado', 'on') : tr('desligado', 'off')}, mid ${Math.round(eq.values[3])} Hz`
  } },
]

const WRITES: Case[] = [
  { id: 'sandbox', get title() { return tr('Áreas de teste vazias e nada por salvar', 'Test areas empty and nothing unsaved') }, group: 'gravação', run: async c => {
    ok(!c.startModified, tr('o preset carregado tem edição não salva: salve ou descarte antes, os testes trocam de preset', 'the loaded preset has unsaved edits: save or discard them first, the tests switch presets'))
    const list = await c.dev.presetList(c.setlist)
    ok(list[SANDBOX_PRESET]?.name === 'New Preset', tr(`o preset 16 se chama "${list[SANDBOX_PRESET]?.name}", não "New Preset"`, `preset 16 is named "${list[SANDBOX_PRESET]?.name}", not "New Preset"`))
    ok(list[SANDBOX_SLOT]?.name === 'New Preset', tr(`o preset 126 se chama "${list[SANDBOX_SLOT]?.name}", não "New Preset"`, `preset 126 is named "${list[SANDBOX_SLOT]?.name}", not "New Preset"`))
    ok(isEmptyPreset(await readSlotOrNull(c.dev, c.setlist, SANDBOX_PRESET)), tr('o preset 16 tem blocos', 'preset 16 has blocks'))
    c.slotBackup = await readSlotOrNull(c.dev, c.setlist, SANDBOX_SLOT)
    c.slotName = list[SANDBOX_SLOT].name
    ok(isEmptyPreset(c.slotBackup), tr('o preset 126 tem blocos', 'preset 126 has blocks'))
    const used = new Set((await c.dev.listIRs()).map(i => i.slot))
    for (let s = SANDBOX_IR_FROM; s < IR_SLOTS && c.irSlot === undefined; s++) if (!used.has(s)) c.irSlot = s
    ok(c.irSlot !== undefined, tr(`nenhum slot de IR vazio entre ${SANDBOX_IR_FROM + 1} e ${IR_SLOTS}`, `no empty IR slot between ${SANDBOX_IR_FROM + 1} and ${IR_SLOTS}`))
    c.sandboxOk = true
    return tr(`preset 16, preset 126 e IR ${c.irSlot + 1} vazios`, `preset 16, preset 126 and IR ${c.irSlot + 1} empty`)
  } },
  { id: 'block', get title() { return tr('Criar bloco, knob, liga/desliga e mover (0x28, 0x1e, 0x29, 0x2b)', 'Create block, knob, on/off and move (0x28, 0x1e, 0x29, 0x2b)') }, group: 'gravação', run: async c => {
    await c.dev.select(SANDBOX_PRESET, c.setlist)
    const entry = await c.dev.setModel(1, 119)
    ok(entry instanceof Map, tr('a pedaleira não devolveu o bloco', 'the unit did not return the block'))
    let b = readBlocks(decodePreset(await c.dev.getPresetBlob())).find(x => x.index === 1)
    ok(b && !b.empty && b.modelId === 119, tr('o bloco não apareceu no edit buffer', 'the block did not show up in the edit buffer'))
    const knob = b.params.findIndex(v => v instanceof F32)
    ok(knob >= 0, tr('o Deluxe Comp não tem knob float', 'Deluxe Comp has no float knob'))
    const target = new F32(Math.round(((b.params[knob] as F32).value + 1) * 10) / 10)
    await c.dev.setParam(1, knob, target); await sleep(150)
    await c.dev.setEnabled(1, false); await sleep(150)
    b = readBlocks(decodePreset(await c.dev.getPresetBlob())).find(x => x.index === 1)!
    ok(Math.abs((b.params[knob] as F32).value - target.value) < 1e-3, tr(`knob ${knob} ficou ${(b.params[knob] as F32).value}, era para ${target.value}`, `knob ${knob} is ${(b.params[knob] as F32).value}, expected ${target.value}`))
    ok(b.enabled === false, tr('o bloco não desligou', 'the block did not turn off'))
    await c.dev.moveBlock(1, 3); await sleep(150)
    const after = readBlocks(decodePreset(await c.dev.getPresetBlob()))
    ok(after.find(x => x.index === 3)?.modelId === 119 && after.find(x => x.index === 1)?.empty, tr('o bloco não foi para a posição 3', 'the block did not move to position 3'))
    return tr(`knob ${knob} = ${target.value}, desligado, movido para A3`, `knob ${knob} = ${target.value}, off, moved to A3`)
  } },
  { id: 'snapshots', get title() { return tr('Snapshots 1 a 3 (0x58)', 'Snapshots 1 to 3 (0x58)') }, group: 'gravação', run: async c => {
    for (const s of [1, 2, 0]) {
      await c.dev.recallSnapshot(s); await sleep(250)
      const cur = await c.dev.current()
      ok(cur.snapshot === s, tr(`pedi o ${s + 1}, ficou no ${cur.snapshot + 1}`, `asked for ${s + 1}, got ${cur.snapshot + 1}`))
    }
  } },
  { id: 'footswitch', get title() { return tr('Footswitch: bypass, nome, cor, momentâneo (0x38 a 0x3e)', 'Footswitch: Bypass, name, color, momentary (0x38 to 0x3e)') }, group: 'gravação', run: async c => {
    const blk = readBlocks(decodePreset(await c.dev.getPresetBlob())).find(x => !x.empty)
    ok(blk, tr('sem bloco para atribuir (o teste anterior falhou?)', 'no block to assign (did the previous test fail?)'))
    await c.dev.assignBypass(blk.index, 2); await sleep(200)
    await c.dev.setFootswitchName(2, 'SD TEST'); await sleep(200)
    await c.dev.setFootswitchColor(2, 6); await sleep(200)
    await c.dev.setFootswitchMomentary(2, true); await sleep(200)
    const f = await c.dev.getFootswitch(2)
    ok(f.assignments.some(a => a.kind === 'bypass' && a.block === blk.index), tr('o bypass não foi para o FS3', 'the Bypass did not go to FS3'))
    ok(f.name === 'SD TEST', tr(`nome "${f.name}"`, `name "${f.name}"`))
    ok(f.color === 6, tr(`cor ${f.color}`, `color ${f.color}`))
    ok(f.momentary, tr('não ficou momentâneo', 'did not become momentary'))
    await c.dev.unassignBypass(blk.index, 2); await sleep(200)
    await c.dev.setFootswitchName(2, null); await sleep(200)
    await c.dev.setFootswitchColor(2, 0); await sleep(200)
    const g = await c.dev.getFootswitch(2)
    ok(!g.assignments.some(a => a.block === blk.index) && g.name === null && g.color === 0, tr('não voltou ao estado inicial', 'did not return to its initial state'))
  } },
  { id: 'controller', get title() { return tr('Controlador EXP 1 e MIDI CC, espaçados (0x25, 0x40 a 0x42)', 'Controller EXP 1 and MIDI CC, spaced out (0x25, 0x40 to 0x42)') }, group: 'gravação', run: async c => {
    const blk = readBlocks(decodePreset(await c.dev.getPresetBlob())).find(x => !x.empty)
    ok(blk, tr('sem bloco', 'no block'))
    const k = blk.params.findIndex(v => v instanceof F32)
    await c.dev.assignController(blk.index, 0, k, 1)
    await c.dev.setControllerRange(blk.index, 0, k, 'min', new F32(0))
    await c.dev.assignController(blk.index, 0, k, 8)
    await c.dev.setControllerCC(blk.index, 0, k, 42)
    await c.dev.assignController(blk.index, 0, k, 0)
    await sleep(400)
    const cur = await c.dev.current()
    ok(cur.preset === SANDBOX_PRESET, tr('a pedaleira não responde como antes', 'the unit no longer responds as before'))
    return tr('EXP 1, MIDI CC 42 e remoção aceitos; a pedaleira segue respondendo', 'EXP 1, MIDI CC 42 and removal accepted; the unit still responds')
  } },
  { id: 'snapedit', get title() { return tr('Snapshots: nome, LED, copiar e colar (0x59, 0x62, 0x5a, 0x5b)', 'Snapshots: name, LED, copy and paste (0x59, 0x62, 0x5a, 0x5b)') }, group: 'gravação', run: async c => {
    await c.dev.select(SANDBOX_PRESET, c.setlist)
    const before = readSnapshots(decodePreset(await c.dev.getPresetBlob()))
    ok(before.length >= 3, tr(`${before.length} snapshots no preset 16`, `${before.length} snapshots in preset 16`))
    const led = before[1].led === 6 ? 5 : 6
    await c.dev.renameSnapshot(0, 'SD SNAP'); await sleep(200)
    await c.dev.setSnapshotLed(1, led); await sleep(200)
    let now = readSnapshots(decodePreset(await c.dev.getPresetBlob()))
    ok(now[0].name === 'SD SNAP', tr(`o nome ficou "${now[0].name}"`, `the name is "${now[0].name}"`))
    ok(now[1].led === led, tr(`o LED ficou ${now[1].led}`, `the LED is ${now[1].led}`))
    await c.dev.recallSnapshot(0); await sleep(250)
    await c.dev.copySnapshot(); await sleep(200)
    await c.dev.recallSnapshot(2); await sleep(250)
    await c.dev.pasteSnapshot(); await sleep(300)
    now = readSnapshots(decodePreset(await c.dev.getPresetBlob()))
    ok((await c.dev.current()).preset === SANDBOX_PRESET, tr('a pedaleira saiu do preset 16', 'the unit left preset 16'))
    return tr(`colado no 3: nome "${now[2].name}", LED ${now[2].led}`, `pasted into 3: name "${now[2].name}", LED ${now[2].led}`)
  } },
  { id: 'discard', get title() { return tr('Recarregar o preset 16 descarta tudo', 'Reloading preset 16 discards everything') }, group: 'gravação', run: async c => {
    await c.dev.select(SANDBOX_PRESET, c.setlist)
    ok(isEmptyPreset(await c.dev.getPresetBlob()), tr('o edit buffer ainda tem blocos', 'the edit buffer still has blocks'))
    ok(!(await c.dev.current()).modified, tr('continua marcado como alterado', 'still marked as modified'))
  } },
  { id: 'slotwrite', get title() { return tr('Gravar o preset 126 e conferir byte a byte (librarian 0x08)', 'Write preset 126 and check it byte for byte (librarian 0x08)') }, group: 'gravação', run: async c => {
    ok(c.slotBackup !== undefined && c.slotName, tr('sem cópia do preset 126', 'no copy of preset 126'))
    // a cleared 126 has no document of its own: write the (empty) 16 there and clear it again after
    const doc = c.slotBackup ?? await readSlotOrNull(c.dev, c.setlist, SANDBOX_PRESET)
    if (!doc) throw new Skip(tr('os presets 16 e 126 estão apagados: não há documento para gravar', 'presets 16 and 126 are cleared: there is no document to write'))
    try {
      await c.dev.writeSlot(c.setlist, SANDBOX_SLOT, doc, c.slotName)
      await sleep(500)
      const back = await readSlotOrNull(c.dev, c.setlist, SANDBOX_SLOT)
      ok(back && same(back, doc), tr('o preset 126 voltou diferente do que foi gravado', 'preset 126 came back different from what was written'))
      const name = (await c.dev.presetList(c.setlist))[SANDBOX_SLOT]?.name
      ok(name === c.slotName, tr(`o nome ficou "${name}"`, `the name is "${name}"`))
      return tr(`${back.length} bytes idênticos`, `${back.length} identical bytes`)
    } finally { if (!c.slotBackup) await putBack(c, SANDBOX_SLOT, null, c.slotName) }
  } },
  { id: 'presetlib', get title() { return tr('Presets 16 e 126: renomear, colar, trocar e apagar (librarian 0x06, 0x08, 0x10)', 'Presets 16 and 126: rename, paste, swap and clear (librarian 0x06, 0x08, 0x10)') }, group: 'gravação', run: async c => {
    ok(c.slotBackup !== undefined && c.slotName, tr('sem cópia do preset 126', 'no copy of preset 126'))
    await c.dev.select(c.start, c.setlist)          // nothing written below is the loaded preset
    const keep16 = await readSlotOrNull(c.dev, c.setlist, SANDBOX_PRESET)
    const name16 = (await c.dev.presetList(c.setlist))[SANDBOX_PRESET].name
    try {
      await renamePreset(c.dev, c.setlist, SANDBOX_SLOT, 'SD Rename')
      await pastePreset(c.dev, c.setlist, SANDBOX_SLOT, await copyPreset(c.dev, c.setlist, c.start))
      await swapPresets(c.dev, c.setlist, SANDBOX_PRESET, SANDBOX_SLOT)
      ok(!isEmptyPreset(await readSlotOrNull(c.dev, c.setlist, SANDBOX_PRESET)), tr('a troca não levou a cópia para o 16', 'the swap did not move the copy to 16'))
      ok(isEmptyPreset(await readSlotOrNull(c.dev, c.setlist, SANDBOX_SLOT)), tr('a troca não esvaziou o 126', 'the swap did not empty 126'))
      await swapPresets(c.dev, c.setlist, SANDBOX_PRESET, SANDBOX_SLOT)
      // clear on the last slot: if 0x10 shifted the presets after it, there are none to shift
      const namesBefore = (await c.dev.presetList(c.setlist)).map(p => p.name)
      await clearPreset(c.dev, c.setlist, SANDBOX_SLOT)
      await sleep(500)
      const names = (await c.dev.presetList(c.setlist)).map(p => p.name)
      ok(names.length === namesBefore.length && names.every((n, i) => i === SANDBOX_SLOT || n === namesBefore[i]), tr('apagar mudou outros presets da lista', 'clearing changed other presets in the list'))
      ok((await readSlotOrNull(c.dev, c.setlist, SANDBOX_SLOT)) === null, tr('apagar não esvaziou o 126', 'clearing did not empty 126'))
      return tr(`apagado vira "${names[SANDBOX_SLOT]}", sem documento; nenhum outro preset mudou`, `a cleared preset becomes "${names[SANDBOX_SLOT]}", with no document; no other preset changed`)
    } finally {
      // both back exactly as they were, checked byte for byte
      await putBack(c, SANDBOX_PRESET, keep16, name16)
      await putBack(c, SANDBOX_SLOT, c.slotBackup, c.slotName)
    }
  } },
  { id: 'ir', get title() { return tr('IR num slot vazio a partir do 101: enviar, renomear e apagar (librarian 0x09, 0x0a, 0x0f)', 'IR in an empty slot from 101 up: upload, rename and clear (librarian 0x09, 0x0a, 0x0f)') }, group: 'gravação', run: async c => {
    const samples = Float32Array.from({ length: 1024 }, (_, i) => (i === 0 ? 0.9 : Math.exp(-i / 60) * Math.sin(i / 3) * 0.5))
    const slot = c.irSlot!
    await c.dev.uploadIR(slot, 'SD Test IR', samples)
    ok((await c.dev.listIRs()).some(i => i.slot === slot && i.name === 'SD Test IR'), tr('o IR não apareceu', 'the IR did not show up'))
    await c.dev.renameIR(slot, 'SD Test IR 2')
    ok((await c.dev.listIRs()).some(i => i.slot === slot && i.name === 'SD Test IR 2'), tr('o nome não mudou', 'the name did not change'))
    await c.dev.clearIR(slot)
    ok(!(await c.dev.listIRs()).some(i => i.slot === slot), tr('o slot não esvaziou', 'the slot did not empty'))
    return `slot ${slot + 1}`
  } },
  { id: 'eqwrite', get title() { return tr('Global EQ: gravar o mesmo Mid Gain e conferir por 0x4c', 'Global EQ: write the same Mid Gain and check via 0x4c') }, group: 'gravação', run: async c => {
    const before = await c.dev.getGlobalEQ()
    await c.dev.setGlobal(195, new F32(before.values[5]))
    const after = await c.dev.getGlobalEQ()
    ok(after.values.every((v, i) => Math.abs(v - before.values[i]) < 1e-4) && after.enabled === before.enabled, tr('o EQ mudou', 'the EQ changed'))
  } },
  { id: 'global', get title() { return tr('Gravar uma global com o mesmo valor (0x19)', 'Write a global with the same value (0x19)') }, group: 'gravação', run: async c => {
    const v: MP = await c.dev.getGlobal(86)
    await c.dev.setGlobal(86, v)
    const back = await c.dev.getGlobal(86)
    ok(back instanceof F32 && v instanceof F32 && back.value === v.value, tr('o valor mudou', 'the value changed'))
    return tr(`afinador segue em ${(back as F32).value} Hz`, `tuner still at ${(back as F32).value} Hz`)
  } },
]

export function plan(writes: boolean): TestResult[] {
  return [...READS, ...(writes ? WRITES : [])].map(t => ({ id: t.id, title: t.title, group: t.group, status: 'pending' as Status }))
}

/** Runs the battery, reporting each result as it goes. Stops starting new writes after a failed one. */
export async function runBattery(dev: HxDevice, writes: boolean, report: (r: TestResult) => void, stop: () => boolean) {
  const cur = await dev.current()
  const c: Ctx = { dev, setlist: cur.setlist, start: cur.preset, startModified: cur.modified }
  let writeFailed = false
  try {
    for (const t of [...READS, ...(writes ? WRITES : [])]) {
      const base = { id: t.id, title: t.title, group: t.group }
      if (stop()) { report({ ...base, status: 'skip', detail: tr('interrompido', 'stopped') }); continue }
      if (t.group === 'gravação' && (writeFailed || (t.id !== 'sandbox' && !c.sandboxOk))) {
        report({ ...base, status: 'skip', detail: writeFailed ? tr('um teste de gravação anterior falhou', 'an earlier write test failed') : tr('áreas de teste não conferidas', 'test areas not checked') })
        continue
      }
      report({ ...base, status: 'running' })
      const t0 = performance.now()
      try {
        const detail = await t.run(c)
        report({ ...base, status: 'pass', ms: Math.round(performance.now() - t0), detail: detail || undefined })
      } catch (e) {
        const skip = e instanceof Skip
        if (t.group === 'gravação' && !skip) writeFailed = true
        report({ ...base, status: skip ? 'skip' : 'fail', ms: Math.round(performance.now() - t0), detail: (e as Error).message })
      }
      await sleep(150)
    }
  } finally {
    // back where the user was (a write test changed the preset; their own had no unsaved edit)
    if (writes && c.sandboxOk) await dev.select(c.start, c.setlist).catch(() => {})
  }
}

export function reportText(results: TestResult[], device: string) {
  const mark: Record<Status, string> = { pass: 'OK  ', fail: tr('FALHA', 'FAIL'), skip: tr('pulou', 'SKIP'), pending: '...', running: '...' }
  const lines = results.map(r => `${mark[r.status]} ${r.title}${r.ms !== undefined ? ` (${r.ms} ms)` : ''}${r.detail ? `: ${r.detail}` : ''}`)
  const n = (s: Status) => results.filter(r => r.status === s).length
  return [
    tr(`StompDesk, testes na ${device}, ${new Date().toLocaleString(locale())}`, `StompDesk, tests on ${device}, ${new Date().toLocaleString(locale())}`),
    tr(`${n('pass')} ok, ${n('fail')} falhas, ${n('skip')} pulados`, `${n('pass')} passed, ${n('fail')} failed, ${n('skip')} skipped`),
    '', ...lines].join('\n')
}
