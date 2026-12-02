import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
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
  clearSlot, decodePreset, readJunctions, setJunctionAttach, setJunctionParam, type Junction, encodePreset, paramKind, paramNumber, putEntry, readBlocks, readControllers, setEnabled, setParam, typedParam,
  CONTROL_SOURCES, SRC_MIDI, type ControllerAssignment,
  type Block, type Preset,
} from './lib/preset'
import { Mirror } from './components/Mirror'
import { Remote } from './components/Remote'
import { ModelPicker } from './components/ModelPicker'
import { F32, get, num, type MP } from './lib/msgpack'
import { useLabels } from './useLabels'
import { Icon } from './ui/Icon'
import { ask, contextMenu, MenuButton, OverlayHost, toast, type MenuItem } from './ui/overlay'
import { Library } from './components/Library'
import { Chain } from './components/Chain'
import { CaptureMeter, MeterStrip } from './components/Meters'
import { HXTRA_PROBE_ID, NAM_KNOB, parseCapture, realName, withHxtra, type Capture } from './lib/hxtra'
import { namInputDb } from './lib/catalog'
import { convertNam } from './lib/nam'
import { samplesMd5 } from './lib/md5'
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
      <header className="topbar">
        <div className="brand"><Logo /> StompDesk</div>
        <div className="top-right">
          {dev ? (
            <>
              <MeterStrip />
              <span className="device" title={[dev.features.mirror && 'espelho da tela', dev.features.input && 'controles remotos'].filter(Boolean).join(', ') || undefined}>
                <span className="device-dot" />{dev.label}
                {(dev.features.mirror || dev.features.input) && <span className="device-tag">HXtra</span>}
              </span>
              <button className="btn ghost small" onClick={disconnect}>Desconectar</button>
            </>
          ) : null}
        </div>
      </header>
      {error && <div className="notice err"><Icon name="alert" /><span>{error}</span></div>}
      {dev ? <Editor dev={dev} /> : <Welcome connecting={connecting} onConnect={connect} />}
      <OverlayHost />
    </div>
  )
}

function Logo() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
      <rect x="1" y="1" width="16" height="16" rx="4" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <circle cx="6" cy="11.5" r="2" fill="currentColor" /><circle cx="12" cy="11.5" r="2" fill="currentColor" />
      <path d="M4.5 5.5h9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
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
      <div className="welcome-card">
        <h1>Conecte sua HX Stomp</h1>
        <p className="muted">Pelo cabo USB, no mesmo canal que o HX Edit usa. Com o firmware HXtra, a tela e os controles da pedaleira também aparecem aqui.</p>
        <div className="cta">
          {paired && (
            <button className="btn primary large" disabled={connecting} onClick={() => onConnect(false, paired)}>
              <Icon name="cable" />{connecting ? 'Conectando…' : `Conectar ${paired.productName || 'HX Stomp'}`}
            </button>
          )}
          <button className={'btn large' + (paired ? '' : ' primary')} disabled={!usb || connecting} onClick={() => onConnect(false)}>
            {connecting && !paired ? 'Conectando…' : paired ? 'Outra pedaleira…' : 'Conectar via USB'}
          </button>
          <button className="btn ghost large" disabled={connecting} onClick={() => onConnect(true)}>Modo demo</button>
        </div>
        {!usb && <p className="err">Este navegador não tem WebUSB. Use Chrome ou Edge no computador.</p>}
        <ul className="checklist">
          <li><Icon name="check" />Feche o HX Edit antes: só um programa por vez fala com a pedaleira.</li>
          <li><Icon name="check" />As edições ficam no que está tocando. A memória só muda quando você salva.</li>
          <li><Icon name="check" />No Linux, o Chrome pode precisar de uma regra udev para o USB (vendor 0e41).</li>
        </ul>
      </div>
    </main>
  )
}

function Editor({ dev }: { dev: HxDevice }) {
  const [cur, setCur] = useState<Current | null>(null)
  const [list, setList] = useState<PresetName[]>([])
  const [preset, setPreset] = useState<Preset | null>(null)
  const [sel, setSel] = useState<number | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const setErr = useCallback((m: string | null) => { if (m) toast(m, 'err') }, [])
  const [leds, setLeds] = useState<Led[]>([])
  const quietUntil = useRef(0)
  const pushTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const userLabels = useLabels()
  const [rawCatalog, setCatalog] = useState<Catalog | null>(loadSavedCatalog)
  useEffect(() => {
    if (!rawCatalog) fetchLocalCatalog().then(c => { if (c) { setCatalog(c); saveCatalog(c) } })
  }, [rawCatalog])
  // HXtra answers its own Global Settings (204 on); a stock unit refuses them. The demo plays an HXtra unit.
  const [hxtra, setHxtra] = useState(dev instanceof DemoDevice)
  useEffect(() => {
    if (!(dev instanceof DemoDevice)) dev.getGlobal(HXTRA_PROBE_ID).then(() => setHxtra(true), () => setHxtra(false))
  }, [dev])
  const catalog = useMemo(() => (rawCatalog && hxtra ? withHxtra(rawCatalog) : rawCatalog), [rawCatalog, hxtra])
  const [realNames, setRealNames] = useState(() => localStorage.getItem('stompdesk.realNames') === '1')
  useEffect(() => {
    if (import.meta.env.DEV) (window as unknown as Record<string, unknown>).__hx = { dev, cur, preset }
  }, [dev, cur, preset])
  const labels = {
    label: (id?: number) => {
      if (id === undefined) return '?'
      const own = userLabels.names[id]
      const name = catalog?.models[id]?.name
      return own ?? (realNames && name ? realName(name) : undefined) ?? name ?? `Modelo ${id}`
    },
    rename: userLabels.rename,
  }
  const color = (id?: number) => {
    const m = id === undefined ? undefined : catalog?.models[id]
    return m?.group ? catalog?.categories[m.group]?.color : undefined
  }

  const task = useCallback(async (what: string, fn: () => Promise<void>) => {
    setBusy(what)
    try { await fn() } catch (e) { setErr((e as Error).message) } finally { setBusy(null) }
  }, [setErr])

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
  const saveFavorite = async (b: Block) => {
    const name = await ask.prompt({ title: 'Salvar nos favoritos', body: 'O bloco vai com os knobs como estão agora e fica neste navegador.', value: labels.label(b.modelId), maxLength: 40, confirm: 'Salvar' })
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
  const renameFavorite = async (f: Favorite) => {
    const name = (await ask.prompt({ title: 'Renomear favorito', value: f.name, maxLength: 40, confirm: 'Renomear' }))?.trim()
    if (name) updateFavorites(favorites.map(x => (x.id === f.id ? { ...x, name } : x)))
  }
  const deleteFavorite = async (f: Favorite) => {
    if (await ask.confirm({ title: `Tirar "${f.name}" dos favoritos?`, confirm: 'Tirar', danger: true })) updateFavorites(favorites.filter(x => x.id !== f.id))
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
  const renameP = (i: number, name: string) => {
    if (!name || !cur || name === list[i]?.name) return
    libraryTask('Renomeando…', [], async () => { await renamePreset(dev, cur.setlist, i, name); return `${presetLabel(i)} agora se chama "${name.slice(0, 16)}".` })
  }
  const copyP = (i: number) => {
    if (!cur) return
    task('Copiando…', async () => { setClip(await copyPreset(dev, cur.setlist, i)); setNote(`"${list[i]?.name}" copiado. Cole pelo menu de outro preset.`) })
  }
  const pasteP = async (i: number) => {
    if (!cur || !clip || !guardCurrent([i])) return
    if (!isEmptySlot(i) && !await ask.confirm({ title: `Colar em ${presetLabel(i)}?`, body: <>"{list[i]?.name}" é substituído por "{clip.name}". Antes, o app baixa um backup dele.</>, confirm: 'Colar' })) return
    libraryTask('Colando…', [i], async () => {
      await keepCopies([i])
      await pastePreset(dev, cur.setlist, i, clip)
      return `"${clip.name}" colado em ${presetLabel(i)}, conferido byte a byte.`
    })
  }
  const swapP = async (i: number) => {
    if (!cur || swapFrom === null) return
    const a = swapFrom
    setSwapFrom(null)
    if (a === i || !guardCurrent([a, i])) return
    if (!await ask.confirm({ title: `Trocar ${presetLabel(a)} e ${presetLabel(i)} de lugar?`, body: <>"{list[a]?.name}" vai para {presetLabel(i)} e "{list[i]?.name}" para {presetLabel(a)}. Antes, o app baixa um backup dos dois.</>, confirm: 'Trocar' })) return
    libraryTask('Trocando de lugar…', [a, i], async () => {
      await keepCopies([a, i])
      await swapPresets(dev, cur.setlist, a, i)
      return `${presetLabel(a)} e ${presetLabel(i)} trocados de lugar, conferidos byte a byte.`
    })
  }
  const clearP = async (i: number) => {
    if (!cur || !guardCurrent([i])) return
    if (!await ask.confirm({ title: `Apagar ${presetLabel(i)} "${list[i]?.name}"?`, body: 'O lugar fica vazio. Antes, o app baixa um backup dele.', confirm: 'Apagar', danger: true })) return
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
    if (!await ask.confirm({ title: `Importar "${made.name}" em ${presetLabel(i)}?`, body: isEmptySlot(i) ? 'O lugar está vazio.' : <>Substitui "{target}". Antes, o app baixa um backup dele.</>, confirm: 'Importar' })) return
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
    // only a real block into an empty place: a move from an empty slot or onto a block was seen to
    // leave the unit's live state broken until a power cycle
    const src = blocks.find(b => b.index === from), dst = blocks.find(b => b.index === to)
    if (!src || src.empty || !dst || !dst.empty) return
    await flush.current()
    quietUntil.current = Date.now() + 2500
    await dev.moveBlock(from, to)
    setSel(to)
    await reload()
  })

  // Backup of the whole setlist (read-only) and the IR list.
  const [irs, setIrs] = useState<IrInfo[] | null>(null)
  const setNote = (m: string | null) => { if (m) toast(m) }
  const loadIrs = useCallback(() => { dev.listIRs().then(setIrs).catch(() => setIrs([])) }, [dev])
  useEffect(() => { loadIrs() }, [loadIrs])
  // Which User IRs are NAM captures, and how each was made: read from the samples' header, once per MD5.
  const [captures, setCaptures] = useState<Record<number, Capture | null>>({})
  useEffect(() => {
    if (!irs || !hxtra) return
    let alive = true
    ;(async () => {
      for (const ir of irs) {
        if (!alive) return
        let c = captureCache.get(ir.md5 ?? '')
        if (c === undefined) {
          try { c = parseCapture(await dev.readIR(ir.slot)) } catch { continue }
          if (ir.md5) { captureCache.set(ir.md5, c); saveCaptureCache() }
        }
        const got = c
        if (alive) setCaptures(m => ({ ...m, [ir.slot]: got }))
      }
    })()
    return () => { alive = false }
  }, [irs, hxtra, dev])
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
    let prepared: ReturnType<typeof prepareIR>, info: React.ReactNode
    const isNam = /\.nam$/i.test(f.name)
    try {
      if (isNam) {
        // a .nam capture, converted here as HXtra's setup page does it (same bytes)
        const { samples, info: n } = convertNam(await f.text())
        prepared = { samples, resampled: false, truncated: false }
        info = <>
          Captura NAM A2 Lite{n.gear ? <>: <b>{n.gear}</b></> : null}{n.modeledBy ? `, por ${n.modeledBy}` : ''}.<br />
          {n.inputDbu !== null ? `Calibrada a ${n.inputDbu.toFixed(1)} dBu: o HXtra corrige a entrada em ${n.trimDb! >= 0 ? '+' : ''}${n.trimDb!.toFixed(1)} dB.` : 'Sem calibração de entrada: o HXtra não corrige a entrada.'}<br />
          {n.loudness !== null ? `Loudness ${n.loudness.toFixed(1)} dB, levada a -18 dB.` : 'Sem loudness: toca no volume em que sai.'}
        </>
      } else {
      const w = parseWav(await f.arrayBuffer())
      const cap = parseCapture(w.first)
      if (cap && w.rate !== IR_RATE) throw new Error('é uma captura NAM, e não pode ser convertida de taxa: gere o .wav a 48 kHz')
      prepared = prepareIR(w)
      if (cap && (prepared.truncated || prepared.resampled)) throw new Error('é uma captura NAM, mas não cabe em 2048 amostras a 48 kHz')
      info = cap
        ? `Captura NAM para o HXtra${cap.inputDbu !== undefined ? `, calibrada a ${cap.inputDbu.toFixed(1)} dBu` : ', sem calibração de entrada'}${cap.loudness !== undefined ? `, loudness ${cap.loudness.toFixed(1)} dB` : ''}`
        : `${w.rate / 1000} kHz, ${w.channels === 1 ? 'mono' : `${w.channels} canais (vai o primeiro)`}, ${w.frames} amostras`
      }
    } catch (e) { setErr(`${f.name}: ${(e as Error).message}`); return }
    const used = new Set((irs ?? []).map(i => i.slot))
    const slot = Array.from({ length: 128 }, (_, k) => k).find(k => !used.has(k))
    if (slot === undefined) { setErr('Os 128 slots de IR estão ocupados. Apague um antes.'); return }
    // the unit lists each slot's MD5: the same samples already in a slot need no second copy
    const sum = samplesMd5(prepared.samples)
    const twin = (irs ?? []).find(i => i.md5 === sum)
    if (twin && !await ask.confirm({
      title: `Isso já está no slot ${twin.slot + 1}`,
      body: <>O slot {twin.slot + 1} ("{twin.name}") tem exatamente as mesmas amostras. Enviar outra cópia para o slot {slot + 1} mesmo assim?</>,
      confirm: 'Enviar outra cópia',
    })) return
    const name = f.name.replace(/\.(wav|nam)$/i, '').slice(0, 31)
    const extra = [prepared.resampled && `convertido para ${IR_RATE / 1000} kHz`, prepared.truncated && 'cortado em 2048 amostras (43 ms)'].filter(Boolean).join(', ')
    if (!await ask.confirm({ title: `Enviar "${name}" para o slot ${slot + 1}?`, body: <>{info}{extra ? <><br />{extra}</> : null}</>, confirm: 'Enviar' })) return
    task(`Enviando IR para o slot ${slot + 1}…`, async () => {
      await flush.current()
      await dev.uploadIR(slot, name, prepared.samples)
      setNote(`IR "${name}" gravado no slot ${slot + 1}${extra ? ` (${extra})` : ''}.`)
      loadIrs()
    })
  }
  const renameIR = async (ir: IrInfo) => {
    const name = (await ask.prompt({ title: `Renomear o IR ${ir.slot + 1}`, value: ir.name, maxLength: 31, confirm: 'Renomear' }))?.trim()
    if (!name || name === ir.name) return
    task('Renomeando IR…', async () => { await dev.renameIR(ir.slot, name); loadIrs() })
  }
  const deleteIR = async (ir: IrInfo) => {
    if (!await ask.confirm({ title: `Apagar o IR ${ir.slot + 1} "${ir.name}"?`, body: 'Presets que usam esse slot ficam sem IR. Não dá para desfazer pelo app.', confirm: 'Apagar', danger: true })) return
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

  const reloadAll = () => task('Recarregando…', async () => { await reload(); if (cur) setList(await dev.presetList(cur.setlist)); loadIrs() })
  const [tab, setTab] = useState<'block' | 'snapshots' | 'footswitches'>('block')
  const [junctionSel, setJunctionSel] = useState<'split' | 'join' | null>(null)
  useEffect(() => { if (sel !== null) { setTab('block'); setJunctionSel(null) } }, [sel])
  useEffect(() => { setJunctionSel(null) }, [cur?.preset])
  const junctions = preset ? readJunctions(preset) : {}
  const catalogInput = useRef<HTMLInputElement>(null)
  const loadCatalog = async (files: FileList | null) => {
    if (!files?.length) return
    try { const c = await catalogFromFiles(files); setCatalog(c); saveCatalog(c); setNote(`Catálogo carregado: ${Object.keys(c.models).length} modelos.`) } catch (e) { setErr((e as Error).message) }
  }

  const barMenu = (): MenuItem[] => [
    { label: 'Recarregar da pedaleira', icon: 'refresh', onSelect: reloadAll },
    { label: 'Exportar .hlx', icon: 'download', hint: cur?.modified ? 'com a edição' : undefined, onSelect: () => exportHlx('loaded'), disabled: !catalog },
    { sep: true },
    { header: 'Setlist' },
    { label: 'Fazer backup', icon: 'archive', onSelect: backup, disabled: !list.length },
    { label: 'Restaurar backup…', icon: 'restore', onSelect: () => restoreInput.current?.click() },
    { sep: true },
    { header: 'Pedaleira' },
    { label: 'Global Settings', icon: 'sliders', onSelect: () => setGlobalsOpen(true) },
    ...(hxtra ? [{
      label: realNames ? 'Voltar aos nomes da Line 6' : 'Nomes reais dos modelos', icon: 'pencil' as const, hint: 'HXtra',
      onSelect: () => { localStorage.setItem('stompdesk.realNames', realNames ? '0' : '1'); setRealNames(!realNames) },
    }] : []),
    ...(demo ? [] : [{ label: 'Testes na pedaleira', icon: 'tool' as const, onSelect: () => setTestsOpen(true), disabled: !!cur?.modified, hint: cur?.modified ? 'salve antes' : undefined }]),
    { sep: true },
    rawCatalog
      ? { label: 'Esquecer o catálogo do HX Edit', icon: 'folder', hint: `${Object.keys(rawCatalog.models).length} modelos`, onSelect: () => { clearCatalog(); setCatalog(null) } }
      : { label: 'Carregar catálogo do HX Edit…', icon: 'folder', onSelect: () => catalogInput.current?.click() },
  ]

  const blockMenu = (b: Block): MenuItem[] => [
    { label: b.enabled ? 'Desligar' : 'Ligar', icon: 'power', hint: 'duplo clique', onSelect: () => toggleBlock(b) },
    { label: 'Trocar modelo…', icon: 'swap', onSelect: () => setPicking({ index: b.index, current: b.modelId, cab: b.paired ? b.cabId : undefined }), disabled: !catalog },
    { label: 'Salvar nos favoritos…', icon: 'star', onSelect: () => saveFavorite(b) },
    { sep: true },
    { label: 'Remover bloco', icon: 'trash', danger: true, onSelect: () => { edit(p => clearSlot(p, b.index)); if (sel === b.index) setSel(null) } },
  ]

  const snaps = six ? [0, 1, 2, 3, 4, 5] : [0, 1, 2]

  return (
    <main className="editor">
      <Library list={list} current={cur?.preset} label={presetLabel} busy={!!busy} clip={clip?.name ?? null} swapFrom={swapFrom}
        canHlx={!!catalog} manage={!demo}
        actions={{
          select, rename: renameP, copy: copyP, paste: pasteP,
          swapStart: i => setSwapFrom(i), swapWith: swapP, swapCancel: () => setSwapFrom(null),
          exportHlx: i => exportHlx('slot', i), importHlx: i => { setHlxTarget(i); hlxInput.current?.click() }, clear: clearP,
        }}
        irs={irs} captures={captures} ir={{ upload: () => irInput.current?.click(), refresh: loadIrs, rename: renameIR, remove: deleteIR }} />

      <section className="workspace">
        <header className="preset-bar">
          <div className="preset-title">
            <span className="slot-badge">{cur ? presetLabel(cur.preset) : '...'}</span>
            <h1>{cur?.name || ' '}</h1>
            {cur?.modified && <span className="dirty" title="O edit buffer tem mudanças que não estão salvas na memória">Editado</span>}
          </div>
          <div className="snap-switch" role="group" aria-label="Snapshots">
            <span className="snap-label">Snapshot</span>
            <div className="segmented">
              {snaps.map(i => (
                <button key={i} className={(litSnap === i ? 'on' : '') + (i === 3 ? ' gap' : '')} onClick={() => snapshot(i)}
                  title={`Snapshot ${i + 1}${i > 2 ? ' (HXtra, por MIDI)' : ''}`}>{i + 1}</button>
              ))}
            </div>
            {!demo && !midi && (
              <button className="btn ghost small midi-btn" onClick={connectMidi} title="Snapshots 4 a 6 do HXtra, pelo MIDI CC 69"><Icon name="midi" size={14} />4 a 6</button>
            )}
            {midi && (
              <label className="mini-select" title={`Porta ${midi.port}. Use o canal MIDI da pedaleira (Global Settings, MIDI/Tempo).`}>
                <Icon name="midi" />
                <select value={midi.channel} onChange={e => { midi.setChannel(Number(e.target.value)); setMidi(midi); setSnapIdx(null) }}>
                  {Array.from({ length: 16 }, (_, k) => <option key={k} value={k + 1}>Canal {k + 1}</option>)}
                </select>
              </label>
            )}
            {midiErr && <span className="err small">{midiErr}</span>}
          </div>
          <div className="bar-right">
            {busy && <span className="busy"><span className="spinner" />{busy}</span>}
            <button className="btn primary" disabled={!cur || !!busy} onClick={() => setSaving(true)}><Icon name="save" />Salvar</button>
            <MenuButton owner="preset-bar" title="Mais ações" items={barMenu} />
          </div>
        </header>

        {!catalog && (
          <div className="notice">
            <Icon name="info" />
            <span>Sem o catálogo do HX Edit, os blocos aparecem só com número e não dá para trocar modelo nem usar .hlx.</span>
            <button className="btn small" onClick={() => catalogInput.current?.click()}>Carregar do HX Edit…</button>
          </div>
        )}

        <Chain blocks={blocks} split={junctions.split} join={junctions.join} sel={junctionSel ?? sel}
          onSelect={s => { if (s === 'split' || s === 'join') { setJunctionSel(s); setSel(null); setTab('block') } else { setJunctionSel(null); setSel(s) } }}
          onMove={move} label={labels.label} color={color}
          group={id => (id !== undefined ? catalog?.models[id]?.group : undefined)}
          symbol={id => (id !== undefined ? catalog?.models[id]?.symbol : undefined)}
          onToggle={toggleBlock} menuFor={demo ? undefined : blockMenu}
          onAdd={catalog ? b => setPicking({ index: b.index }) : undefined} />

        <div className="panel">
          <div className="panel-tabs" role="tablist">
            {([['block', junctionSel === 'split' ? 'Split' : junctionSel === 'join' ? 'Join' : selected && !selected.empty ? labels.label(selected.modelId) : 'Bloco'], ['snapshots', 'Snapshots'], ['footswitches', 'Footswitches']] as const).map(([k, t]) => (
              <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{t}</button>
            ))}
          </div>
          <div className="panel-body">
            {tab === 'block' && junctionSel && preset && (
              <JunctionPanel which={junctionSel} preset={preset} blocks={blocks}
                model={id => (id !== undefined ? catalog?.models[id] : undefined)}
                onAttach={(w, a) => edit(p => setJunctionAttach(p, w, a))}
                onParam={(w, k, v) => edit(p => setJunctionParam(p, w, k, v))} />
            )}
            {tab === 'block' && !junctionSel && (selected && !selected.empty ? (
              <Inspector key={`${selected.index}-${selected.modelId}`} block={selected} label={labels.label(selected.modelId)}
                color={color(selected.modelId)} defs={selected.modelId !== undefined ? catalog?.models[selected.modelId]?.params : undefined}
                symbol={selected.modelId !== undefined ? catalog?.models[selected.modelId]?.symbol : undefined}
                group={selected.modelId !== undefined ? catalog?.models[selected.modelId]?.group : undefined}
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
                onRemove={() => { edit(p => clearSlot(p, selected.index)); setSel(null) }}
                top={catalog?.models[selected.modelId!]?.hxtra === 'nam' ? (
                  <NamPanel block={selected} irs={irs ?? []} captures={captures}
                    before={blocks.filter(b => !b.empty && b.enabled && b.index !== selected.index && (b.path === selected.path ? b.slot < selected.slot : b.path === 0 && selected.path === 1 && b.slot < (readJunctions(preset!).split?.attach ?? 1) - 1))
                      .map(b => labels.label(b.modelId))}
                    onModel={slot => editParam(selected.index, NAM_KNOB.model, slot)} />
                ) : undefined} />
            ) : (
              <div className="empty-state">
                <Icon name="cable" size={22} />
                <p>Selecione um bloco na cadeia para ver os parâmetros.</p>
                <p className="muted small">Clique numa posição vazia para adicionar um bloco. Arraste para mudar de lugar; botão direito abre as opções.</p>
              </div>
            ))}
            {tab === 'snapshots' && preset && (
              <Snapshots preset={preset} current={cur?.snapshot ?? 0} busy={!!busy}
                model={id => (id !== undefined ? catalog?.models[id] : undefined)} label={labels.label}
                onRecall={i => snapshot(i)}
                onRename={(i, n) => snapTask('Nome do snapshot…', () => dev.renameSnapshot(i, n))}
                onLed={(i, c) => snapTask('LED do snapshot…', () => dev.setSnapshotLed(i, c))}
                onCopy={() => task('Copiando snapshot…', () => dev.copySnapshot())}
                onPaste={() => snapTask('Colando snapshot…', () => dev.pasteSnapshot())} />
            )}
            {tab === 'footswitches' && (fs.length > 0 ? (
              <Footswitches list={fs} busy={!!busy} blockName={i => labels.label(blocks.find(b => b.index === i)?.modelId)}
                onName={(f, n) => fsTask('Nome do footswitch…', () => dev.setFootswitchName(f, n))}
                onColor={(f, c) => fsTask('Cor do LED…', () => dev.setFootswitchColor(f, c))}
                onMomentary={(f, on) => fsTask('Footswitch…', () => dev.setFootswitchMomentary(f, on))}
                onUnassign={(f, b) => fsTask('Footswitch…', () => dev.unassignBypass(b, f))} />
            ) : <div className="empty-state"><p className="muted">Lendo os footswitches…</p></div>)}
          </div>
        </div>
      </section>

      {(dev.features.mirror || dev.features.input) && (
        <aside className="hxtra">
          <div className="side-title">HXtra</div>
          {dev.features.mirror && <Mirror dev={dev} onLeds={setLeds} />}
          {dev.features.input && <Remote dev={dev} xl={dev.label.includes('XL')} leds={leds} />}
        </aside>
      )}

      <input ref={hlxInput} type="file" accept=".hlx,application/json" hidden onChange={e => { importHlx(e.target.files?.[0]); e.target.value = '' }} />
      <input ref={restoreInput} type="file" accept=".json,application/json" hidden onChange={e => { pickBackup(e.target.files?.[0]); e.target.value = '' }} />
      <input ref={irInput} type="file" accept=".wav,.nam,audio/wav,audio/x-wav" hidden onChange={e => { uploadIR(e.target.files?.[0]); e.target.value = '' }} />
      <input ref={catalogInput} type="file" hidden multiple {...({ webkitdirectory: '' } as Record<string, string>)} onChange={e => { loadCatalog(e.target.files); e.target.value = '' }} />

      {globalsOpen && <GlobalSettings dev={dev} hxtra={hxtra} onClose={() => setGlobalsOpen(false)} />}
      {testsOpen && <HardwareTests dev={dev} onClose={() => setTestsOpen(false)} onDone={reloadAll} />}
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
      {saving && cur && <SaveDialog current={cur} onCancel={() => setSaving(false)} onSave={save} slot={presetLabel(cur.preset)} />}
    </main>
  )
}

function SaveDialog({ current, slot, onSave, onCancel }: {
  current: Current; slot: string; onSave: (name: string) => void; onCancel: () => void
}) {
  const [name, setName] = useState(current.name)
  return (
    <div className="scrim" onMouseDown={onCancel}>
      <form className="dialog" onMouseDown={e => e.stopPropagation()} onSubmit={e => { e.preventDefault(); if (name.trim()) onSave(name.trim()) }}
        onKeyDown={e => { if (e.key === 'Escape') onCancel() }}>
        <h3>Salvar em {slot}</h3>
        <div className="dialog-body">Grava o que está tocando agora na memória da pedaleira, por cima do preset {slot}. Não dá para desfazer pelo app.</div>
        <label className="field">
          <span>Nome</span>
          <input className="text-input" autoFocus maxLength={16} value={name} onFocus={e => e.target.select()} onChange={e => setName(e.target.value)} />
        </label>
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={onCancel}>Cancelar</button>
          <button type="submit" className="btn primary" disabled={!name.trim()}>Salvar</button>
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

function Inspector({ block, label, color, defs, symbol, group, onRename, onParam, onToggle, onRemove, onSwap, cabName, cabDefs, onCabParam, onSwapCab, onRemoveCab, footswitch, onFootswitch, ctl, cabCtl, onFavorite, top }: {
  block: Block; label: string; color?: string; defs?: ParamDef[]; symbol?: string; group?: string; onRename: (n: string) => void
  onParam: (k: number, v: number | boolean) => void; onToggle: () => void; onRemove: () => void; onSwap?: () => void
  cabName?: string; cabDefs?: ParamDef[]; onCabParam: (k: number, v: number | boolean) => void
  onSwapCab?: () => void; onRemoveCab?: () => void
  footswitch?: number; onFootswitch: (fs: number | null) => void
  ctl: CtlHandlers; cabCtl: CtlHandlers; onFavorite: () => void
  top?: React.ReactNode
}) {
  const [name, setName] = useState(label)
  const menu = (): MenuItem[] => [
    ...(onSwap ? [{ label: 'Trocar modelo…', icon: 'swap' as const, onSelect: onSwap }] : []),
    { label: 'Salvar nos favoritos…', icon: 'star', onSelect: onFavorite },
    ...(onSwapCab ? [{ sep: true } as const, { label: 'Trocar cab…', icon: 'swap' as const, onSelect: onSwapCab }] : []),
    ...(onRemoveCab ? [{ label: 'Tirar o cab', icon: 'x' as const, onSelect: onRemoveCab }] : []),
    { sep: true },
    { label: 'Remover bloco', icon: 'trash', danger: true, onSelect: onRemove },
  ]
  const where = `${block.path === 0 ? 'A' : 'B'}${block.slot + 1}`
  return (
    <div className="inspector" style={blockStyle(color, block.kind)}>
      <div className="insp-head">
        <span className="cat-dot" />
        <input className="rename" value={name} onChange={e => setName(e.target.value)}
          onBlur={() => { if (name !== label) onRename(name) }}
          onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
          title="Clique para dar outro nome a este modelo (fica neste navegador)" />
        <span className="insp-meta" title={`${symbol ?? ''} (modelo ${block.modelId}, tipo ${block.kind})`}>{group ?? 'Bloco'} · {where}</span>
        <div className="spacer" />
        <label className="mini-select" title="Footswitch que liga e desliga este bloco">
          <span>FS</span>
          <select value={footswitch ?? ''} onChange={e => onFootswitch(e.target.value === '' ? null : Number(e.target.value))}>
            <option value="">Nenhum</option>
            {[0, 1, 2, 3, 4].map(i => <option key={i} value={i}>FS{i + 1}</option>)}
          </select>
        </label>
        <button className={'power' + (block.enabled ? ' on' : '')} onClick={onToggle} title={block.enabled ? 'Desligar' : 'Ligar'}>
          <Icon name="power" />{block.enabled ? 'Ligado' : 'Desligado'}
        </button>
        <MenuButton owner="inspector" title="Opções do bloco" items={menu} />
      </div>
      {top}
      <div className="params">
        {block.params.map((v, k) => <Param key={k} k={k} v={v} def={defs?.[k]} onChange={x => onParam(k, x)} ctl={ctl} />)}
        {!block.params.length && <p className="muted">Este bloco não tem parâmetros.</p>}
      </div>
      {block.paired && (
        <div className="cab-part">
          <div className="sub-head">Cab <b>{cabName}</b></div>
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
    <button className={'ctl-btn' + (a ? ' on' : '') + (open ? ' open' : '')} title={a ? `Controlado por ${CONTROL_SOURCES[a.source]}` : 'Pôr sob um controlador (EXP, footswitch, MIDI, snapshots)'}
      onClick={e => { e.preventDefault(); setOpen(o => !o) }}>{a ? CONTROL_SOURCES[a.source].replace(' ', '') : <Icon name="link" size={13} />}</button>
  )
  return (
    <div className={'param-wrap' + (open ? ' open' : '')}>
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
      <label>Controlador
        <select value={a?.source ?? 0} onChange={e => ctl.assign(k, Number(e.target.value))}>
          {CONTROL_SOURCES.map((name, i) => <option key={i} value={i}>{name}</option>)}
        </select>
      </label>
      {a && kind !== 'bool' && <>
        <label>Mín <input value={lo} onChange={e => setLo(e.target.value)} onBlur={() => commit('min', lo)} onKeyDown={onEnter} /></label>
        <label>Máx <input value={hi} onChange={e => setHi(e.target.value)} onBlur={() => commit('max', hi)} onKeyDown={onEnter} /></label>
        {range && <span className="muted small">faixa {range}</span>}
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
  const pl = 'pl' + (def?.hxtra ? ' hx' : '')
  const tip = def?.hxtra ? `${def.id} (HXtra)` : def?.id
  if (def?.options && kind !== 'bool') {
    const base = Number.isFinite(def.min) ? def.min : 0
    return (
      <div className="param">
        <div className="param-head"><span className={pl} title={tip}>{name}</span>{extra}</div>
        <select className="param-select" value={Math.round(n)} onChange={e => onChange(Number(e.target.value))}>
          {def.options.map((o, i) => <option key={i} value={base + i}>{o}</option>)}
          {(n < base || n >= base + def.options.length) && <option value={Math.round(n)}>{n}</option>}
        </select>
      </div>
    )
  }
  if (kind === 'bool') {
    return (
      <div className="param">
        <div className="param-head"><span className={pl} title={tip}>{name}</span>{extra}</div>
        <button className={'switch' + (n ? ' on' : '')} role="switch" aria-checked={!!n} onClick={() => onChange(!n)}>
          <span className="switch-knob" /><span>{n ? 'On' : 'Off'}</span>
        </button>
      </div>
    )
  }
  const lo = def && Number.isFinite(def.min) ? def.min : kind === 'float' && n >= 0 && n <= 1 ? 0 : undefined
  const hi = def && Number.isFinite(def.max) ? def.max : kind === 'float' && n >= 0 && n <= 1 ? 1 : undefined
  if (lo !== undefined && hi !== undefined && hi > lo) {
    const step = kind === 'int' ? 1 : (hi - lo) / 200
    const pct = Math.max(0, Math.min(100, ((n - lo) / (hi - lo)) * 100))
    return (
      <div className="param">
        <div className="param-head">
          <span className={pl} title={tip}>{name}</span>
          <span className="pv">{formatValue(def, n)}</span>
          {extra}
        </div>
        <input type="range" min={lo} max={hi} step={step} value={n} style={{ '--pct': `${pct}%` } as React.CSSProperties}
          title={def?.def !== undefined ? 'Duplo clique volta ao padrão' : undefined}
          onChange={e => onChange(Number(e.target.value))}
          onDoubleClick={() => def?.def !== undefined && onChange(Number(def.def))} />
      </div>
    )
  }
  return (
    <div className="param">
      <div className="param-head"><span className="pl" title={def?.id}>{name}</span><span className="pv muted">{kind}</span>{extra}</div>
      <input className="text-input num" type="number" step={kind === 'int' ? 1 : 0.01} value={Number(n.toFixed(4))}
        onChange={e => { const x = Number(e.target.value); if (!Number.isNaN(x)) onChange(x) }} />
    </div>
  )
}

// NAM capture headers by IR MD5, kept across visits (a slot's MD5 changes with its samples)
const CAPTURES_KEY = 'stompdesk.captures.v1'
const captureCache = new Map<string, Capture | null>(Object.entries((() => { try { return JSON.parse(localStorage.getItem(CAPTURES_KEY) || '{}') } catch { return {} } })()))
function saveCaptureCache() { try { localStorage.setItem(CAPTURES_KEY, JSON.stringify(Object.fromEntries(captureCache))) } catch { /* full: keep it in memory */ } }

/** NAM A2 Lite (HXtra): which capture it plays, how that capture was made, and the level that reaches it. */
function NamPanel({ block, irs, captures, before, onModel }: {
  block: Block; irs: IrInfo[]; captures: Record<number, Capture | null>; before: string[]; onModel: (slot: number) => void
}) {
  const slot = Math.round(paramNumber(block.params[NAM_KNOB.model] as never))       // 1..128, a User IR slot
  const ir = irs.find(i => i.slot === slot - 1)
  const cap = ir ? captures[ir.slot] : undefined
  const inputDb = namInputDb(paramNumber(block.params[NAM_KNOB.input] as never))
  const known = irs.filter(i => captures[i.slot])
  return (
    <div className="nam-panel">
      <div className="nam-head">
        <Icon name="catNam" />
        <label className="nam-model">
          <span>Captura</span>
          <select value={slot} onChange={e => onModel(Number(e.target.value))}>
            {!ir && <option value={slot}>{slot >= 1 && slot <= 128 ? `${slot}: vazio` : `${slot}: fora dos slots`}</option>}
            {known.map(i => <option key={i.slot} value={i.slot + 1}>{i.slot + 1}: {i.name}</option>)}
            {ir && !captures[ir.slot] && <option value={slot}>{slot}: {ir.name}{cap === null ? ' (não é captura)' : ''}</option>}
            {irs.filter(i => captures[i.slot] === null && i.slot !== slot - 1).length > 0 && (
              <optgroup label="IRs comuns">
                {irs.filter(i => captures[i.slot] === null && i.slot !== slot - 1).map(i => <option key={i.slot} value={i.slot + 1}>{i.slot + 1}: {i.name}</option>)}
              </optgroup>
            )}
          </select>
        </label>
        <span className="muted small nam-facts">
          {cap === undefined ? (ir ? 'lendo o slot…' : '')
            : cap === null ? 'Esse slot tem um IR comum, não uma captura: o bloco fica sem som.'
            : <>{cap.inputDbu !== undefined ? <>Calibrada a <b>{cap.inputDbu.toFixed(1)} dBu</b> (a HX Stomp chega a {11.5} dBu)</> : 'Sem calibração de entrada'}
              {cap.loudness !== undefined ? <>, loudness {cap.loudness.toFixed(1)} dB, levada a -18 dB</> : ''}</>}
        </span>
      </div>
      {cap !== null && <CaptureMeter capture={cap ?? undefined} inputDb={inputDb} before={before} />}
    </div>
  )
}

function blockStyle(color: string | undefined, kind?: number): React.CSSProperties {
  if (!color) return { '--h': hue(kind) } as React.CSSProperties
  const [r, g, b] = [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16) / 255)
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn
  let h = 0
  if (d) h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4
  return { '--h': Math.round(((h * 60) + 360) % 360), '--c': color } as React.CSSProperties
}

/**
 * The split or the join: where path B leaves or comes back (written through the edit buffer, as
 * checked on a unit) and the junction's own knobs.
 */
function JunctionPanel({ which, preset, blocks, model, onAttach, onParam }: {
  which: 'split' | 'join'; preset: Preset; blocks: Block[]; model: (id?: number) => ModelDef | undefined
  onAttach: (w: 'split' | 'join', attach: number) => void; onParam: (w: 'split' | 'join', k: number, v: number | boolean) => void
}) {
  const j = readJunctions(preset)
  const me = j[which] as Junction | undefined
  if (!me) return <div className="empty-state"><p className="muted">Este preset não tem {which}.</p></div>
  const m = model(me.model)
  const bPos = blocks.filter(b => b.path === 1 && !b.empty).map(b => b.slot)
  const first = bPos.length ? Math.min(...bPos) : 8, last = bPos.length ? Math.max(...bPos) : -1
  const s = (j.split?.attach ?? 1) - 1, e = (j.join?.attach ?? 9) - 1
  // a boundary b (0..8) is "before position b+1"; B's blocks must stay between split and join
  const options = which === 'split'
    ? Array.from({ length: 8 }, (_, b) => b).filter(b => b <= first && b < e)
    : Array.from({ length: 9 }, (_, b) => b).filter(b => b > last && b > s)
  const name = (b: number) => (b === 8 ? 'a saída' : `a posição ${b + 1}`)
  return (
    <div className="inspector junction-panel">
      <div className="insp-head">
        <span className={'junction static' + (which === 'split' ? '' : ' join')} />
        <span className="rename static">{which === 'split' ? 'Split' : 'Join'}</span>
        <span className="insp-meta">{m?.name ?? m?.symbol ?? ''}</span>
        <div className="spacer" />
        <label className="mini-select" title={which === 'split' ? 'Onde o caminho B sai do A' : 'Onde o caminho B volta para o A'}>
          <span>{which === 'split' ? 'Sai antes de' : 'Volta antes de'}</span>
          <select value={(which === 'split' ? s : e)} onChange={ev => onAttach(which, Number(ev.target.value) + 1)}>
            {options.map(b => <option key={b} value={b}>{name(b)}</option>)}
          </select>
        </label>
      </div>
      <div className="params">
        {me.values.map((v, k) => <Param key={k} k={k} v={v} def={m?.params[k]} onChange={x => onParam(which, k, x)} />)}
        {!me.values.length && <p className="muted">Sem parâmetros.</p>}
      </div>
      <p className="muted small junction-note">O caminho B tem {bPos.length} bloco{bPos.length === 1 ? '' : 's'}, entre {name(s)} e {name(e)}.</p>
    </div>
  )
}

