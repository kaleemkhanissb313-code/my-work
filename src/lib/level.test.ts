import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, mergeSettings } from '@/services/settings'
import { atLeast, normaliseLevel } from './level'

describe('experience level', () => {
  it('orders beginner < intermediate < advanced', () => {
    expect(atLeast('advanced', 'beginner')).toBe(true)
    expect(atLeast('intermediate', 'intermediate')).toBe(true)
    expect(atLeast('beginner', 'intermediate')).toBe(false)
    expect(atLeast('intermediate', 'advanced')).toBe(false)
  })
  it('falls back to intermediate for unknown values', () => {
    expect(normaliseLevel(undefined)).toBe('intermediate')
    expect(normaliseLevel('expert')).toBe('intermediate')
    expect(normaliseLevel('beginner')).toBe('beginner')
    expect(normaliseLevel('advanced')).toBe('advanced')
  })
  it('existing users (settings saved before this option) get the default', () => {
    const { level: _l, ...old } = DEFAULT_SETTINGS
    expect(mergeSettings(old as never).level).toBe('intermediate')
    expect(mergeSettings({ level: 'advanced' }).level).toBe('advanced')
  })
})
