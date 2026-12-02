import { useRef, useState } from 'react'
import type { HxDevice } from '../lib/device'
import { plan, reportText, runBattery, type TestResult } from '../lib/hwtest'

const ICON: Record<TestResult['status'], string> = { pending: '·', running: '…', pass: '✓', fail: '✗', skip: '-' }

/** Runs the test battery on the connected unit and shows each result as it comes. */
export function HardwareTests({ dev, onClose, onDone }: { dev: HxDevice; onClose: () => void; onDone: () => void }) {
  const [writes, setWrites] = useState(false)
  const [results, setResults] = useState<TestResult[]>(() => plan(false))
  const [running, setRunning] = useState(false)
  const [copied, setCopied] = useState(false)
  const stopRef = useRef(false)

  const start = async () => {
    stopRef.current = false
    setRunning(true); setCopied(false)
    setResults(plan(writes))
    try {
      await runBattery(dev, writes, r => setResults(list => list.map(x => (x.id === r.id ? r : x))), () => stopRef.current)
    } catch (e) {
      setResults(list => [...list, { id: 'erro', title: 'A bateria parou', group: 'leitura', status: 'fail', detail: (e as Error).message }])
    } finally {
      setRunning(false)
      onDone()
    }
  }

  const n = (s: TestResult['status']) => results.filter(r => r.status === s).length
  const finished = !running && results.some(r => r.status !== 'pending')

  return (
    <div className="modal-bg" onClick={running ? undefined : onClose}>
      <div className="modal hwtests" onClick={e => e.stopPropagation()}>
        <div className="globals-head">
          <h3>Testes na pedaleira</h3>
          <button className="ghost small" disabled={running} onClick={onClose}>Fechar</button>
        </div>
        <p className="muted small">
          As leituras não mudam nada. Os testes de gravação usam só as áreas de teste: o preset 16 (no edit buffer, descartado no fim),
          o preset 126 (gravado com os próprios bytes e conferido) e o primeiro slot de IR vazio a partir do 101. Eles só rodam se essas áreas estiverem vazias
          e se o preset carregado não tiver edição por salvar. No fim, a pedaleira volta para o preset em que estava.
        </p>
        <div className="hwtests-bar">
          <label className="small"><input type="checkbox" checked={writes} disabled={running}
            onChange={e => { setWrites(e.target.checked); setResults(plan(e.target.checked)) }} /> incluir testes de gravação</label>
          <div className="spacer" />
          {running
            ? <button className="ghost" onClick={() => { stopRef.current = true }}>Parar depois deste</button>
            : <button className="primary slim" onClick={start}>Rodar</button>}
        </div>
        <ul className="hwtests-list">
          {results.map(r => (
            <li key={r.id} className={'hw-' + r.status}>
              <span className="hw-icon">{ICON[r.status]}</span>
              <span className="hw-title">{r.title}{r.group === 'gravação' && <span className="muted small"> · gravação</span>}</span>
              <span className="muted small hw-ms">{r.ms !== undefined ? `${r.ms} ms` : ''}</span>
              {r.detail && <span className={'small hw-detail' + (r.status === 'fail' ? ' err' : ' muted')}>{r.detail}</span>}
            </li>
          ))}
        </ul>
        {finished && (
          <div className="hwtests-bar">
            <b>{n('pass')} ok</b>
            <span className={n('fail') ? 'err' : 'muted'}>{n('fail')} falhas</span>
            <span className="muted">{n('skip')} pulados</span>
            <div className="spacer" />
            <button className="ghost small" onClick={() => { navigator.clipboard.writeText(reportText(results, dev.label)); setCopied(true) }}>
              {copied ? 'Copiado' : 'Copiar relatório'}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
