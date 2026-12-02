import { useRef, useState } from 'react'
import type { HxDevice } from '../lib/device'
import { plan, reportText, runBattery, type TestResult } from '../lib/hwtest'
import { tr } from '../i18n'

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
      setResults(list => [...list, { id: 'erro', title: tr('A bateria parou', 'The test run stopped'), group: 'leitura', status: 'fail', detail: (e as Error).message }])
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
          <h3>{tr('Testes na pedaleira', 'Hardware tests')}</h3>
          <button className="ghost small" disabled={running} onClick={onClose}>{tr('Fechar', 'Close')}</button>
        </div>
        <p className="muted small">
          {tr('As leituras não mudam nada. Os testes de gravação usam só as áreas de teste: o preset 16 (no edit buffer, descartado no fim), '
            + 'o preset 126 (gravado com os próprios bytes e conferido) e o primeiro slot de IR vazio a partir do 101. Eles só rodam se essas áreas estiverem vazias '
            + 'e se o preset carregado não tiver edição por salvar. No fim, a pedaleira volta para o preset em que estava.',
          'Reads change nothing. The write tests only use the test areas: preset 16 (in the edit buffer, discarded at the end), '
            + 'preset 126 (written with its own bytes and verified) and the first empty IR slot from 101 on. They only run if those areas are empty '
            + 'and the loaded preset has no unsaved edits. At the end, the unit goes back to the preset it was on.')}
        </p>
        <div className="hwtests-bar">
          <label className="small"><input type="checkbox" checked={writes} disabled={running}
            onChange={e => { setWrites(e.target.checked); setResults(plan(e.target.checked)) }} /> {tr('incluir testes de gravação', 'include write tests')}</label>
          <div className="spacer" />
          {running
            ? <button className="ghost" onClick={() => { stopRef.current = true }}>{tr('Parar depois deste', 'Stop after this one')}</button>
            : <button className="primary slim" onClick={start}>{tr('Rodar', 'Run')}</button>}
        </div>
        <ul className="hwtests-list">
          {results.map(r => (
            <li key={r.id} className={'hw-' + r.status}>
              <span className="hw-icon">{ICON[r.status]}</span>
              <span className="hw-title">{r.title}{r.group === 'gravação' && <span className="muted small"> · {tr('gravação', 'write')}</span>}</span>
              <span className="muted small hw-ms">{r.ms !== undefined ? `${r.ms} ms` : ''}</span>
              {r.detail && <span className={'small hw-detail' + (r.status === 'fail' ? ' err' : ' muted')}>{r.detail}</span>}
            </li>
          ))}
        </ul>
        {finished && (
          <div className="hwtests-bar">
            <b>{n('pass')} ok</b>
            <span className={n('fail') ? 'err' : 'muted'}>{n('fail')} {tr('falhas', 'failed')}</span>
            <span className="muted">{n('skip')} {tr('pulados', 'skipped')}</span>
            <div className="spacer" />
            <button className="ghost small" onClick={() => { navigator.clipboard.writeText(reportText(results, dev.label)); setCopied(true) }}>
              {copied ? tr('Copiado', 'Copied') : tr('Copiar relatório', 'Copy report')}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
