import { useLayoutEffect, useRef, useState } from 'react'
import type { Block, Junction } from '../lib/preset'
import { Icon, type IconName } from '../ui/Icon'
import { contextMenu, type MenuItem } from '../ui/overlay'
import { tr } from '../i18n'

export type ChainSel = number | 'split' | 'join' | 'input' | 'output' | null

const GROUP_ICON: Record<string, IconName> = {
  Distortion: 'catDist', Dynamics: 'catDyn', EQ: 'catEq', Modulation: 'catMod', Delay: 'catDelay', Reverb: 'catReverb',
  'Pitch/Synth': 'catPitch', Filter: 'catFilter', Wah: 'catWah', Amp: 'catAmp', Preamp: 'catPreamp', Cab: 'catCab',
  'Volume/Pan': 'catVolume', 'Send/Return': 'catLoop',
}

const TILE = 46, LANE = 92, TOP = 18, IN = 46
/** The HX Stomp runs up to 8 blocks in all; paths A and B each have their own 8 positions. */
export const MAX_BLOCKS = 8

/**
 * The signal chain as a grid, the way Cortex Control and HX Edit draw it: path A on top, and when
 * path B is in use it leaves path A at the split dot and comes back at the join dot. Each row has
 * its own 8 positions, up to 8 blocks in all. Click a block or a dot to edit it; drag a block to move it.
 */
export function Chain({ blocks, split, join, sel, onSelect, onMove, onToggle, onAdd, label, color, group, symbol, menuFor, emptyMenu }: {
  blocks: Block[]; split?: Junction; join?: Junction; sel: ChainSel
  onSelect: (s: ChainSel) => void; onMove: (from: number, to: number) => void
  onToggle: (b: Block) => void; onAdd?: (b: Block) => void
  label: (id?: number) => string; color: (id?: number) => string | undefined; group: (id?: number) => string | undefined
  symbol: (id?: number) => string | undefined
  menuFor?: (b: Block) => MenuItem[]
  /** Right-click on an empty slot: add a block, paste a copied one. */
  emptyMenu?: (b: Block) => MenuItem[]
}) {
  const box = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(900)
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(() => setW(el.clientWidth))
    ro.observe(el)
    setW(el.clientWidth)
    return () => ro.disconnect()
  }, [])
  const [drag, setDrag] = useState<number | null>(null)

  const col = Math.max(64, Math.min(120, (w - 2 * IN) / 8))
  const x0 = Math.max(0, (w - (2 * IN + 8 * col)) / 2)
  const inX = x0 + IN / 2, outX = x0 + IN + 8 * col + IN / 2
  const cx = (pos: number) => x0 + IN + pos * col + col / 2
  const bx = (boundary: number) => x0 + IN + boundary * col           // the gap before position `boundary` (8 = before the output)
  const yA = TOP + TILE / 2, yB = yA + LANE

  const usedB = blocks.some(b => b.path === 1 && !b.empty)
  const showB = usedB || drag !== null
  const bPos = blocks.filter(b => b.path === 1 && !b.empty).map(b => b.slot)
  // where B leaves and returns, as boundaries; widened to cover its blocks if the unit hasn't placed them yet
  let sB = split && split.attach > 0 ? split.attach - 1 : 0
  let jB = join && join.attach > 0 ? join.attach - 1 : 8
  if (bPos.length) { sB = Math.min(sB, ...bPos); jB = Math.max(jB, Math.max(...bPos) + 1) }
  if (!usedB) { sB = 0; jB = 8 }
  const r = 12
  const height = TOP + TILE + 30 + (showB ? LANE : 24)

  const tile = (b: Block) => {
    const y = (b.path === 0 ? yA : yB) - TILE / 2
    const left = cx(b.slot) - TILE / 2
    const full = blocks.filter(x => !x.empty).length >= MAX_BLOCKS
    if (b.empty) {
      const canDrop = drag !== null
      if (b.path === 1 && !showB) return null
      return (
        <div key={b.index} className={'cell' + (canDrop ? ' drop' : '') + (onAdd && !full && drag === null ? ' addable' : '')}
          style={{ left, top: y, width: TILE, height: TILE }}
          onDragOver={e => { if (canDrop) e.preventDefault() }}
          onDrop={() => { if (drag !== null && canDrop) onMove(drag, b.index); setDrag(null) }}
          onClick={() => onAdd && !full && onAdd(b)}
          onContextMenu={emptyMenu ? e => contextMenu(e, emptyMenu(b), `e${b.index}`) : undefined}
          title={full ? tr(`Já são ${MAX_BLOCKS} blocos, o máximo da HX Stomp`, `Already ${MAX_BLOCKS} blocks, the HX Stomp maximum`) : onAdd ? tr(`Adicionar bloco em ${b.path ? 'B' : 'A'}${b.slot + 1}`, `Add block at ${b.path ? 'B' : 'A'}${b.slot + 1}`) : ''}>
          {onAdd && !full && <Icon name="plus" />}
        </div>
      )
    }
    const c = color(b.modelId) ?? '#8a8a92'
    const g = group(b.modelId)
    const sy = symbol(b.modelId), nm = label(b.modelId)
    const icon: IconName = b.looper ? 'catLooper' : sy?.startsWith('HD2_ImpulseResponse') ? 'catIr' : sy === 'HD2_DistXenomorphFuzzMono' && /NAM/.test(nm) ? 'catNam'
      : sy === 'HD2_ClickMetronomeMono' ? 'catClick' : (g && GROUP_ICON[g]) || 'catBlock'
    return (
      <div key={b.index} className={'block' + (sel === b.index ? ' sel' : '') + (!b.enabled ? ' off' : '') + (drag === b.index ? ' lifted' : '')}
        style={{ left: cx(b.slot) - col / 2, top: y, width: col, '--c': c } as React.CSSProperties}
        draggable
        onDragStart={e => { setDrag(b.index); e.dataTransfer.effectAllowed = 'move' }}
        onDragEnd={() => setDrag(null)}
        onClick={() => onSelect(b.index)}
        onDoubleClick={() => onToggle(b)}
        onContextMenu={menuFor ? e => { onSelect(b.index); contextMenu(e, menuFor(b), `b${b.index}`) } : undefined}
        title={`${label(b.modelId)}${g ? ` (${g})` : ''}. ${tr('Duplo clique liga e desliga.', 'Double-click to turn on or off.')}`}>
        <div className="block-sq" style={{ width: TILE, height: TILE }}><Icon name={icon} size={22} /></div>
        <div className="block-name">{label(b.modelId)}</div>
      </div>
    )
  }

  const dot = (which: 'split' | 'join', x: number) => (
    <button className={'junction' + (sel === which ? ' sel' : '')} style={{ left: x, top: yA }}
      title={which === 'split' ? tr('Split: onde o caminho B sai. Clique para configurar.', 'Split: where Path B leaves. Click to configure.') : tr('Join: onde o caminho B volta. Clique para configurar.', 'Join: where Path B comes back. Click to configure.')}
      onClick={() => onSelect(which)} />
  )

  return (
    <div ref={box} className={'chain' + (drag !== null ? ' dragging' : '')} style={{ height }}
      onClick={e => { if (e.target === e.currentTarget) onSelect(null) }}>
      <svg className="wires" width={w} height={height} aria-hidden="true">
        <path d={`M${inX} ${yA}H${outX}`} />
        {showB && (
          <path className={usedB ? '' : 'ghost'}
            d={`M${bx(sB)} ${yA}V${yB - r}Q${bx(sB)} ${yB} ${bx(sB) + r} ${yB}H${bx(jB) - r}Q${bx(jB)} ${yB} ${bx(jB)} ${yB - r}V${yA}`} />
        )}
      </svg>
      <button className={'io-node' + (sel === 'input' ? ' sel' : '')} style={{ left: inX, top: yA }} onClick={() => onSelect('input')} title={tr('Entrada: gate de entrada. Clique para configurar.', 'Input: input gate. Click to configure.')}>IN</button>
      <button className={'io-node' + (sel === 'output' ? ' sel' : '')} style={{ left: outX, top: yA }} onClick={() => onSelect('output')} title={tr('Saída: nível e pan. Clique para configurar.', 'Output: level and pan. Click to configure.')}>OUT</button>
      {blocks.map(tile)}
      {usedB && dot('split', bx(sB))}
      {usedB && dot('join', bx(jB))}
      {!usedB && drag === null && <p className="chain-hint" style={{ left: cx(0) - TILE / 2, top: yA + TILE / 2 + 34 }}>{tr('Arraste um bloco para baixo para abrir o caminho B.', 'Drag a block down to open Path B.')}</p>}
    </div>
  )
}
