import { useCallback, useState } from 'react'
import { tr } from './i18n'

// The firmware's model names live in the unit's firmware file, not in the protocol replies,
// so the user names the models they use; the names stay in this browser.
const KEY = 'stompdesk.modelNames'

function load(): Record<string, string> {
  try { return JSON.parse(localStorage.getItem(KEY) || '{}') } catch { return {} }
}

export function useLabels() {
  const [names, setNames] = useState<Record<string, string>>(load)
  const rename = useCallback((id: number, name: string) => {
    setNames(prev => {
      const next = { ...prev }
      if (name.trim()) next[id] = name.trim(); else delete next[id]
      localStorage.setItem(KEY, JSON.stringify(next))
      return next
    })
  }, [])
  const label = useCallback((id?: number) => (id === undefined ? '?' : names[id] ?? tr(`Modelo ${id}`, `Model ${id}`)), [names])
  return { label, rename, names }
}
