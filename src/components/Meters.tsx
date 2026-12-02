import { Icon } from '../ui/Icon'
import { channelMap, resetClips, startMeter, stopMeter, useMeter, type ChannelLevel } from '../lib/meter'
import { atCapture, captureTrim, ZONES, zoneOf, type Capture } from '../lib/hxtra'

const LO = -60          // the bars' scale, dBFS, as Helix Native's meters

const pos = (db: number, lo = LO, hi = 0) => Math.max(0, Math.min(100, ((db - lo) / (hi - lo)) * 100))
const fmt = (db: number) => (db <= -89 ? '-inf' : db.toFixed(1))
const SILENT_CH: ChannelLevel = { peak: -90, rms: -90, hold: -90, clip: false }
const chan = (ch: ChannelLevel[], i: number) => ch[i] ?? SILENT_CH
const HELPER_HINT = 'Para ver a guitarra limpa (canal 7), rode o stomp-meter no Terminal: npm run meter'

/** One horizontal bar: the RMS body, the peak in front, the held peak as a line. */
function Bar({ c }: { c: ChannelLevel }) {
  return (
    <div className="lvl-bar">
      <div className="lvl-fill peak" style={{ width: `${pos(c.peak)}%` }} />
      <div className="lvl-fill rms" style={{ width: `${pos(c.rms)}%` }} />
      <div className="lvl-hold" style={{ left: `${pos(c.hold)}%` }} />
    </div>
  )
}

function Pair({ label, ch, title }: { label: string; ch: ChannelLevel[]; title: string }) {
  const clip = ch.some(c => c.clip)
  const hold = Math.max(...ch.map(c => c.hold))
  return (
    <div className="lvl-pair" title={title}>
      <span className="lvl-label">{label}</span>
      <div className="lvl-bars">{ch.map((c, i) => <Bar key={i} c={c} />)}</div>
      <span className="lvl-num">{fmt(hold)}</span>
      <button className={'lvl-clip' + (clip ? ' on' : '')} onClick={resetClips} title={clip ? 'Chegou a 0 dBFS. Clique para apagar.' : 'Sem clip'} />
    </div>
  )
}

/** The top bar's meters: the guitar input (before any block) and the main output, from the unit's USB audio. */
export function MeterStrip() {
  const m = useMeter()
  if (m.status === 'waiting') {
    return (
      <div className="meter-strip">
        <span className="muted small" title="O stomp-meter está rodando e liga sozinho quando a HX Stomp aparecer">Esperando a HX Stomp…</span>
        <button className="icon-btn" onClick={stopMeter} title="Desligar o medidor"><Icon name="x" /></button>
      </div>
    )
  }
  if (m.status !== 'on') {
    return (
      <button className={'btn ghost small meter-toggle' + (m.status === 'error' ? ' err' : '')}
        onClick={() => startMeter()} disabled={m.status === 'starting'}
        title={m.error ?? `Medir a entrada e a saída pelo áudio USB da HX Stomp. ${HELPER_HINT}; sem ele, o Chrome mede só a saída.`}>
        <Icon name="wave" />{m.status === 'starting' ? 'Abrindo áudio…' : m.status === 'error' ? 'Medidor: erro' : 'Medidor'}
      </button>
    )
  }
  const map = channelMap(m.channels)
  return (
    <div className="meter-strip">
      {map.dry
        ? <Pair label="IN" ch={map.dry.map(i => chan(m.ch, i))} title={`Guitarra na entrada, antes de qualquer bloco (USB 7), pelo stomp-meter`} />
        : <span className="muted small lvl-na" title={`O Chrome entrega só ${m.channels} canais da HX Stomp (a saída 1/2). ${HELPER_HINT}`}>IN indisponível</span>}
      <Pair label="OUT" ch={map.out.map(i => chan(m.ch, i))} title={`Saída principal, USB 1/2${m.source === 'helper' ? ', pelo stomp-meter' : ', pelo Chrome'}`} />
      <button className="icon-btn" onClick={stopMeter} title="Desligar o medidor"><Icon name="x" /></button>
    </div>
  )
}

/**
 * What reaches a NAM capture: the guitar's peak at the input, plus HXtra's calibration trim and the
 * block's Input knob, on the capture's own scale, against the range it was trained on.
 */
export function CaptureMeter({ capture, inputDb, before }: { capture?: Capture; inputDb: number; before: string[] }) {
  const m = useMeter()
  const map = channelMap(m.channels)
  const lo = -48, hi = 6
  const trim = captureTrim(capture)
  const dry = m.status === 'on' && map.dry ? Math.max(...map.dry.map(i => chan(m.ch, i).hold)) : null
  const at = dry !== null && dry > -89 ? atCapture(dry, inputDb, capture) : null
  const zone = at !== null ? zoneOf(at) : null
  return (
    <div className="cap-meter">
      <div className="cap-scale">
        {ZONES.map((z, i) => {
          const from = Math.max(lo, z.from), to = Math.min(hi, ZONES[i + 1]?.from ?? hi)
          return to > from ? <div key={z.zone} className={'cap-zone ' + z.zone} style={{ left: `${pos(from, lo, hi)}%`, width: `${pos(to, lo, hi) - pos(from, lo, hi)}%` }} title={z.label} /> : null
        })}
        {at !== null && <div className="cap-needle" style={{ left: `${pos(at, lo, hi)}%` }} />}
        {[-48, -36, -24, -12, -6, 0, 6].map(t => <span key={t} className="cap-tick" style={{ left: `${pos(t, lo, hi)}%` }}>{t}</span>)}
      </div>
      <div className="cap-read">
        {m.status === 'waiting' || m.status === 'starting' ? (
          <span className="muted">{m.status === 'waiting' ? 'O stomp-meter está esperando a HX Stomp aparecer.' : 'Abrindo o áudio…'}</span>
        ) : m.status !== 'on' ? (
          <button className="btn small" onClick={() => startMeter()}><Icon name="wave" />Ligar o medidor</button>
        ) : at === null ? (
          <span className="muted">{map.dry ? 'Toque a guitarra para medir.' : `O Chrome entrega só os canais 1/2 da HX Stomp (a saída). A guitarra limpa vem no canal 7: para medir o que chega na captura, rode o stomp-meter no Terminal (npm run meter) e ligue o medidor de novo.`}</span>
        ) : (
          <span className={'cap-verdict ' + zone}>
            Pico na captura: <b>{fmt(at)} dBFS</b>, {ZONES.find(z => z.zone === zone)!.label}
          </span>
        )}
        <span className="muted small">
          Entrada {dry !== null ? `${fmt(dry)} dBFS` : '?'} {inputDb >= 0 ? '+' : ''}{inputDb.toFixed(1)} dB do Input
          {capture?.inputDbu !== undefined ? ` ${trim >= 0 ? '+' : ''}${trim.toFixed(1)} dB da calibração` : ''}
        </span>
      </div>
      {before.length > 0 && (
        <p className="muted small cap-warn"><Icon name="info" size={13} />Antes deste bloco estão ligados {before.join(', ')}: eles mudam o nível que chega, e o medidor só vê a entrada.</p>
      )}
    </div>
  )
}
