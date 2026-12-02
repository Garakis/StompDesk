// The interface in English or Portuguese. Each text is written at its call site in both languages,
// tr('Conectar', 'Connect'), so the two never drift apart and nothing needs a key. The choice comes
// from localStorage, else the browser's language (Portuguese for pt-*, English for everything else).

import { useSyncExternalStore } from 'react'

export type Lang = 'en' | 'pt'
const KEY = 'stompdesk.lang'

function detect(): Lang {
  try {
    const saved = globalThis.localStorage?.getItem(KEY)
    if (saved === 'en' || saved === 'pt') return saved
  } catch { /* storage blocked: fall back to the browser */ }
  const nav = (globalThis.navigator?.languages ?? [globalThis.navigator?.language ?? '']).filter(Boolean)
  return nav[0]?.toLowerCase().startsWith('pt') ? 'pt' : 'en'
}

let lang: Lang = detect()
const listeners = new Set<() => void>()
function applyDocument() {
  if (typeof document !== 'undefined') document.documentElement.lang = lang === 'pt' ? 'pt-BR' : 'en'
}
applyDocument()

export const getLang = (): Lang => lang

/** Changes the language and saves the choice; every component using useLang() renders again. */
export function setLang(l: Lang) {
  if (l === lang) return
  lang = l
  try { globalThis.localStorage?.setItem(KEY, l) } catch { /* not saved: still applies now */ }
  applyDocument()
  listeners.forEach(f => f())
}

/** The text in the current language: Portuguese first, English second. */
export const tr = (pt: string, en: string): string => (lang === 'pt' ? pt : en)

/** For dates and numbers: toLocaleString(locale()). */
export const locale = (): string => (lang === 'pt' ? 'pt-BR' : 'en-US')

/** Renders the caller again when the language changes. Call it once in App; children follow. */
export function useLang(): Lang {
  return useSyncExternalStore(f => { listeners.add(f); return () => { listeners.delete(f) } }, getLang, getLang)
}
