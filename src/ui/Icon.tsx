// One icon set, drawn on a 16 px grid with a single 1.5 px stroke, so every control reads the same.

const PATHS: Record<string, string> = {
  more: 'M3.5 8h.01M8 8h.01M12.5 8h.01',
  pencil: 'M10.5 2.5l3 3L6 13H3v-3z M9 4l3 3',
  copy: 'M5.5 5.5V3h7.5v7.5h-2.5 M3 5.5h7.5V13H3z',
  paste: 'M5.5 3H4v10.5h8V3h-1.5 M6 2h4v2.5H6z',
  swap: 'M3 5.5h9.5L10 3 M13 10.5H3.5L6 13',
  download: 'M8 2.5v8 M4.5 7.5L8 11l3.5-3.5 M3 13.5h10',
  upload: 'M8 11V3 M4.5 6.5L8 3l3.5 3.5 M3 13.5h10',
  trash: 'M3 4.5h10 M6.5 4.5V3h3v1.5 M4.5 4.5l.6 9h5.8l.6-9',
  plus: 'M8 3v10 M3 8h10',
  refresh: 'M13 8a5 5 0 1 1-1.5-3.6 M13 3v3h-3',
  save: 'M3 3h8l2 2v8H3z M5.5 3v3h4.5V3 M5 13V9.5h6V13',
  check: 'M3 8.5l3 3L13 4.5',
  x: 'M4 4l8 8 M12 4l-8 8',
  star: 'M8 2.5l1.7 3.5 3.8.5-2.8 2.6.7 3.8L8 11.1l-3.4 1.8.7-3.8L2.5 6.5l3.8-.5z',
  sliders: 'M3 4.5h6 M11.5 4.5H13 M3 11.5h1.5 M7 11.5h6 M9.5 3v3 M5 10v3',
  archive: 'M2.5 3h11v3h-11z M3.5 6v7h9V6 M6.5 8.5h3',
  restore: 'M3 8a5 5 0 1 0 1.5-3.6 M3 3v3h3 M8 5.5V8l2 1.5',
  tool: 'M10 2.5a3 3 0 0 0-2.8 4L2.5 11.2l2.3 2.3 4.7-4.7a3 3 0 0 0 4-2.8l-1.8 1.8-1.8-.5-.5-1.8z',
  power: 'M8 2.5V8 M5 4.2a5 5 0 1 0 6 0',
  search: 'M7 12a5 5 0 1 0 0-10 5 5 0 0 0 0 10z M10.6 10.6l3 3',
  wave: 'M2 8h2l1.5-4 2 8 2-6 1.5 2H14',
  chevron: 'M4 6l4 4 4-4',
  play: 'M5 3.5v9l7-4.5z',
  folder: 'M2.5 4h4l1.5 1.5h5.5v7.5h-11z',
  link: 'M6.5 9.5l3-3 M7 4.5l1.2-1.2a2.5 2.5 0 0 1 3.5 3.5L10.5 8 M9 11.5l-1.2 1.2a2.5 2.5 0 0 1-3.5-3.5L5.5 8',
  unlink: 'M7 4.5l1.2-1.2a2.5 2.5 0 0 1 3.5 3.5L10.5 8 M9 11.5l-1.2 1.2a2.5 2.5 0 0 1-3.5-3.5L5.5 8 M3 3l10 10',
  midi: 'M8 13.5a5.5 5.5 0 1 0 0-11 5.5 5.5 0 0 0 0 11z M5 8h.01 M11 8h.01 M8 5h.01 M6 6h.01 M10 6h.01',
  alert: 'M8 2.5l6 11H2z M8 6.5v3 M8 11.5h.01',
  info: 'M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12z M8 7.5V11 M8 5h.01',
  cable: 'M2.5 8h3 M10.5 8h3 M5.5 5.5h5v5h-5z',
}

export type IconName = keyof typeof PATHS

export function Icon({ name, size = 16, className }: { name: IconName; size?: number; className?: string }) {
  return (
    <svg className={'icon' + (className ? ' ' + className : '')} width={size} height={size} viewBox="0 0 16 16" fill="none"
      stroke="currentColor" strokeWidth={name === 'more' ? 2.6 : 1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  )
}
