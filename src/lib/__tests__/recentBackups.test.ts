import { describe, expect, it } from 'vitest'
import { idsToPrune, RECENT_MAX } from '../recentBackups'

describe('backups recentes', () => {
  it('guarda só os mais novos', () => {
    const ids = Array.from({ length: RECENT_MAX + 3 }, (_, k) => k + 1)
    expect(idsToPrune(ids)).toEqual([3, 2, 1])
    expect(idsToPrune([5, 1, 9], 2)).toEqual([1])
    expect(idsToPrune([1, 2])).toEqual([])
  })
})
