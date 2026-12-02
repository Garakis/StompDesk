import { useCallback, useEffect, useRef, useState } from 'react'
import { UsbDevice, type Current, type HxDevice, type PresetName } from './lib/device'
import { UsbLink } from './lib/usb'
import { SnapshotMidi } from './lib/midi'
import { backupFrom, downloadBackup, makeBackup, readBackupFile, restore, type Backup } from './lib/backup'
import { RestoreDialog } from './components/RestoreDialog'
import { parseWav, prepareIR, IR_RATE } from './lib/wav'
import type { Footswitch, IrInfo } from './lib/device'
import { Footswitches } from './components/Footswitches'
import { GlobalSettings } from './components/GlobalSettings'
import { Snapshots } from './components/Snapshots'
import { downloadHlx, HX_STOMP_DEVICE, HX_STOMP_XL_DEVICE, toHlx } from './lib/hlx'
import { fromHlx } from './lib/hlxImport'
import { clearPreset, copyPreset, pastePreset, renamePreset, swapPresets, LibraryError, readSlotOrNull, type PresetClip } from './lib/library'
import { HardwareTests } from './components/HardwareTests'
import { favoriteFrom, loadFavorites, saveFavorites, unpackValues, exportFavorites, importFavorites, type Favorite } from './lib/favorites'
import { DemoDevice } from './lib/demo'
import {
  clearSlot, decodePreset, encodePreset, paramKind, paramNumber, putEntry, readBlocks, readControllers, setEnabled, setParam, slotFree, typedParam,
  CONTROL_SOURCES, SRC_MIDI, type ControllerAssignment,
  type Block, type Preset,
} from './lib/preset'
import { Mirror } from './components/Mirror'
import { Remote } from './components/Remote'
import { ModelPicker } from './components/ModelPicker'
import { F32, get, num, type MP } from './lib/msgpack'
import { useLabels } from './useLabels'
import { catalogFromFiles, clearCatalog, fetchLocalCatalog, formatValue, loadSavedCatalog, saveCatalog, type Catalog, type ModelDef, type ParamDef } from './lib/catalog'

type Led = { rgb: string; mode: number }

export default function App() {
  const [dev, setDev] = useState<HxDevice | null>(null)
  const [connecting, setConnecting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const connect = async (demo: boolean, paired?: USBDevice) => {
    setConnecting(true); setError(null)
    try {
      const d = demo ? new DemoDevice() : await UsbDevice.connect(paired)
      d.onDisconnect(why => { setDev(null); setError(why) })
      setDev(d)
      if (import.meta.env.DEV) (window as unknown as { __sd: unknown }).__sd = d   // console access while developing
    } catch (e) {
      const msg = (e as Error).message
      if (!/No device selected/i.test(msg)) setError(msg)
    } finally { setConnecting(false) }
  }

  const disconnect = async () => { await dev?.close(); setDev(null) }

  return (
    <div className="app">
      <header className="top">
        <div className="brand"><span className="logo">◆</span> StompDesk <span className="tag">para HXtra</span></div>
        <div className="top-right">
          {dev ? (
            <>
              <span className="pill ok">{dev.label}</span>
              {dev.features.mirror && <span className="pill">espelho</span>}
              {dev.features.input && <span className="pill">controles</span>}
              <button className="ghost" onClick={disconnect}>Desconectar</button>
            </>
          ) : null}
        </div>
      </header>
      {error && <div className="banner err">{error}</div>}
      {dev ? <Editor dev={dev} /> : <Welcome connecting={connecting} onConnect={connect} />}
    </div>
  )
}

function Welcome({ connecting, onConnect }: { connecting: boolean; onConnect: (demo: boolean, paired?: USBDevice) => void }) {
  const usb = typeof navigator !== 'undefined' && 'usb' in navigator
  const [paired, setPaired] = useState<USBDevice | null>(null)
  useEffect(() => {
    UsbLink.paired().then(setPaired).catch(() => {})
    if (!usb) return
    const on = () => UsbLink.paired().then(setPaired).catch(() => {})
    navigator.usb.addEventListener('connect', on)
    navigator.usb.addEventListener('disconnect', on)
    return () => { navigator.usb.removeEventListener('connect', on); navigator.usb.removeEventListener('disconnect', on) }
  }, [usb])
  return (
    <main className="welcome">
      <h1>Edite sua HX Stomp pelo navegador</h1>
      <p>
        Conecta por WebUSB no mesmo canal que o editor oficial usa. Com o firmware HXtra, ganha também o espelho da
        tela e os controles da pedaleira na tela do computador.
      </p>
      <div className="cta">
        {paired && (
          <button className="primary" disabled={connecting} onClick={() => onConnect(false, paired)}>
            {connecting ? 'Conectando…' : `Reconectar ${paired.productName || 'HX Stomp'}`}
          </button>
        )}
        <button className={paired ? 'ghost' : 'primary'} disabled={!usb || connecting} onClick={() => onConnect(false)}>
          {connecting && !paired ? 'Conectando…' : paired ? 'Outra pedaleira…' : 'Conectar via USB'}
        </button>
        <button className="ghost" disabled={connecting} onClick={() => onConnect(true)}>Abrir modo demo</button>
      </div>
      {!usb && <p className="err">Este navegador não tem WebUSB. Use Chrome ou Edge no desktop.</p>}
      <ul className="notes">
        <li>Feche o HX Edit antes: só um programa por vez fala com a pedaleira.</li>
        <li>As edições vão para o edit buffer. Nada é gravado na memória até você salvar na própria pedaleira.</li>
        <li>No Linux pode ser preciso uma regra udev para o Chrome acessar o USB (vendor 0e41).</li>
      </ul>
    </main>
  )
}

function Editor({ dev }: { dev: HxDevice }) {
  const [cur, setCur] = useState<Current | null>(null)
  const [list, setList] = useState<PresetName[]>([])
  const [preset, setPreset] = useState<Preset | null>(null)
  const [sel, setSel] = useState<number | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [leds, setLeds] = useState<Led[]>([])
  const quietUntil = useRef(0)
  const pushTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const userLabels = useLabels()
  const [catalog, setCatalog] = useState<Catalog | null>(loadSavedCatalog)
  useEffect(() => {
    if (!catalog) fetchLocalCatalog().then(c => { if (c) { setCatalog(c); saveCatalog(c) } })
  }, [catalog])
  useEffect(() => {
    if (import.meta.env.DEV) (window as unknown as Record<string, unknown>).__hx = { dev, cur, preset }
  }, [dev, cur, preset])
  const labels = {
    label: (id?: number) => {
      if (id === undefined) return '?'
      const own = userLabels.names[id]
      return own ?? catalog?.models[id]?.name ?? `Modelo ${id}`
    },
    rename: userLabels.rename,
  }
  const color = (id?: number) => {
    const m = id === undefined ? undefined : catalog?.models[id]
    return m?.group ? catalog?.categories[m.group]?.color : undefined
  }

  const task = useCallback(async (what: string, fn: () => Promise<void>) => {
    setBusy(what); setErr(null)
    try { await fn() } catch (e) { setErr((e as Error).message) } finally { setBusy(null) }
  }, [])

  const presetRef = useRef<Preset | null>(null)

  const [reloads, setReloads] = useState(0)   // bumps on every full reload, so the footswitches are read again
  const reload = useCallback(async () => {
    setReloads(n => n + 1)
    clearTimeout(pushTimer.current)          // an edit not sent yet belongs to the buffer being replaced
    const c = await dev.current()
    const p = decodePreset(await dev.getPresetBlob())
    presetRef.current = p
    setCur(c)
    setPreset(p)
  }, [dev])

  /** Send an edit still waiting in the debounce now (before a command that works on the unit's buffer). */
  const flush = useRef<() => Promise<void>>(async () => {})

  useEffect(() => {
    task('Lendo a pedaleira…', async () => {
      await reload()
      const c = await dev.current()
      setList(await dev.presetList(c.setlist))
    })
  }, [dev, reload, task])

  // The unit tells the notify service about every change made on it (or by us).
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined
    const off = dev.onNotify(() => {
      if (Date.now() < quietUntil.current) return
      clearTimeout(t)
      t = setTimeout(() => { reload().catch(() => {}) }, 600)
    })
    return () => { off(); clearTimeout(t) }
  }, [dev, reload])

  const blocks = preset ? readBlocks(preset) : []
  const selected = blocks.find(b => b.index === sel) ?? null

  /** Apply an edit locally at once, send it to the unit shortly after (edits in a burst go as one write). */
  const edit = (fn: (p: Preset) => void) => {
    if (!preset) return
    fn(preset)
    setPreset({ ...preset })
    setCur(c => (c ? { ...c, modified: true } : c))
    clearTimeout(pushTimer.current)
    const send = async () => {
      flush.current = async () => {}
      if (presetRef.current?.sections !== preset.sections) return   // replaced by a reload meanwhile
      quietUntil.current = Date.now() + 2500
      await dev.setPresetBlob(encodePreset(preset)).catch(e => setErr((e as Error).message))
    }
    flush.current = async () => { clearTimeout(pushTimer.current); await send() }
    pushTimer.current = setTimeout(send, 350)
  }

  // Knob edits go to the unit one by one (0x1e), the latest value per knob, without rewriting the
  // whole edit buffer. A knob the unit refuses that way (only float knobs are checked) falls back
  // to the edit buffer write.
  const pendingParams = useRef(new Map<string, { object: number; index: number; value: number | boolean; sub: 0 | 1 }>())
  const sendingParams = useRef(false)
  const pumpParams = useCallback(async () => {
    if (sendingParams.current) return
    sendingParams.current = true
    try {
      while (pendingParams.current.size) {
        const [key, job] = pendingParams.current.entries().next().value!
        pendingParams.current.delete(key)
        const p = presetRef.current
        if (!p) break
        const list = (p.sections.get(0) as Map<unknown, unknown>).get(22) as unknown[]
        const vals = ((((list[job.object] as Map<unknown, unknown>).get(20)) as Map<unknown, unknown>).get(job.sub === 1 ? 12 : 11) as Map<unknown, unknown>).get(4) as never[]
        quietUntil.current = Date.now() + 1500
        try {
          await dev.setParam(job.object, job.index, typedParam(vals[job.index], job.value), job.sub)
        } catch {
          // the whole edit buffer then, as before (it already holds the new value)
          await dev.setPresetBlob(encodePreset(p)).catch(e => setErr((e as Error).message))
        }
      }
    } finally { sendingParams.current = false }
  }, [dev])

  const editParam = (object: number, index: number, value: number | boolean, sub: 0 | 1 = 0) => {
    if (!preset) return
    setParam(preset, object, index, value, sub)
    setPreset({ ...preset })
    setCur(c => (c ? { ...c, modified: true } : c))
    pendingParams.current.set(`${object}:${sub}:${index}`, { object, index, value, sub })
    pumpParams()
  }

  // Model picker: swap a block's model, or create a block in an empty slot (0x28, live).
  // mode 'cab': choose the cab of an amp+cab block (amp = its amp model, kept)
  const [picking, setPicking] = useState<{ index: number; current?: number; mode?: 'cab'; amp?: number; cab?: number } | null>(null)
  const catDefaults = (m?: ModelDef): MP[] | undefined => m?.params.map(p => (p.valueType === 2 ? Boolean(p.def) : p.valueType === 0 ? Math.round(Number(p.def ?? 0)) : new F32(Number(p.def ?? 0))))
  const pickModel = (m: ModelDef, withCab: boolean) => {
    const target = picking
    setPicking(null)
    if (!target) return
    // the model, and the cab that goes with it: a cab picked for an amp+cab block; the block's own cab
    // when its amp is swapped; else the amp's suggested cab (mic-IR first, as 3.80 does) when asked
    let model = m.num, cab: number | undefined
    if (target.mode === 'cab') { model = target.amp!; cab = m.num }
    else if (m.group === 'Amp' && withCab) cab = target.cab ?? m.irCab ?? m.cab
    task(`Carregando ${m.name}…`, async () => {
      await flush.current()
      quietUntil.current = Date.now() + 3000
      // 0x28 rebuilds the block with default knobs (seen on a unit: Drive 0.9 went back to 0.39 on a cab
      // swap), so the half that stays the same gets its knobs back afterwards
      const before = blocks.find(b => b.index === target.index)
      const keepAmp = before && !before.empty && before.modelId === model ? before.params : undefined
      const keepCab = before && before.paired && cab !== undefined && before.cabId === cab ? before.cabParams : undefined
      // the demo has no unit to fill the defaults in; the catalog's are close enough there
      const defaults = catDefaults(catalog?.models[model])
      const entry = await dev.setModel(target.index, model, defaults, cab, cab !== undefined ? catDefaults(catalog?.models[cab]) : undefined)
      await adopt(target.index, entry, keepAmp, keepCab)
      setSel(target.index)
    })
  }

  // Favorite blocks (kept in this browser): saved from the block panel, inserted from the picker.
  const [favorites, setFavorites] = useState<Favorite[]>(() => loadFavorites())
  const updateFavorites = (list: Favorite[]) => { saveFavorites(list); setFavorites(list) }
  const saveFavorite = (b: Block) => {
    const name = window.prompt('Nome do favorito:', labels.label(b.modelId))
    if (name === null) return
    updateFavorites([...favorites, favoriteFrom(b, name)])
    setNote(`"${name.trim() || 'Favorito'}" salvo nos favoritos deste navegador.`)
  }
  const pickFavorite = (f: Favorite) => {
    const target = picking
    setPicking(null)
    if (!target) return
    task(`Inserindo ${f.name}…`, async () => {
      await flush.current()
      quietUntil.current = Date.now() + 3000
      const entry = await dev.setModel(target.index, f.model, catDefaults(catalog?.models[f.model]), f.cab,
        f.cab !== undefined ? catDefaults(catalog?.models[f.cab]) : undefined)
      // the unit builds it with default knobs: the favorite's own go back one by one (0x1e)
      await adopt(target.index, entry, unpackValues(f.params), f.cab !== undefined ? unpackValues(f.cabParams) : undefined)
      const p = presetRef.current
      if (p && !f.enabled) {
        await dev.setEnabled(target.index, false).catch(() => {})
        setEnabled(p, target.index, false)
        const copy = { ...p }
        presetRef.current = copy
        setPreset(copy)
      }
      setSel(target.index)
    })
  }
  const renameFavorite = (f: Favorite) => {
    const name = window.prompt('Novo nome do favorito:', f.name)?.trim().slice(0, 40)
    if (name) updateFavorites(favorites.map(x => (x.id === f.id ? { ...x, name } : x)))
  }
  const deleteFavorite = (f: Favorite) => {
    if (window.confirm(`Tirar "${f.name}" dos favoritos?`)) updateFavorites(favorites.filter(x => x.id !== f.id))
  }

  /** Put the unit's new slot entry into the preset, then send back knobs that should survive the rebuild. */
  const adopt = async (index: number, entry: MP, keepAmp?: MP[], keepCab?: MP[]) => {
    const p = presetRef.current
    if (!p) return
    putEntry(p, index, entry)
    for (const [sub, old] of [[0, keepAmp], [1, keepCab]] as const) {
      if (!old) continue
      const now = readBlocks(p).find(b => b.index === index)
      const fresh = sub === 0 ? now?.params : now?.cabParams
      if (!fresh || fresh.length !== old.length) continue
      for (let k = 0; k < old.length; k++) {
        if (paramKind(old[k]) !== paramKind(fresh[k]) || paramNumber(old[k]) === paramNumber(fresh[k])) continue
        await dev.setParam(index, k, old[k], sub).catch(() => {})
        setParam(p, index, k, typeof old[k] === 'boolean' ? (old[k] as boolean) : paramNumber(old[k]), sub)
      }
    }
    const copy = { ...p }
    presetRef.current = copy
    setPreset(copy)
    setCur(c => (c ? { ...c, modified: true } : c))
  }

  // On/off live (0x29); the whole edit buffer if the unit refuses.
  const toggleBlock = (b: Block) => {
    if (!preset) return
    setEnabled(preset, b.index, !b.enabled)
    setPreset({ ...preset })
    setCur(c => (c ? { ...c, modified: true } : c))
    quietUntil.current = Date.now() + 1500
    dev.setEnabled(b.index, !b.enabled).catch(() => edit(() => {}))
  }

  // Preset management in memory: rename, copy/paste, swap, clear. Before overwriting a preset that
  // isn't empty, the app saves a backup of it (a file the Restaurar button reads).
  const [clip, setClip] = useState<PresetClip | null>(null)
  const [swapFrom, setSwapFrom] = useState<number | null>(null)
  const isEmptySlot = (i: number) => (list[i]?.name ?? '') === 'New Preset'
  const guardCurrent = (targets: number[]) => {
    if (cur && cur.modified && targets.includes(cur.preset)) {
      setErr(`O preset ${presetLabel(cur.preset)} está carregado com edição não salva: salve ou recarregue antes.`)
      return false
    }
    return true
  }
  const keepCopies = async (targets: number[]) => {
    if (!cur) return
    const items = []
    for (const t of targets) {
      const doc = await readSlotOrNull(dev, cur.setlist, t)       // null: cleared, nothing to keep
      if (doc) items.push({ preset: t, name: list[t]?.name ?? '', doc })
    }
    if (items.length) downloadBackup(backupFrom(dev.label, cur.setlist, items))
  }
  const afterLibrary = async (touched: number[]) => {
    if (!cur) return
    setList(await dev.presetList(cur.setlist))
    if (touched.includes(cur.preset)) {
      await dev.select(cur.preset, cur.setlist)
      await reload()
    }
  }
  const libraryTask = (what: string, touched: number[], fn: () => Promise<string>) => task(what, async () => {
    try { setNote(await fn()) } catch (e) {
      const before = e instanceof LibraryError ? e.before : undefined
      if (before?.length && cur) downloadBackup(backupFrom(dev.label, cur.setlist, before))
      throw new Error(`${(e as Error).message}${before?.length ? ' (o conteúdo anterior foi baixado como backup)' : ''}`)
    } finally { await afterLibrary(touched).catch(() => {}) }
  })
  const renameP = (i: number) => {
    const name = window.prompt(`Novo nome para ${presetLabel(i)} (até 16 letras):`, list[i]?.name ?? '')?.trim()
    if (!name || !cur || name === list[i]?.name) return
    libraryTask('Renomeando…', [], async () => { await renamePreset(dev, cur.setlist, i, name); return `${presetLabel(i)} agora se chama "${name.slice(0, 16)}".` })
  }
  const copyP = (i: number) => {
    if (!cur) return
    task('Copiando…', async () => { setClip(await copyPreset(dev, cur.setlist, i)); setNote(`"${list[i]?.name}" copiado. Use 📋 num preset para colar.`) })
  }
  const pasteP = (i: number) => {
    if (!cur || !clip || !guardCurrent([i])) return
    if (!isEmptySlot(i) && !window.confirm(`Colar "${clip.name}" em ${presetLabel(i)} substitui "${list[i]?.name}". Antes, o app baixa um backup dele. Continuar?`)) return
    libraryTask('Colando…', [i], async () => {
      await keepCopies([i])
      await pastePreset(dev, cur.setlist, i, clip)
      return `"${clip.name}" colado em ${presetLabel(i)}, conferido byte a byte.`
    })
  }
  const swapP = (i: number) => {
    if (!cur) return
    if (swapFrom === null) { setSwapFrom(i); setNote(`Escolha com ⇄ o preset que troca de lugar com ${presetLabel(i)}.`); return }
    const a = swapFrom
    setSwapFrom(null)
    if (a === i || !guardCurrent([a, i])) return
    if (!window.confirm(`Trocar ${presetLabel(a)} "${list[a]?.name}" e ${presetLabel(i)} "${list[i]?.name}" de lugar? Antes, o app baixa um backup dos dois.`)) return
    libraryTask('Trocando de lugar…', [a, i], async () => {
      await keepCopies([a, i])
      await swapPresets(dev, cur.setlist, a, i)
      return `${presetLabel(a)} e ${presetLabel(i)} trocados de lugar, conferidos byte a byte.`
    })
  }
  const clearP = (i: number) => {
    if (!cur || !guardCurrent([i])) return
    if (!window.confirm(`Apagar ${presetLabel(i)} "${list[i]?.name}"? Ele volta a ser um "New Preset" vazio. Antes, o app baixa um backup dele.`)) return
    libraryTask('Apagando…', [i], async () => {
      await keepCopies([i])
      await clearPreset(dev, cur.setlist, i)
      return `${presetLabel(i)} apagado.`
    })
  }

  // .hlx import: the file becomes the unit's document and goes into a memory slot like a paste
  // (backup of what was there first, then written and checked byte for byte).
  const hlxInput = useRef<HTMLInputElement>(null)
  const [hlxTarget, setHlxTarget] = useState<number | null>(null)
  const importHlx = async (file: File | undefined) => {
    const i = hlxTarget
    setHlxTarget(null)
    if (!file || i === null || !cur || !catalog) return
    if (!guardCurrent([i])) return
    let made
    try {
      const fw = num(get(decodePreset(await dev.getPresetBlob()).sections.get(7) ?? null, 35))
      made = fromHlx(JSON.parse(await file.text()), catalog, fw)
    } catch (e) { setErr(`Não deu para ler ${file.name}: ${(e as Error).message}`); return }
    const target = list[i]?.name ?? ''
    if (!window.confirm(`Importar "${made.name}" em ${presetLabel(i)}${isEmptySlot(i) ? '' : `, no lugar de "${target}" (antes, o app baixa um backup dele)`}?`)) return
    libraryTask('Importando…', [i], async () => {
      await keepCopies([i])
      await pastePreset(dev, cur.setlist, i, { doc: made.doc, name: made.name, from: -1 })
      return `"${made.name}" importado em ${presetLabel(i)}, conferido byte a byte.${made.notes.length ? ` Ficou de fora: ${made.notes.join('; ')}.` : ''}`
    })
  }

  // .hlx export: from the unit's memory (a preset in the list) or from what is loaded, edits included.
  const exportHlx = (from: 'slot' | 'loaded', i?: number) => {
    if (!cur || !catalog) { setErr('Para exportar .hlx o app precisa dos nomes do HX Edit: carregue o catálogo antes.'); return }
    task('Exportando…', async () => {
      const slot = from === 'slot' ? i! : cur.preset
      const doc = from === 'slot' ? await readSlotOrNull(dev, cur.setlist, slot) : await dev.getPresetBlob()
      if (!doc) throw new Error(`${presetLabel(slot)} está vazio: não há o que exportar.`)
      const name = (list[slot]?.name ?? cur.name).trim()
      const out = toHlx(decodePreset(doc), catalog, name, dev.label.includes('XL') ? HX_STOMP_XL_DEVICE : HX_STOMP_DEVICE)
      downloadHlx(out.doc, name)
      setNote(`"${name}" exportado como .hlx${from === 'loaded' && cur.modified ? ', com a edição não salva' : ''}.${out.skipped.length ? ` Ficou de fora: ${out.skipped.join('; ')}.` : ''}`)
    })
  }

  const select = (i: number) => task('Trocando de preset…', async () => {
    if (!cur) return
    clearTimeout(pushTimer.current)                     // the unit drops unsaved edits on a preset change anyway
    flush.current = async () => {}
    quietUntil.current = Date.now() + 2500
    await dev.select(i, cur.setlist)
    setSel(null)
    await reload()
  })

  const move = (from: number, to: number) => task('Movendo bloco…', async () => {
    await flush.current()
    quietUntil.current = Date.now() + 2500
    await dev.moveBlock(from, to)
    setSel(to)
    await reload()
  })

  // Backup of the whole setlist (read-only) and the IR list.
  const [irs, setIrs] = useState<IrInfo[] | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const loadIrs = useCallback(() => { dev.listIRs().then(setIrs).catch(() => setIrs([])) }, [dev])
  useEffect(() => { loadIrs() }, [loadIrs])
  const backup = () => {
    if (!cur || !list.length) return
    setNote(null)
    task('Backup…', async () => {
      await flush.current()
      const b = await makeBackup(dev, cur.setlist, list, (done, total) => setBusy(`Backup: ${done} de ${total} presets…`))
      const file = downloadBackup(b)
      setNote(`Backup salvo: ${file} (${b.presets.length} presets${b.failed.length ? `, ${b.failed.length} falharam` : ''}, ${b.irs.length} IRs listados).`)
    })
  }

  // Restore: pick a backup file, choose presets, write them back (librarian 0x08) and check each.
  const restoreInput = useRef<HTMLInputElement>(null)
  const [globalsOpen, setGlobalsOpen] = useState(false)
  const [testsOpen, setTestsOpen] = useState(false)
  const [restoring, setRestoring] = useState<Backup | null>(null)
  const pickBackup = async (f: File | undefined) => {
    if (!f) return
    try { setRestoring(await readBackupFile(f)) } catch (e) { setErr((e as Error).message) }
  }
  const doRestore = (b: Backup, indexes: number[], safety: boolean) => {
    setRestoring(null)
    setNote(null)
    task('Restaurando…', async () => {
      await flush.current()
      if (safety && cur) {
        const now = await makeBackup(dev, cur.setlist, list, (d, t) => setBusy(`Backup de segurança: ${d} de ${t}…`))
        downloadBackup(now)
      }
      quietUntil.current = Date.now() + 60000
      const res = await restore(dev, b, indexes, (d, t) => setBusy(`Restaurando: ${d} de ${t}…`))
      quietUntil.current = 0
      setList(await dev.presetList(b.setlist))
      const bad = res.filter(r => !r.ok)
      setNote(bad.length
        ? `Restaurados ${res.length - bad.length} de ${res.length}. Com problema: ${bad.map(r => `${presetLabel(r.index)} (${r.error})`).join('; ')}.`
        : res.length === 1
          ? `Restaurado 1 preset (${presetLabel(res[0].index)}), conferido byte a byte.`
          : `Restaurados ${res.length} presets, todos conferidos byte a byte.`)
    })
  }

  // IRs: upload a WAV to the first empty slot, rename, delete. Each waits for the unit's list to show it.
  const irInput = useRef<HTMLInputElement>(null)
  const uploadIR = async (f: File | undefined) => {
    if (!f) return
    setNote(null)
    let prepared: ReturnType<typeof prepareIR>, info: string
    try {
      const w = parseWav(await f.arrayBuffer())
      prepared = prepareIR(w)
      info = `${w.rate / 1000} kHz, ${w.channels === 1 ? 'mono' : `${w.channels} canais (vai o primeiro)`}, ${w.frames} amostras`
    } catch (e) { setErr(`${f.name}: ${(e as Error).message}`); return }
    const used = new Set((irs ?? []).map(i => i.slot))
    const slot = Array.from({ length: 128 }, (_, k) => k).find(k => !used.has(k))
    if (slot === undefined) { setErr('Os 128 slots de IR estão ocupados. Apague um antes.'); return }
    const name = f.name.replace(/\.wav$/i, '').slice(0, 31)
    const extra = [prepared.resampled && `convertido para ${IR_RATE / 1000} kHz`, prepared.truncated && 'cortado em 2048 amostras (43 ms)'].filter(Boolean).join(', ')
    if (!window.confirm(`Enviar "${name}" para o slot de IR ${slot + 1}?\n\n${info}${extra ? `\n${extra}` : ''}`)) return
    task(`Enviando IR para o slot ${slot + 1}…`, async () => {
      await flush.current()
      await dev.uploadIR(slot, name, prepared.samples)
      setNote(`IR "${name}" gravado no slot ${slot + 1}${extra ? ` (${extra})` : ''}.`)
      loadIrs()
    })
  }
  const renameIR = (ir: IrInfo) => {
    const name = window.prompt(`Novo nome para o IR ${ir.slot + 1}:`, ir.name)?.trim().slice(0, 31)
    if (!name || name === ir.name) return
    task('Renomeando IR…', async () => { await dev.renameIR(ir.slot, name); loadIrs() })
  }
  const deleteIR = (ir: IrInfo) => {
    if (!window.confirm(`Apagar o IR ${ir.slot + 1} "${ir.name}" da pedaleira? Presets que usam esse slot ficam sem IR. Não dá para desfazer pelo app.`)) return
    task('Apagando IR…', async () => { await dev.clearIR(ir.slot); setNote(`IR ${ir.slot + 1} apagado.`); loadIrs() })
  }

  // Footswitches of the edit buffer (FS1..FS5), read again after every change to them or to the preset.
  const [fs, setFs] = useState<Footswitch[]>([])
  const loadFs = useCallback(async () => {
    try { setFs(await Promise.all([0, 1, 2, 3, 4].map(i => dev.getFootswitch(i)))) } catch { setFs([]) }
  }, [dev])
  useEffect(() => { if (cur) loadFs() }, [cur?.preset, cur?.setlist, reloads, loadFs])  // eslint-disable-line react-hooks/exhaustive-deps
  // Snapshot name, LED and paste go live, then the edit buffer is read again to show them.
  const snapTask = (what: string, fn: () => Promise<void>) => task(what, async () => {
    await flush.current()
    quietUntil.current = Date.now() + 1500
    await fn()
    await reload()
    setCur(c => (c ? { ...c, modified: true } : c))
  })
  const fsTask = (what: string, fn: () => Promise<void>) => task(what, async () => {
    await flush.current()
    quietUntil.current = Date.now() + 1500
    await fn()
    setCur(c => (c ? { ...c, modified: true } : c))
    await loadFs()
  })
  const bypassFs = (block: number) => fs.find(f => f.assignments.some(a => a.kind === 'bypass' && a.block === block))?.index
  const setBlockFs = (block: number, target: number | null) => fsTask('Footswitch…', async () => {
    const now = bypassFs(block)
    if (now !== undefined) await dev.unassignBypass(block, now)
    if (target !== null) await dev.assignBypass(block, target)
  })

  // Controller assignments: read from the preset (section 4); each write is followed by a reload,
  // since the table only lives in the unit's edit buffer.
  const controllers = preset ? readControllers(preset) : []
  const ctlOf = (block: number, sub: number, param: number) =>
    controllers.find(c => c.block === block && c.sub === sub && c.param === param && !c.setting)
  const ctlTask = (what: string, fn: () => Promise<void>) => task(what, async () => {
    await flush.current()
    quietUntil.current = Date.now() + 2000
    await fn()
    await reload()
  })
  const ctlHandlers = (block: number, sub: 0 | 1, values: MP[]): CtlHandlers => ({
    of: k => ctlOf(block, sub, k),
    assign: (k, source) => ctlTask('Controlador…', () => dev.assignController(block, sub, k, source)),
    range: (k, end, v) => ctlTask('Faixa do controlador…', () => dev.setControllerRange(block, sub, k, end, typedParam(values[k], v))),
    cc: (k, n) => ctlTask('CC do controlador…', () => dev.setControllerCC(block, sub, k, n)),
  })

  const [saving, setSaving] = useState(false)
  const save = (name: string) => task('Salvando na pedaleira…', async () => {
    if (!cur) return
    await flush.current()
    quietUntil.current = Date.now() + 4000
    await dev.save(cur.setlist, cur.preset, name)
    setSaving(false)
    await reload()
    setList(await dev.presetList(cur.setlist))
  })

  // Snapshots 4..6 (HXtra) need MIDI CC 69: the USB command only reaches the live bank.
  const [midi, setMidi] = useState<SnapshotMidi | null>(null)
  const [midiErr, setMidiErr] = useState<string | null>(null)
  const [snapIdx, setSnapIdx] = useState<number | null>(null)   // 0..5, what we last selected
  const demo = dev instanceof DemoDevice
  const six = !!midi || demo
  const connectMidi = async () => {
    setMidiErr(null)
    try { setMidi(await SnapshotMidi.open()) } catch (e) { setMidiErr((e as Error).message) }
  }
  useEffect(() => () => midi?.close(), [midi])
  useEffect(() => { setSnapIdx(null) }, [cur?.preset, cur?.setlist])

  const snapshot = (i: number) => task(`Snapshot ${i + 1}…`, async () => {
    await flush.current()
    if (midi) midi.recall(i)
    else await dev.recallSnapshot(i)
    setSnapIdx(i)
    setCur(c => (c ? { ...c, snapshot: i % 3 } : c))
  })
  // The unit reports the snapshot within the live bank (0..2); our last choice says which bank.
  const litSnap = cur ? (snapIdx !== null && snapIdx % 3 === cur.snapshot ? snapIdx : cur.snapshot) : null

  return (
    <main className="editor">
      <aside className="presets">
        <h2>Presets</h2>
        <ol>
          {list.map(p => (
            <li key={p.index} className={'preset-row' + (swapFrom === p.index ? ' swapping' : '')}>
              <button className={cur?.preset === p.index ? 'active' : ''} onClick={() => select(p.index)}>
                <span className="num">{presetLabel(p.index)}</span>
                <span className="pname">{p.name || '(vazio)'}</span>
              </button>
              {!demo && (
                <span className="preset-actions">
                  <button className="ghost small" disabled={!!busy} onClick={() => renameP(p.index)} title="Renomear">✎</button>
                  <button className="ghost small" disabled={!!busy} onClick={() => copyP(p.index)} title="Copiar">⧉</button>
                  {clip && <button className="ghost small" disabled={!!busy} onClick={() => pasteP(p.index)} title={`Colar "${clip.name}" aqui`}>📋</button>}
                  <button className={'ghost small' + (swapFrom === p.index ? ' on' : '')} disabled={!!busy}
                    onClick={() => (swapFrom === p.index ? setSwapFrom(null) : swapP(p.index))} title={swapFrom === null ? 'Trocar de lugar com outro' : 'Trocar com este'}>⇄</button>
                  <button className="ghost small" disabled={!!busy} onClick={() => exportHlx('slot', p.index)} title="Exportar como .hlx (como está gravado na pedaleira)">⤓</button>
                  <button className="ghost small" disabled={!!busy || !catalog} onClick={() => { setHlxTarget(p.index); hlxInput.current?.click() }} title="Importar um .hlx do HX Edit neste lugar">⤒</button>
                  <button className="ghost small danger" disabled={!!busy} onClick={() => clearP(p.index)} title="Apagar">✕</button>
                </span>
              )}
            </li>
          ))}
        </ol>
        <h2 className="irs-head">IRs {irs ? `(${irs.length})` : ''}
          <button className="ghost small" onClick={loadIrs} title="Ler de novo">↻</button>
          <button className="ghost small" disabled={!!busy} onClick={() => irInput.current?.click()} title="Envia um arquivo .wav para o primeiro slot vazio">Enviar…</button>
          <input ref={irInput} type="file" accept=".wav,audio/wav,audio/x-wav" hidden onChange={e => { uploadIR(e.target.files?.[0]); e.target.value = '' }} />
        </h2>
        <ol className="irs">
          {irs === null && <li className="muted small">Lendo…</li>}
          {irs?.length === 0 && <li className="muted small">Nenhum IR.</li>}
          {irs?.map(ir => (
            <li key={ir.slot} title={ir.md5 ? `MD5 ${ir.md5}` : undefined}>
              <span className="num">{String(ir.slot + 1).padStart(3, '0')}</span>
              <span className="pname">{ir.name || '(sem nome)'}</span>
              <span className="ir-actions">
                <button className="ghost small" disabled={!!busy} onClick={() => renameIR(ir)} title="Renomear">✎</button>
                <button className="ghost small danger" disabled={!!busy} onClick={() => deleteIR(ir)} title="Apagar">✕</button>
              </span>
            </li>
          ))}
        </ol>
      </aside>

      <section className="center">
        <div className="preset-head">
          <div>
            <div className="muted">{cur ? `Setlist ${cur.setlist + 1} · ${presetLabel(cur.preset)}` : ' '}</div>
            <h1>{cur?.name || ' '}</h1>
          </div>
          <div className="status">
            {busy ? <span className="muted">{busy}</span>
              : cur?.modified ? <span className="pill warn">editado, não salvo</span>
              : <span className="pill">sem alterações</span>}
            <button className="ghost" onClick={() => task('Recarregando…', async () => {
              await reload()
              if (cur) setList(await dev.presetList(cur.setlist))
              loadIrs()
            })}>Recarregar</button>
            <button className="ghost" disabled={!!busy || !list.length} onClick={backup}
              title="Baixa todos os presets do setlist como estão gravados na pedaleira, mais a lista de IRs. Não muda nada na pedaleira.">Backup</button>
            <button className="ghost" disabled={!!busy} onClick={() => exportHlx('loaded')}
              title="Baixa o preset carregado como .hlx, o arquivo do HX Edit, com a edição não salva se houver">Exportar .hlx</button>
            <button className="ghost" disabled={!!busy} onClick={() => restoreInput.current?.click()}
              title="Escolhe um backup do StompDesk e grava os presets de volta nos slots.">Restaurar…</button>
            <button className="ghost" disabled={!!busy} onClick={() => setGlobalsOpen(true)}
              title="Configurações globais da pedaleira (Global Settings)">Globais</button>
            {!demo && <button className="ghost" disabled={!!busy || cur?.modified} onClick={() => setTestsOpen(true)}
              title={cur?.modified ? 'Salve ou descarte a edição antes: os testes trocam de preset' : 'Bateria de testes na pedaleira'}>Testes</button>}
            <input ref={hlxInput} type="file" accept=".hlx,application/json" hidden
              onChange={e => { importHlx(e.target.files?.[0]); e.target.value = '' }} />
            <input ref={restoreInput} type="file" accept=".json,application/json" hidden
              onChange={e => { pickBackup(e.target.files?.[0]); e.target.value = '' }} />
            <button className="primary slim" disabled={!cur || !!busy} onClick={() => setSaving(true)}>Salvar</button>
          </div>
        </div>
        <div className="snapshots">
          <span className="muted small">Snapshots</span>
          {(six ? [0, 1, 2, 3, 4, 5] : [0, 1, 2]).map(i => (
            <button key={i} className={'ghost small' + (litSnap === i ? ' snap-on' : '') + (i === 3 ? ' bank-b' : '')}
              onClick={() => snapshot(i)}>{i + 1}</button>
          ))}
          {!demo && !midi && (
            <button className="ghost small" onClick={connectMidi} title="HXtra: snapshots 4 a 6 por MIDI CC 69">4 a 6 via MIDI…</button>
          )}
          {midi && (
            <label className="muted small midi-ch" title={`Porta ${midi.port}. Use o canal MIDI da pedaleira (Global Settings > MIDI/Tempo).`}>
              MIDI canal
              <select value={midi.channel} onChange={e => { midi.setChannel(Number(e.target.value)); setMidi(midi) ; setSnapIdx(null) }}>
                {Array.from({ length: 16 }, (_, k) => <option key={k} value={k + 1}>{k + 1}</option>)}
              </select>
            </label>
          )}
          {midiErr && <span className="err small">{midiErr}</span>}
        </div>
        {globalsOpen && <GlobalSettings dev={dev} onClose={() => setGlobalsOpen(false)} />}
        {testsOpen && <HardwareTests dev={dev} onClose={() => setTestsOpen(false)}
          onDone={() => task('Recarregando…', async () => { await reload(); if (cur) setList(await dev.presetList(cur.setlist)); loadIrs() })} />}
        {restoring && cur && (
          <RestoreDialog backup={restoring} current={list} device={dev.label} setlist={cur.setlist} label={presetLabel}
            onCancel={() => setRestoring(null)} onRestore={(idx, safety) => doRestore(restoring, idx, safety)} />
        )}
        {picking && catalog && (
          <ModelPicker catalog={catalog} current={picking.current} only={picking.mode === 'cab' ? 'Cab' : undefined}
            title={picking.mode === 'cab' ? 'Trocar cab' : picking.current === undefined ? 'Adicionar bloco' : 'Trocar modelo'}
            onPick={pickModel} onClose={() => setPicking(null)}
            favorites={picking.mode === 'cab' ? undefined : favorites}
            onPickFavorite={pickFavorite} onRenameFavorite={renameFavorite} onDeleteFavorite={deleteFavorite}
            onExportFavorites={() => exportFavorites(favorites)}
            onImportFavorites={async file => {
              try { updateFavorites(await importFavorites(file, favorites)) } catch (e) { setErr((e as Error).message) }
            }} />
        )}
        {saving && cur && (
          <SaveDialog current={cur} onCancel={() => setSaving(false)} onSave={save} slot={presetLabel(cur.preset)} />
        )}
        {err && <div className="banner err">{err}</div>}
        {note && <div className="banner ok" onClick={() => setNote(null)}>{note}</div>}

        <CatalogBar catalog={catalog} onLoad={c => { setCatalog(c); saveCatalog(c) }} onClear={() => { clearCatalog(); setCatalog(null) }} />

        <Chain blocks={blocks} sel={sel} onSelect={setSel} onMove={move} label={labels.label} color={color}
          onToggle={toggleBlock}
          onAdd={catalog ? b => setPicking({ index: b.index }) : undefined} />

        {selected && !selected.empty ? (
          <Inspector key={`${selected.index}-${selected.modelId}`} block={selected} label={labels.label(selected.modelId)}
            color={color(selected.modelId)} defs={selected.modelId !== undefined ? catalog?.models[selected.modelId]?.params : undefined}
            symbol={selected.modelId !== undefined ? catalog?.models[selected.modelId]?.symbol : undefined}
            onRename={n => labels.rename(selected.modelId!, n)}
            onParam={(k, v) => editParam(selected.index, k, v)}
            ctl={ctlHandlers(selected.index, 0, selected.params)}
            cabCtl={ctlHandlers(selected.index, 1, selected.cabParams)}
            onToggle={() => toggleBlock(selected)}
            onFavorite={() => saveFavorite(selected)}
            onSwap={catalog ? () => setPicking({ index: selected.index, current: selected.modelId, cab: selected.paired ? selected.cabId : undefined }) : undefined}
            cabName={selected.paired ? labels.label(selected.cabId) : undefined}
            cabDefs={selected.paired && selected.cabId !== undefined ? catalog?.models[selected.cabId]?.params : undefined}
            onCabParam={(k, v) => editParam(selected.index, k, v, 1)}
            onSwapCab={catalog && selected.paired ? () => setPicking({ index: selected.index, current: selected.cabId, mode: 'cab', amp: selected.modelId }) : undefined}
            footswitch={bypassFs(selected.index)}
            onFootswitch={target => setBlockFs(selected.index, target)}
            onRemoveCab={selected.paired ? () => task('Removendo o cab…', async () => {
              await flush.current()
              quietUntil.current = Date.now() + 3000
              const entry = await dev.setModel(selected.index, selected.modelId!, catDefaults(catalog?.models[selected.modelId!]))
              await adopt(selected.index, entry, selected.params)
            }) : undefined}
            onRemove={() => { edit(p => clearSlot(p, selected.index)); setSel(null) }} />
        ) : (
          <p className="muted empty-hint">Clique num bloco para ver e mexer nos parâmetros. Arraste para trocar de posição.</p>
        )}

        {preset && (
          <Snapshots preset={preset} current={cur?.snapshot ?? 0} busy={!!busy}
            model={id => (id !== undefined ? catalog?.models[id] : undefined)} label={labels.label}
            onRecall={i => snapshot(i)}
            onRename={(i, n) => snapTask('Nome do snapshot…', () => dev.renameSnapshot(i, n))}
            onLed={(i, c) => snapTask('LED do snapshot…', () => dev.setSnapshotLed(i, c))}
            onCopy={() => task('Copiando snapshot…', () => dev.copySnapshot())}
            onPaste={() => snapTask('Colando snapshot…', () => dev.pasteSnapshot())} />
        )}

        {fs.length > 0 && (
          <Footswitches list={fs} busy={!!busy} blockName={i => labels.label(blocks.find(b => b.index === i)?.modelId)}
            onName={(f, n) => fsTask('Nome do footswitch…', () => dev.setFootswitchName(f, n))}
            onColor={(f, c) => fsTask('Cor do LED…', () => dev.setFootswitchColor(f, c))}
            onMomentary={(f, on) => fsTask('Footswitch…', () => dev.setFootswitchMomentary(f, on))}
            onUnassign={(f, b) => fsTask('Footswitch…', () => dev.unassignBypass(b, f))} />
        )}
      </section>

      {(dev.features.mirror || dev.features.input) && (
        <aside className="hxtra">
          <h2>HXtra</h2>
          {dev.features.mirror && <Mirror dev={dev} onLeds={setLeds} />}
          {dev.features.input && <Remote dev={dev} xl={dev.label.includes('XL')} leds={leds} />}
        </aside>
      )}
    </main>
  )
}

function SaveDialog({ current, slot, onSave, onCancel }: {
  current: Current; slot: string; onSave: (name: string) => void; onCancel: () => void
}) {
  const [name, setName] = useState(current.name)
  return (
    <div className="modal-bg" onClick={onCancel}>
      <form className="modal" onClick={e => e.stopPropagation()} onSubmit={e => { e.preventDefault(); if (name.trim()) onSave(name.trim()) }}>
        <h3>Salvar na pedaleira</h3>
        <p className="muted">
          Grava o edit buffer no preset <b>{slot}</b> da memória da HX Stomp, por cima do que estiver lá.
          Não dá para desfazer pelo app.
        </p>
        <label className="field">
          <span>Nome</span>
          <input autoFocus maxLength={16} value={name} onChange={e => setName(e.target.value)} />
        </label>
        <div className="modal-actions">
          <button type="button" className="ghost" onClick={onCancel}>Cancelar</button>
          <button type="submit" className="primary" disabled={!name.trim()}>Salvar em {slot}</button>
        </div>
      </form>
    </div>
  )
}

function presetLabel(i: number) {
  // HX Stomp: banks of three, 01A..42C
  return `${String(Math.floor(i / 3) + 1).padStart(2, '0')}${'ABC'[i % 3]}`
}

const HUES = [8, 32, 200, 140, 270, 330, 50, 180, 100, 230]
const hue = (kind?: number) => HUES[(kind ?? 0) % HUES.length]

function Chain({ blocks, sel, onSelect, onMove, onToggle, onAdd, label, color }: {
  blocks: Block[]; sel: number | null; onSelect: (i: number) => void; onMove: (from: number, to: number) => void
  onToggle: (b: Block) => void; onAdd?: (b: Block) => void
  label: (id?: number) => string; color: (id?: number) => string | undefined
}) {
  const [drag, setDrag] = useState<number | null>(null)
  const usedB = blocks.some(b => b.path === 1 && !b.empty)
  const rows: (0 | 1)[] = usedB ? [0, 1] : [0]
  return (
    <div className="chain">
      {rows.map(path => (
        <div key={path} className="row">
          <div className="io">{path === 0 ? 'In A' : 'In B'}</div>
          <div className="wire" />
          {blocks.filter(b => b.path === path).map(b => {
            const canDrop = drag !== null && b.empty && slotFree(blocks, path, b.slot)
            return (
              <div key={b.index}
                className={'slot' + (b.empty ? ' empty' : '') + (sel === b.index ? ' sel' : '') + (canDrop ? ' drop' : '') + (!b.empty && !b.enabled ? ' off' : '')}
                style={b.empty ? undefined : blockStyle(color(b.modelId), b.kind)}
                draggable={!b.empty}
                onDragStart={() => setDrag(b.index)}
                onDragEnd={() => setDrag(null)}
                onDragOver={e => { if (canDrop) e.preventDefault() }}
                onDrop={() => { if (drag !== null && canDrop) onMove(drag, b.index); setDrag(null) }}
                onClick={() => (b.empty ? onAdd && slotFree(blocks, path, b.slot) && onAdd(b) : onSelect(b.index))}
                onDoubleClick={() => !b.empty && onToggle(b)}
                title={b.empty ? (slotFree(blocks, path, b.slot) ? `Posição ${b.slot + 1} livre${onAdd ? ': clique para adicionar um bloco' : ''}` : `Posição ${b.slot + 1} ocupada no outro caminho`) : `${label(b.modelId)} (duplo clique liga/desliga)`}>
                {b.empty ? <span className="plus">{onAdd && slotFree(blocks, path, b.slot) ? '+' : b.slot + 1}</span> : (
                  <>
                    <span className="led" />
                    <span className="bname">{label(b.modelId)}</span>
                    <span className="bkind">{color(b.modelId) ? '' : `tipo ${b.kind}`}</span>
                  </>
                )}
              </div>
            )
          })}
          <div className="wire" />
          <div className="io">{path === 0 ? 'Out A' : 'Out B'}</div>
        </div>
      ))}
      {!usedB && <p className="muted small">Caminho B vazio. Arraste um bloco para baixo da linha para usar o B (as duas linhas dividem as 8 posições).</p>}
      {!usedB && drag !== null && (
        <div className="row ghost-row">
          <div className="io">In B</div><div className="wire" />
          {blocks.filter(b => b.path === 1).map(b => {
            const ok = slotFree(blocks, 1, b.slot)
            return (
              <div key={b.index} className={'slot empty' + (ok ? ' drop' : '')}
                onDragOver={e => { if (ok) e.preventDefault() }}
                onDrop={() => { if (ok && drag !== null) onMove(drag, b.index); setDrag(null) }}>
                <span className="plus">{b.slot + 1}</span>
              </div>
            )
          })}
          <div className="wire" /><div className="io">Out B</div>
        </div>
      )}
    </div>
  )
}

function Inspector({ block, label, color, defs, symbol, onRename, onParam, onToggle, onRemove, onSwap, cabName, cabDefs, onCabParam, onSwapCab, onRemoveCab, footswitch, onFootswitch, ctl, cabCtl, onFavorite }: {
  block: Block; label: string; color?: string; defs?: ParamDef[]; symbol?: string; onRename: (n: string) => void
  onParam: (k: number, v: number | boolean) => void; onToggle: () => void; onRemove: () => void; onSwap?: () => void
  cabName?: string; cabDefs?: ParamDef[]; onCabParam: (k: number, v: number | boolean) => void
  onSwapCab?: () => void; onRemoveCab?: () => void
  footswitch?: number; onFootswitch: (fs: number | null) => void
  ctl: CtlHandlers; cabCtl: CtlHandlers; onFavorite: () => void
}) {
  const [name, setName] = useState(label)
  return (
    <div className="inspector" style={blockStyle(color, block.kind)}>
      <div className="insp-head">
        <input className="rename" value={name} onChange={e => setName(e.target.value)}
          onBlur={() => { if (name !== label) onRename(name) }}
          onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
          title="Dê um nome a este modelo (fica salvo neste navegador)" />
        <span className="muted">{symbol ? `${symbol} · ` : ''}id {block.modelId} · tipo {block.kind}{block.cabId !== undefined && block.cabId >= 0 ? ` · cab ${block.cabId}` : ''} · {block.path === 0 ? 'A' : 'B'}{block.slot + 1}</span>
        <div className="spacer" />
        <button className={block.enabled ? 'toggle on' : 'toggle'} onClick={onToggle}>{block.enabled ? 'Ligado' : 'Desligado'}</button>
        <label className="muted small fs-select" title="Footswitch que liga e desliga este bloco">
          Footswitch
          <select value={footswitch ?? ''} onChange={e => onFootswitch(e.target.value === '' ? null : Number(e.target.value))}>
            <option value="">nenhum</option>
            {[0, 1, 2, 3, 4].map(i => <option key={i} value={i}>FS{i + 1}</option>)}
          </select>
        </label>
        <button className="ghost" onClick={onFavorite} title="Guarda este bloco, com os knobs como estão, nos favoritos deste navegador">★ Favoritar</button>
        {onSwap && <button className="ghost" onClick={onSwap}>Trocar modelo</button>}
        <button className="ghost danger" onClick={onRemove}>Remover</button>
      </div>
      <div className="params">
        {block.params.map((v, k) => <Param key={k} k={k} v={v} def={defs?.[k]} onChange={x => onParam(k, x)} ctl={ctl} />)}
        {!block.params.length && <p className="muted">Este bloco não tem parâmetros.</p>}
      </div>
      {block.paired && (
        <div className="cab-part">
          <div className="insp-head">
            <span className="cab-title">Cab: {cabName}</span>
            <div className="spacer" />
            {onSwapCab && <button className="ghost" onClick={onSwapCab}>Trocar cab</button>}
            {onRemoveCab && <button className="ghost" onClick={onRemoveCab}>Remover cab</button>}
          </div>
          <div className="params">
            {block.cabParams.map((v, k) => <Param key={k} k={k} v={v} def={cabDefs?.[k]} onChange={x => onCabParam(k, x)} ctl={cabCtl} />)}
          </div>
        </div>
      )}
    </div>
  )
}

interface CtlHandlers {
  of: (k: number) => ControllerAssignment | undefined
  assign: (k: number, source: number) => void
  range: (k: number, end: 'min' | 'max', v: number) => void
  cc: (k: number, n: number) => void
}

function Param({ k, v, def, onChange, ctl }: { k: number; v: unknown; def?: ParamDef; onChange: (x: number | boolean) => void; ctl?: CtlHandlers }) {
  const [open, setOpen] = useState(false)
  const a = ctl?.of(k)
  const button = ctl && (
    <button className={'ctl-btn' + (a ? ' on' : '')} title={a ? `Controlado por ${CONTROL_SOURCES[a.source]}` : 'Controlador (EXP, footswitch, MIDI)'}
      onClick={e => { e.preventDefault(); setOpen(o => !o) }}>{a ? CONTROL_SOURCES[a.source].replace(' ', '') : '⌁'}</button>
  )
  return (
    <div className="param-wrap">
      <ParamControl k={k} v={v} def={def} onChange={onChange} extra={button} />
      {open && ctl && <ControllerEditor k={k} kind={paramKind(v as never)} def={def} a={a} ctl={ctl} />}
    </div>
  )
}

function ControllerEditor({ k, kind, def, a, ctl }: { k: number; kind: string; def?: ParamDef; a?: ControllerAssignment; ctl: CtlHandlers }) {
  const [lo, setLo] = useState(a ? String(+paramNumber(a.min as never).toFixed(3)) : '')
  const [hi, setHi] = useState(a ? String(+paramNumber(a.max as never).toFixed(3)) : '')
  const [cc, setCc] = useState(a?.cc !== undefined ? String(a.cc) : '')
  useEffect(() => {
    setLo(a ? String(+paramNumber(a.min as never).toFixed(3)) : '')
    setHi(a ? String(+paramNumber(a.max as never).toFixed(3)) : '')
    setCc(a?.cc !== undefined ? String(a.cc) : '')
  }, [a?.min, a?.max, a?.cc])  // eslint-disable-line react-hooks/exhaustive-deps
  const commit = (end: 'min' | 'max', text: string) => {
    const x = Number(text.replace(',', '.'))
    const cur = a ? paramNumber((end === 'min' ? a.min : a.max) as never) : NaN
    if (a && Number.isFinite(x) && x !== +cur.toFixed(3)) ctl.range(k, end, x)
  }
  const onEnter = (e: React.KeyboardEvent<HTMLInputElement>) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }
  const range = def && Number.isFinite(def.min) && Number.isFinite(def.max) ? `${def.min} a ${def.max}` : ''
  return (
    <div className="ctl-editor">
      <label>Fonte
        <select value={a?.source ?? 0} onChange={e => ctl.assign(k, Number(e.target.value))}>
          {CONTROL_SOURCES.map((name, i) => <option key={i} value={i}>{name}</option>)}
        </select>
      </label>
      {a && kind !== 'bool' && <>
        <label>Mín <input value={lo} onChange={e => setLo(e.target.value)} onBlur={() => commit('min', lo)} onKeyDown={onEnter} /></label>
        <label>Máx <input value={hi} onChange={e => setHi(e.target.value)} onBlur={() => commit('max', hi)} onKeyDown={onEnter} /></label>
        {range && <span className="muted small">faixa do knob: {range}</span>}
      </>}
      {a?.source === SRC_MIDI && (
        <label>CC <input className="cc" value={cc} onChange={e => setCc(e.target.value)} onKeyDown={onEnter}
          onBlur={() => { const n = Number(cc); if (Number.isInteger(n) && n >= 0 && n <= 127 && n !== a.cc) ctl.cc(k, n) }} /></label>
      )}
    </div>
  )
}

function ParamControl({ k, v, def, onChange, extra }: { k: number; v: unknown; def?: ParamDef; onChange: (x: number | boolean) => void; extra?: React.ReactNode }) {
  const kind = paramKind(v as never)
  const n = paramNumber(v as never)
  const name = def?.name ?? `Parâmetro ${k + 1}`
  if (kind === 'bool') {
    return (
      <label className="param">
        <span className="pl" title={def?.id}>{name}</span>
        <button className={n ? 'toggle on' : 'toggle'} onClick={() => onChange(!n)}>{n ? 'On' : 'Off'}</button>
        {extra}
      </label>
    )
  }
  const lo = def && Number.isFinite(def.min) ? def.min : kind === 'float' && n >= 0 && n <= 1 ? 0 : undefined
  const hi = def && Number.isFinite(def.max) ? def.max : kind === 'float' && n >= 0 && n <= 1 ? 1 : undefined
  if (lo !== undefined && hi !== undefined && hi > lo) {
    const step = kind === 'int' ? 1 : (hi - lo) / 200
    return (
      <label className="param">
        <span className="pl" title={def?.id}>{name}</span>
        <input type="range" min={lo} max={hi} step={step} value={n}
          onChange={e => onChange(Number(e.target.value))}
          onDoubleClick={() => def?.def !== undefined && onChange(Number(def.def))} />
        <span className="pv">{formatValue(def, n)}</span>
        {extra}
      </label>
    )
  }
  return (
    <label className="param">
      <span className="pl" title={def?.id}>{name}</span>
      <input type="number" step={kind === 'int' ? 1 : 0.01} value={Number(n.toFixed(4))}
        onChange={e => { const x = Number(e.target.value); if (!Number.isNaN(x)) onChange(x) }} />
      <span className="pv muted">{kind}</span>
    </label>
  )
}

function blockStyle(color: string | undefined, kind?: number): React.CSSProperties {
  if (!color) return { '--h': hue(kind) } as React.CSSProperties
  const [r, g, b] = [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16) / 255)
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn
  let h = 0
  if (d) h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4
  return { '--h': Math.round(((h * 60) + 360) % 360) } as React.CSSProperties
}

function CatalogBar({ catalog, onLoad, onClear }: { catalog: Catalog | null; onLoad: (c: Catalog) => void; onClear: () => void }) {
  const input = useRef<HTMLInputElement>(null)
  const [err, setErr] = useState<string | null>(null)
  const pick = async (files: FileList | null) => {
    if (!files?.length) return
    try { onLoad(await catalogFromFiles(files)); setErr(null) } catch (e) { setErr((e as Error).message) }
  }
  return (
    <div className="catalog-bar">
      {catalog ? (
        <>
          <span className="muted small">Catálogo: {Object.keys(catalog.models).length} modelos ({catalog.source})</span>
          <button className="ghost small" onClick={onClear}>Esquecer</button>
        </>
      ) : (
        <>
          <span className="muted small">Sem catálogo de modelos: os blocos aparecem só com número.</span>
          <button className="ghost small" onClick={() => input.current?.click()}>Carregar do HX Edit…</button>
          <span className="muted small">(escolha a pasta HX Edit.app/Contents/Resources)</span>
        </>
      )}
      <input ref={input} type="file" hidden multiple
        {...({ webkitdirectory: '' } as Record<string, string>)}
        onChange={e => pick(e.target.files)} />
      {err && <span className="err small">{err}</span>}
    </div>
  )
}
